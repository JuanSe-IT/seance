/**
 * Property 9 (aws-deploy design.md, FR-8.2): the rate limit is per client and bounded.
 * Runs against the limiter module with an injected clock, so no sleeps are needed.
 */
import { describe, expect } from 'vitest';
import { fc, test } from '@fast-check/vitest';
import { RateLimiter } from '../src/http/rate-limit.js';

const WINDOW_MS = 60_000;

describe('pbt rate limit', () => {
  test.prop(
    [
      fc.integer({ min: 1, max: 10 }),
      fc.array(fc.integer({ min: 0, max: 4 }), { maxLength: 80 }),
      fc.integer({ min: 0, max: WINDOW_MS - 1 })
    ],
    { numRuns: 300 }
  )('Property 9: each client gets exactly min(count, limit) requests per window, then again after it', (limit, clients, spread) => {
    let now = 1_000_000;
    const limiter = new RateLimiter({ postLimit: limit, getLimit: limit, windowMs: WINDOW_MS, maxClients: 100, clock: () => now });
    // Model: a counter per client; the first `limit` requests of each client pass.
    const seen = new Map<number, number>();
    const step = clients.length > 0 ? Math.floor(spread / clients.length) : 0;
    for (const client of clients) {
      const count = (seen.get(client) ?? 0) + 1;
      seen.set(client, count);
      expect(limiter.hit(`ip-${client}`, limit).allowed).toBe(count <= limit);
      now += step; // all requests stay inside one window
    }
    now += WINDOW_MS;
    for (const client of seen.keys()) {
      expect(limiter.hit(`ip-${client}`, limit).allowed).toBe(true);
    }
  });

  test.prop([fc.integer({ min: 1, max: 50 }), fc.array(fc.integer({ min: 0, max: 500 }), { maxLength: 300 })], { numRuns: 200 })(
    'the table of tracked clients never exceeds its bound',
    (maxClients, clients) => {
      const limiter = new RateLimiter({ postLimit: 5, getLimit: 5, windowMs: WINDOW_MS, maxClients, clock: () => 0 });
      for (const client of clients) {
        limiter.hit(`ip-${client}`, 5);
        expect(limiter.trackedKeys).toBeLessThanOrEqual(maxClients);
      }
    }
  );

  test.prop([fc.integer({ min: 1, max: 5 }), fc.integer({ min: 0, max: WINDOW_MS - 1 })], { numRuns: 200 })(
    'a rejected request reports a Retry-After between 1 s and the window length',
    (limit, elapsed) => {
      let now = 0;
      const limiter = new RateLimiter({ postLimit: limit, getLimit: limit, windowMs: WINDOW_MS, maxClients: 10, clock: () => now });
      for (let i = 0; i < limit; i++) limiter.hit('ip', limit);
      now = elapsed;
      const decision = limiter.hit('ip', limit);
      expect(decision.allowed).toBe(false);
      if (!decision.allowed) {
        expect(decision.retryAfterS).toBeGreaterThanOrEqual(1);
        expect(decision.retryAfterS).toBeLessThanOrEqual(WINDOW_MS / 1000);
      }
    }
  );
});
