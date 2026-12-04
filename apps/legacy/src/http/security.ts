/**
 * HTTP hardening for the public deployment: response headers, the health route,
 * the trusted proxy hop and the origin secret check. Configured from the
 * environment; inactive when the variables are unset (local development and tests).
 */
import { timingSafeEqual } from 'node:crypto';
import type { Express, NextFunction, Request, Response } from 'express';
import { DEFAULT_RATE_LIMITS, RateLimiter } from './rate-limit.js';
export const ORIGIN_HEADER = 'x-seance-origin';
export const HEALTH_PATH = '/healthz';
export const MIN_ORIGIN_SECRET_LENGTH = 32;
/** Raised at startup when the security configuration is unsafe; the process must not serve. */
export class SecurityConfigError extends Error {
  readonly code = 'INSECURE_CONFIGURATION';
  constructor(message: string) {
    super(message);
    this.name = 'SecurityConfigError';
  }
}
/** Minimal security headers; no dependency needed for a server-rendered app. */
export function securityHeaders(_req: Request, res: Response, next: NextFunction): void {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'no-referrer');
  next();
}
/** Liveness for health checks: 200 with the text `ok` and no data. */
export function healthRoute(_req: Request, res: Response): void {
  res.setHeader('Cache-Control', 'no-store');
  res.status(200).type('text/plain').send('ok');
}
/** True for 127.0.0.0/8, ::1 and IPv4-mapped loopback socket addresses. */
export function isLoopback(address: string | undefined): boolean {
  if (!address) return false;
  return address === '::1' || /^(::ffff:)?127\.\d{1,3}\.\d{1,3}\.\d{1,3}$/i.test(address);
}
function sameSecret(received: string, expected: string): boolean {
  const a = Buffer.from(received);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}
/**
 * Rejects requests that did not come through the front door. The front door adds
 * the secret header to every request; anything without it gets 403.
 */
export function requireOriginSecret(secret: string) {
  return (req: Request, res: Response, next: NextFunction): void => {
    // Processes in the same container (the MCP runtime driving a browser at
    // http://localhost) connect over loopback. The SOCKET address is used, never
    // req.ip or X-Forwarded-For; outside traffic arrives through the container's
    // bridge network, so it can never look like loopback.
    if (isLoopback(req.socket.remoteAddress)) {
      next();
      return;
    }
    const received = req.get(ORIGIN_HEADER);
    if (received !== undefined && sameSecret(received, secret)) {
      next();
      return;
    }
    res.status(403).type('text/plain').send('Forbidden');
  };
}
/**
 * Applies the environment-driven settings:
 * - SEANCE_TRUST_PROXY=1 trusts exactly one proxy hop, so `req.ip` is the address the
 *   front door appended to X-Forwarded-For; a forged left-most entry is ignored.
 * - SEANCE_ORIGIN_SECRET=<value> enables the origin secret check (all routes except /healthz).
 * - SEANCE_RATE_LIMIT=1 enables the per-client rate limit (30 POST / 300 GET per minute).
 * - SEANCE_REQUIRE_ORIGIN_SECRET=1 makes the check mandatory: startup fails unless the
 *   secret has at least 32 characters, so a missing secret can never leave the app open.
 * @throws SecurityConfigError when the check is required but the secret is missing or short
 */
/**
 * Returns the configured origin secret ('' when none), enforcing the fail-closed rule.
 * @throws SecurityConfigError when SEANCE_REQUIRE_ORIGIN_SECRET=1 and the secret is missing or short
 */
export function resolveOriginSecret(env: NodeJS.ProcessEnv = process.env): string {
  const secret = env.SEANCE_ORIGIN_SECRET ?? '';
  if (env.SEANCE_REQUIRE_ORIGIN_SECRET === '1' && secret.length < MIN_ORIGIN_SECRET_LENGTH) {
    throw new SecurityConfigError(
      `SEANCE_ORIGIN_SECRET must have at least ${MIN_ORIGIN_SECRET_LENGTH} characters when SEANCE_REQUIRE_ORIGIN_SECRET=1`
    );
  }
  return secret;
}
export function applySecurity(app: Express, env: NodeJS.ProcessEnv = process.env): void {
  const secret = resolveOriginSecret(env);
  app.disable('x-powered-by');
  if (env.SEANCE_TRUST_PROXY === '1') {
    app.set('trust proxy', 1);
  }
  app.use(securityHeaders);
  // Registered before the secret check and the rate limiter: health checks need neither.
  app.get(HEALTH_PATH, healthRoute);
  if (secret !== '') {
    app.use(requireOriginSecret(secret));
  }
  // SEANCE_RATE_LIMIT=1 (set on the public deployment) limits requests per client IP.
  if (env.SEANCE_RATE_LIMIT === '1') {
    app.use(new RateLimiter(DEFAULT_RATE_LIMITS).middleware());
  }
}
