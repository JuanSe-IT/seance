/**
 * Per-client fixed-window rate limiter for the public deployment.
 *
 * Each client IP gets `limit` requests per window and per class (POST and GET are
 * counted separately). The table of tracked clients is bounded: when it is full,
 * the client seen least recently is dropped first, so the limiter's own memory
 * cannot grow without bound.
 */
import type { NextFunction, Request, Response } from 'express';
export type Clock = () => number;
export interface RateLimitOptions {
  /** Allowed POST (and other non-GET) requests per window and client. */
  postLimit: number;
  /** Allowed GET and HEAD requests per window and client. */
  getLimit: number;
  windowMs: number;
  maxClients: number;
  clock?: Clock;
}
export const DEFAULT_RATE_LIMITS: RateLimitOptions = {
  postLimit: 30,
  getLimit: 300,
  windowMs: 60_000,
  maxClients: 10_000
};
interface Window {
  startedAt: number;
  count: number;
}
/** Expands an IPv6 address (with optional `::` and zone) into 8 lowercase 4-digit groups. */
function expandIpv6(ip: string): string[] {
  const address = ip.split('%')[0].toLowerCase();
  const [head, tail] = address.includes('::') ? address.split('::') : [address, undefined];
  const headGroups = head ? head.split(':') : [];
  const tailGroups = tail ? tail.split(':') : [];
  const missing = tail === undefined ? 0 : 8 - headGroups.length - tailGroups.length;
  const groups = [...headGroups, ...Array(Math.max(0, missing)).fill('0'), ...tailGroups];
  return groups.map((g) => g.padStart(4, '0'));
}
export type Decision = { allowed: true } | { allowed: false; retryAfterS: number };
export class RateLimiter {
  private readonly windows = new Map<string, Window>();
  private readonly options: Required<RateLimitOptions>;
  constructor(options: RateLimitOptions) {
    this.options = { clock: Date.now, ...options };
  }
  /** Records one request for `key` against `limit` and decides whether it may proceed. */
  hit(key: string, limit: number): Decision {
    const now = this.options.clock();
    let window = this.windows.get(key);
    if (!window || now - window.startedAt >= this.options.windowMs) {
      window = { startedAt: now, count: 0 };
    }
    // Re-insert so Map order tracks recency; the first key is the least recent.
    this.windows.delete(key);
    this.windows.set(key, window);
    while (this.windows.size > this.options.maxClients) {
      const oldest = this.windows.keys().next().value as string;
      this.windows.delete(oldest);
    }
    window.count++;
    if (window.count <= limit) return { allowed: true };
    const retryAfterMs = window.startedAt + this.options.windowMs - now;
    return { allowed: false, retryAfterS: Math.max(1, Math.ceil(retryAfterMs / 1000)) };
  }
  /**
   * Client key: IPv4 per address; IPv6 per /64 prefix, because one IPv6 client
   * controls a whole /64 and could otherwise rotate addresses to avoid the limit.
   */
  static clientKey(ip: string | undefined): string {
    if (!ip) return 'unknown';
    const v4 = /^::ffff:(\d{1,3}(?:\.\d{1,3}){3})$/i.exec(ip);
    if (v4) return v4[1];
    if (!ip.includes(':')) return ip;
    return `${expandIpv6(ip).slice(0, 4).join(':')}::/64`;
  }
  get trackedKeys(): number {
    return this.windows.size;
  }
  /** Express middleware keyed by `req.ip` (correct only with the trusted proxy hop configured). */
  middleware() {
    return (req: Request, res: Response, next: NextFunction): void => {
      const isRead = req.method === 'GET' || req.method === 'HEAD';
      const limit = isRead ? this.options.getLimit : this.options.postLimit;
      const key = `${isRead ? 'r' : 'w'}:${RateLimiter.clientKey(req.ip)}`;
      const decision = this.hit(key, limit);
      if (decision.allowed) {
        next();
        return;
      }
      res.setHeader('Retry-After', String(decision.retryAfterS));
      res.status(429).type('text/plain').send('Too many requests. Please wait a moment and try again.');
    };
  }
}
