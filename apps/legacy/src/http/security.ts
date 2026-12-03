/**
 * HTTP hardening for the public deployment: response headers, the trusted proxy
 * hop and the origin secret check. All of it is configured from the environment
 * and is inactive when the variables are unset (local development and tests).
 */
import { timingSafeEqual } from 'node:crypto';
import type { Express, NextFunction, Request, Response } from 'express';
export const ORIGIN_HEADER = 'x-seance-origin';
/** Minimal security headers; no dependency needed for a server-rendered app. */
export function securityHeaders(_req: Request, res: Response, next: NextFunction): void {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'no-referrer');
  next();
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
 * - SEANCE_ORIGIN_SECRET=<value> enables the origin secret check.
 */
export function applySecurity(app: Express, env: NodeJS.ProcessEnv = process.env): void {
  app.disable('x-powered-by');
  if (env.SEANCE_TRUST_PROXY === '1') {
    app.set('trust proxy', 1);
  }
  app.use(securityHeaders);
  const secret = env.SEANCE_ORIGIN_SECRET;
  if (secret !== undefined && secret !== '') {
    app.use(requireOriginSecret(secret));
  }
}
