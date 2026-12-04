/**
 * Property-based tests of the step runner, against a fake page.
 * Feature: mcp-runtime, Properties 5, 6, 7, 8, 20 and 23.
 */
import { describe, expect } from 'vitest';
import { fc, test } from '@fast-check/vitest';
import type { SpiritManifest, Tool } from '@seance/core';
import { RuntimeError, type RuntimeErrorCode } from './errors.js';
import { InputValidator } from './input-validator.js';
import { createAjvCompiler } from './schema-validator.js';
import { runSteps } from './step-runner.js';
import { FakeDriver, pageFor, type FakePage, type Operation } from '../test-support/fake-driver.js';
import { argsArb, manifestArb } from '../test-support/manifests.js';

const BASE = 'http://legacy.test:8080';
// One compiler for the whole file: Ajv caches compiled schemas, and generated schemas repeat.
const compiler = createAjvCompiler();

function prepare(manifest: SpiritManifest, tool: Tool, args: Record<string, unknown>) {
  return new InputValidator(manifest, compiler, { maxStringLength: 1000 }).prepare(tool.name, args);
}

const caseArb = manifestArb.chain((manifest) =>
  fc.nat({ max: manifest.tools.length - 1 }).chain((index) => {
    const tool = manifest.tools[index];
    return argsArb(tool).map((args) => ({ manifest, tool, args }));
  })
);

async function run(manifest: SpiritManifest, tool: Tool, args: Record<string, unknown>, page: FakePage) {
  const driver = new FakeDriver(page);
  const call = prepare(manifest, tool, args);
  try {
    return { driver, output: await runSteps(call, { driver, baseUrl: BASE, maxRows: 1000 }), error: undefined };
  } catch (error) {
    return { driver, output: undefined, error: error as RuntimeError };
  }
}

/** The expected driver operations, written directly from the steps (not by reusing the runner). */
function expectedOps(tool: Tool, args: Record<string, unknown>): Operation[] {
  const ops: Operation[] = [];
  for (const step of tool.steps) {
    if (step.action === 'fill' || step.action === 'select') {
      if (args[step.param] !== undefined) ops.push(step.action);
    } else if (step.action === 'extractFields') ops.push('readFields');
    else if (step.action === 'extractTable') ops.push('readTable');
    else ops.push(step.action);
  }
  return ops;
}

describe('pbt step runner', () => {
  test.prop([caseArb], { numRuns: 200 })(
    'pbt Feature: mcp-runtime, Property 6: driver calls follow step order and skip omitted optional inputs',
    async ({ manifest, tool, args }) => {
      const { driver, error } = await run(manifest, tool, args, pageFor(tool));
      expect(error).toBeUndefined();
      expect(driver.calls.map((call) => call.op)).toEqual(expectedOps(tool, args));
    }
  );

  test.prop([caseArb], { numRuns: 200 })(
    'pbt Feature: mcp-runtime, Property 5: every navigation stays on the target origin',
    async ({ manifest, tool, args }) => {
      const { driver } = await run(manifest, tool, args, pageFor(tool));
      for (const call of driver.calls.filter((c) => c.op === 'goto')) {
        expect(new URL(call.arg!).origin).toBe(BASE);
      }
    }
  );

  test.prop([caseArb, fc.integer({ min: 100, max: 599 }), fc.boolean()], { numRuns: 200 })(
    'pbt Feature: mcp-runtime, Property 7: HTTP_ERROR exactly when a navigation status is 400 or above',
    async ({ manifest, tool, args }, status, onClick) => {
      const page = { ...pageFor(tool), ...(onClick ? { clickStatus: status } : { gotoStatus: status }) };
      const { error } = await run(manifest, tool, args, page);
      if (status >= 400) {
        expect(error?.code).toBe('HTTP_ERROR');
        expect(error?.action).toBe(onClick ? 'click' : 'goto');
      } else {
        expect(error).toBeUndefined();
      }
    }
  );

  test.prop(
    [
      caseArb.filter(({ tool }) => tool.steps.some((step) => step.action === 'extractTable')),
      fc.array(fc.tuple(fc.string({ maxLength: 8 }), fc.oneof(fc.integer().map(String), fc.string({ maxLength: 6 }))), { maxLength: 5 })
    ],
    { numRuns: 200 }
  )(
    'pbt Feature: mcp-runtime, Property 8: cells convert to the declared type or fail with EXTRACT_MISMATCH',
    async ({ manifest, tool, args }, cells) => {
      const rows = cells.map(([code, count]) => [code, count]);
      const { output, error } = await run(manifest, tool, args, pageFor(tool, rows));
      const convertible = cells.every(([, count]) => /^\s*-?\d+\s*$/.test(count) && Number.isSafeInteger(Number(count.trim())));
      if (convertible) {
        expect(error).toBeUndefined();
        const list = output!.rows as { code: string; count: number }[];
        expect(list).toHaveLength(rows.length);
        for (const row of list) expect(Number.isSafeInteger(row.count)).toBe(true);
      } else {
        expect(error?.code).toBe('EXTRACT_MISMATCH');
      }
    }
  );

  const failureArb = fc.constantFrom<RuntimeErrorCode>('TARGET_NOT_FOUND', 'STEP_TIMEOUT', 'NAVIGATION_FAILED');
  test.prop([caseArb, fc.nat(), failureArb], { numRuns: 200 })(
    'pbt Feature: mcp-runtime, Property 20: a driver failure keeps its code, is located at its step, and stops the run',
    async ({ manifest, tool, args }, pick, code) => {
      const total = expectedOps(tool, args).length;
      const failing = pick % total;
      const { driver, error } = await run(manifest, tool, args, { ...pageFor(tool), failAt: { call: failing, code } });
      expect(error?.code).toBe(code);
      expect(driver.calls).toHaveLength(failing + 1);
      const runnable = tool.steps
        .map((step, index) => ({ step, index }))
        .filter(({ step }) => !((step.action === 'fill' || step.action === 'select') && args[step.param] === undefined));
      expect(error?.stepIndex).toBe(runnable[failing].index);
      expect(error?.action).toBe(runnable[failing].step.action);
    }
  );

  const spacing = fc.stringOf(fc.constantFrom(' ', '\t', '\n'), { maxLength: 3 });
  test.prop([caseArb, spacing, spacing, fc.boolean()], { numRuns: 200 })(
    'pbt Feature: mcp-runtime, Property 23: labels match after whitespace and colon normalization, and only exactly',
    async ({ manifest, tool, args }, before, after, changeCase) => {
      const page = pageFor(tool);
      page.fields = page.fields!.map((row) => {
        const label = row.label.replace(/:$/, '');
        const shown = changeCase ? label.toUpperCase() : label;
        return { label: `${before}${shown.split(' ').join(`${after} `)}${after}:${before}`, text: row.text };
      });
      const { error } = await run(manifest, tool, args, page);
      if (changeCase) expect(error?.code).toBe('EXTRACT_MISMATCH');
      else expect(error).toBeUndefined();
    }
  );
});

describe('step runner examples', () => {
  test('an absent table with onMissing "empty" yields an empty list', async () => {
    const manifest = await fc.sample(caseArb.filter(({ tool }) => tool.steps.some((s) => s.action === 'extractTable')), 1)[0];
    const { output, error } = await run(manifest.manifest, manifest.tool, manifest.args, { ...pageFor(manifest.tool), table: null });
    expect(error).toBeUndefined();
    expect(output!.rows).toEqual([]);
  });

  test('more rows than the cap is OUTPUT_INVALID', async () => {
    const sample = fc.sample(caseArb.filter(({ tool }) => tool.steps.some((s) => s.action === 'extractTable')), 1)[0];
    const driver = new FakeDriver(pageFor(sample.tool, [['a', '1'], ['b', '2'], ['c', '3']]));
    const call = prepare(sample.manifest, sample.tool, sample.args);
    await expect(runSteps(call, { driver, baseUrl: BASE, maxRows: 2 })).rejects.toMatchObject({ code: 'OUTPUT_INVALID' });
  });

  test('an exception that is not a RuntimeError becomes NAVIGATION_FAILED at its step', async () => {
    const sample = fc.sample(caseArb, 1)[0];
    const driver = new FakeDriver(pageFor(sample.tool));
    driver.goto = async () => {
      throw new Error('browser gone: secret page text');
    };
    const call = prepare(sample.manifest, sample.tool, sample.args);
    const error = (await runSteps(call, { driver, baseUrl: BASE, maxRows: 10 }).catch((e) => e)) as RuntimeError;
    expect(error.code).toBe('NAVIGATION_FAILED');
    expect(error.stepIndex).toBe(0);
    expect(error.message).not.toContain('secret');
  });

  test('an aborted budget stops before the next step with STEP_TIMEOUT', async () => {
    const sample = fc.sample(caseArb, 1)[0];
    const driver = new FakeDriver(pageFor(sample.tool));
    const controller = new AbortController();
    controller.abort();
    const call = prepare(sample.manifest, sample.tool, sample.args);
    await expect(runSteps(call, { driver, baseUrl: BASE, maxRows: 10, signal: controller.signal })).rejects.toMatchObject({
      code: 'STEP_TIMEOUT',
      stepIndex: 0
    });
    expect(driver.calls).toHaveLength(0);
  });
});
