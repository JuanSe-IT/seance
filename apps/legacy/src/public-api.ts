/**
 * Package entry of @seance/legacy for other workspaces (the combined server).
 * `src/index.ts` stays the standalone server started by `npm start`.
 */
export { createLegacyApp, app } from './app.js';
export type { LegacyAppOptions } from './app.js';
export {
  HEALTH_PATH,
  ORIGIN_HEADER,
  SecurityConfigError,
  healthRoute,
  requireOriginSecret,
  resolveOriginSecret,
  securityHeaders
} from './http/security.js';
export { DEFAULT_RATE_LIMITS, RateLimiter } from './http/rate-limit.js';
export type { RateLimitOptions } from './http/rate-limit.js';
