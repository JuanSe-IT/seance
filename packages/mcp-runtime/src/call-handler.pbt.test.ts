/**
 * Property-based tests of request handling with a fake executor.
 * Feature: mcp-runtime, Properties 2 (end to end), 14, 19 and 22.
 */
import { describe, expect } from 'vitest';
import { fc, test } from '@fast-check/vitest';
import type { SpiritManifest } from '@seance/core';
import { resolveConfig } from './config.js';
import { RUNTIME_ERROR_CODES, RuntimeError, type RuntimeErrorCode, type StepAction } from './errors.js';
import type { Executor } from './executor.js';
import { createLogger } from './logger.js';
import { assembleHandler } from './runtime.js';
import { createAjvCompiler } from './schema-validator.js';
import { argsArb, manifestArb, referenceManifest } from '../test-support/manifests.js';

const config = resolveConfig({ callTimeoutMs: 5_000 });
const compiler = createAjvCompiler();

/** A fake executor that counts calls and answers from a script. */
function scripted(outcomes: Array<Record<string, unknown> | RuntimeError>) {
  let calls = 0;
  const executor: Executor = {
    async execute() {
      const outcome = outcomes[Math.min(calls, outcomes.length - 1)];
      calls += 1;
      if (outcome instanceof RuntimeError) throw outcome;
      return outcome;
    }
  };
  return { executor, calls: () => calls };
}

function handlerFor(manifest: SpiritManifest, executor: Executor, lines: string[] = []) {
  return assembleHandler(manifest, config, executor, createLogger((line) => lines.push(line)), compiler);
}

const SEARCH_OUTPUT = { records: [{ documentNumber: 'DOC001', fullName: 'Ana', birthDate: '01/01/1990', birthplace: 'X', status: 'ACTIVE' }] };

describe('pbt call handling', () => {
  test.prop([fc.oneof(fc.constant(undefined), fc.dictionary(fc.string({ maxLength: 6 }), fc.jsonValue(), { maxKeys: 4 }), fc.jsonValue())], {
    numRuns: 300
  })('pbt Feature: mcp-runtime, Property 2: invalid arguments never reach the executor', async (args) => {
    const { executor, calls } = scripted([SEARCH_OUTPUT]);
    const result = await handlerFor(referenceManifest(), executor).handle('change_record_status', args);
    if (result.isError) {
      expect(JSON.parse(result.content[0].text).code).toBe('INPUT_INVALID');
      expect(calls()).toBe(0);
    } else {
      expect(calls()).toBe(1);
    }
  });

  const failureArb = fc.oneof(
    fc.constantFrom<RuntimeErrorCode>(...RUNTIME_ERROR_CODES).map((code) => new RuntimeError(code)),
    fc
      .tuple(fc.constantFrom<RuntimeErrorCode>(...RUNTIME_ERROR_CODES), fc.nat({ max: 6 }), fc.constantFrom<StepAction>('goto', 'click', 'extractTable'))
      .map(([code, stepIndex, action]) => new RuntimeError(code, { stepIndex, action })),
    fc.constant(new Error('unexpected failure with page text: Ana'))
  );
  test.prop([failureArb], { numRuns: 200 })(
    'pbt Feature: mcp-runtime, Property 19: failure bodies have one of two exact shapes and a code from the closed list',
    async (failure) => {
      const executor: Executor = {
        execute: async () => {
          throw failure;
        }
      };
      const result = await handlerFor(referenceManifest(), executor).handle('change_record_status', { documentNumber: 'DOC001', newStatus: 'ACTIVE' });
      expect(result.isError).toBe(true);
      expect(result.structuredContent).toBeUndefined();
      const body = JSON.parse(result.content[0].text);
      expect(RUNTIME_ERROR_CODES).toContain(body.code);
      const located = failure instanceof RuntimeError && failure.stepIndex !== undefined;
      expect(Object.keys(body).sort()).toEqual(located ? ['action', 'code', 'message', 'stepIndex', 'tool'] : ['code', 'message', 'tool']);
      expect(result.content[0].text).not.toMatch(/Ana|at .*\.ts|Error:/);
    }
  );

  test.prop([fc.boolean(), fc.boolean()], { numRuns: 40 })(
    'pbt Feature: mcp-runtime, Property 22: a step timeout is retried once for read-only tools and never for mutating tools',
    async (mutating, secondSucceeds) => {
      const timeout = new RuntimeError('STEP_TIMEOUT', { stepIndex: 2, action: 'click' });
      const manifest = referenceManifest();
      const tool = mutating ? 'change_record_status' : 'search_records';
      const args = mutating ? { documentNumber: 'DOC001', newStatus: 'ACTIVE' } : { documentNumber: 'DOC001' };
      const output = mutating ? { documentNumber: 'DOC001', status: 'ACTIVE' } : SEARCH_OUTPUT;
      const { executor, calls } = scripted([timeout, secondSucceeds ? output : timeout]);
      const result = await handlerFor(manifest, executor).handle(tool, args);
      expect(calls()).toBe(mutating ? 1 : 2);
      expect(result.isError === true).toBe(mutating || !secondSucceeds);
    }
  );

  test.prop([fc.string({ minLength: 3, maxLength: 12 }).map((s) => `Zq${s.replace(/[^A-Za-z0-9-]/g, '')}9`)], { numRuns: 100 })(
    'pbt Feature: mcp-runtime, Property 14: log lines carry no argument values and no extracted text',
    async (secret) => {
      const lines: string[] = [];
      const { executor } = scripted([{ records: [{ ...SEARCH_OUTPUT.records[0], fullName: `${secret} Name` }] }]);
      const handler = handlerFor(referenceManifest(), executor, lines);
      await handler.handle('search_records', { documentNumber: secret });
      await handler.handle('search_records', { documentNumber: `${secret} with space` });
      expect(lines).toHaveLength(2);
      for (const line of lines) {
        expect(line).not.toContain(secret);
        expect(Object.keys(JSON.parse(line)).sort()).toEqual(expect.arrayContaining(['durationMs', 'event', 'outcome', 'tool']));
      }
    }
  );

  test.prop([manifestArb.chain((m) => argsArb(m.tools[0]).map((args) => ({ m, args })))], { numRuns: 100 })(
    'pbt output that does not match outputSchema is OUTPUT_INVALID and is not returned',
    async ({ m, args }) => {
      const { executor } = scripted([{ unexpected: 'Ana' }]);
      const result = await handlerFor(m, executor).handle(m.tools[0].name, args);
      expect(JSON.parse(result.content[0].text).code).toBe('OUTPUT_INVALID');
      expect(result.content[0].text).not.toContain('Ana');
    }
  );
});

describe('call handling examples', () => {
  test('a success returns structuredContent and the same JSON as text', async () => {
    const { executor } = scripted([SEARCH_OUTPUT]);
    const result = await handlerFor(referenceManifest(), executor).handle('search_records', { documentNumber: 'DOC001' });
    expect(result.isError).toBeUndefined();
    expect(result.structuredContent).toEqual(SEARCH_OUTPUT);
    expect(JSON.parse(result.content[0].text)).toEqual(SEARCH_OUTPUT);
  });

  test('a result over the size cap is OUTPUT_INVALID, never truncated', async () => {
    const big = { records: [{ ...SEARCH_OUTPUT.records[0], fullName: 'x'.repeat(config.maxExtractedStringLength + 1) }] };
    const { executor } = scripted([big]);
    const result = await handlerFor(referenceManifest(), executor).handle('search_records', { documentNumber: 'DOC001' });
    expect(JSON.parse(result.content[0].text).code).toBe('OUTPUT_INVALID');
  });

  test('an unknown tool is not a known call', () => {
    const { executor } = scripted([SEARCH_OUTPUT]);
    expect(handlerFor(referenceManifest(), executor).knows('drop_tables')).toBe(false);
  });
});
