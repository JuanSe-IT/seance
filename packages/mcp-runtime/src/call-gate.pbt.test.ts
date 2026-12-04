/**
 * Property-based tests of the concurrency gate, on real timers with short delays.
 * Feature: mcp-runtime, Properties 11 and 18.
 */
import { describe, expect } from 'vitest';
import { fc, test } from '@fast-check/vitest';
import { CallGate } from './call-gate.js';
import { RuntimeError } from './errors.js';

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

describe('pbt call gate', () => {
  test.prop(
    [fc.integer({ min: 1, max: 3 }), fc.integer({ min: 0, max: 4 }), fc.array(fc.integer({ min: 0, max: 8 }), { minLength: 1, maxLength: 12 })],
    { numRuns: 60 }
  )(
    'pbt Feature: mcp-runtime, Property 11: running calls never exceed the cap, excess calls get BUSY, every slot is released',
    async (maxConcurrent, maxQueue, latencies) => {
      const gate = new CallGate({ maxConcurrent, maxQueue });
      let running = 0;
      let peak = 0;
      let peakQueue = 0;
      const results = await Promise.all(
        latencies.map((latency) =>
          gate
            .run(5_000, async () => {
              running += 1;
              peak = Math.max(peak, running);
              await sleep(latency);
              running -= 1;
              return 'ok';
            })
            .catch((error: RuntimeError) => error.code)
            .finally(() => {
              peakQueue = Math.max(peakQueue, gate.waiting);
            })
        )
      );
      expect(peak).toBeLessThanOrEqual(maxConcurrent);
      expect(peakQueue).toBeLessThanOrEqual(maxQueue);
      // Calls arrive together: exactly the ones beyond cap + queue are refused.
      const busy = results.filter((result) => result === 'BUSY').length;
      expect(busy).toBe(Math.max(0, latencies.length - maxConcurrent - maxQueue));
      expect(results.filter((result) => result === 'ok').length).toBe(latencies.length - busy);
      await sleep(0);
      expect(gate.running).toBe(0);
      expect(gate.waiting).toBe(0);
    }
  );

  test.prop([fc.integer({ min: 1, max: 4 }), fc.integer({ min: 5, max: 30 })], { numRuns: 30 })(
    'pbt Feature: mcp-runtime, Property 18: a call whose budget elapses in the queue times out without running, others keep their order',
    async (queued, budgetMs) => {
      const gate = new CallGate({ maxConcurrent: 1, maxQueue: 10 });
      const started: number[] = [];
      let releaseBlocker!: () => void;
      const blocker = gate.run(10_000, () => new Promise<string>((resolve) => (releaseBlocker = () => resolve('blocker'))));
      const shortLived = Array.from({ length: queued }, (_unused, index) =>
        gate.run(budgetMs, async () => {
          started.push(index);
          return 'ran';
        }).catch((error: RuntimeError) => error.code)
      );
      const patient = [0, 1].map((index) =>
        gate.run(10_000, async () => {
          started.push(100 + index);
          return 'ran';
        })
      );
      expect(await Promise.all(shortLived)).toEqual(Array(queued).fill('STEP_TIMEOUT'));
      expect(gate.waiting).toBe(2);
      releaseBlocker();
      expect(await blocker).toBe('blocker');
      expect(await Promise.all(patient)).toEqual(['ran', 'ran']);
      expect(started).toEqual([100, 101]);
    }
  );
});

describe('call gate examples', () => {
  test('a running call over budget answers STEP_TIMEOUT at once and keeps its slot until it finishes', async () => {
    const gate = new CallGate({ maxConcurrent: 1, maxQueue: 1 });
    let aborted = false;
    let finish!: () => void;
    const slow = gate.run(20, ({ signal }) => {
      signal.addEventListener('abort', () => (aborted = true));
      return new Promise<void>((resolve) => (finish = resolve));
    });
    await expect(slow).rejects.toMatchObject({ code: 'STEP_TIMEOUT' });
    expect(aborted).toBe(true);
    expect(gate.running).toBe(1);
    finish();
    await sleep(0);
    expect(gate.running).toBe(0);
  });

  test('a task that throws synchronously releases its slot', async () => {
    const gate = new CallGate({ maxConcurrent: 1, maxQueue: 0 });
    await expect(
      gate.run(1000, () => {
        throw new RuntimeError('NAVIGATION_FAILED');
      })
    ).rejects.toMatchObject({ code: 'NAVIGATION_FAILED' });
    expect(gate.running).toBe(0);
  });
});
