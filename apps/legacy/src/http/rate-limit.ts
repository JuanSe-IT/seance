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
  get trackedKeys(): number {
    return this.windows.size;
  }
  /** Express middleware keyed by `req.ip` (correct only with the trusted proxy hop configured). */
  middleware() {
    return (req: Request, res: Response, next: NextFunction): void => {
      const isRead = req.method === 'GET' || req.method === 'HEAD';
      const limit = isRead ? this.options.getLimit : this.options.postLimit;
      const key = `${isRead ? 'r' : 'w'}:${req.ip ?? 'unknown'}`;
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
