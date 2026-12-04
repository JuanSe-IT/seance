/**
 * Exorcism: report determinism, fixtures, and the per-tool run with a fake MCP client.
 * Feature: mcp-runtime, Property 16.
 */
import { describe, expect } from 'vitest';
import { fc, test } from '@fast-check/vitest';
import { applyUnique, freshUnique, loadFixtures, parseFixtures, UNIQUE_PLACEHOLDER } from './fixtures.js';
import { buildReport, failedCount, serializeReport, type ExorcismEntry } from './report.js';
import { exorciseTools, type ToolClient } from './run.js';
import { referenceManifest } from '../../test-support/manifests.js';

const entryArb: fc.Arbitrary<ExorcismEntry> = fc.record(
  {
    tool: fc.stringOf(fc.constantFrom(...'abcdefgh_'), { minLength: 1, maxLength: 10 }),
    result: fc.constantFrom('pass' as const, 'fail' as const, 'skipped' as const),
    durationMs: fc.nat({ max: 120_000 }),
    errorCode: fc.constantFrom('STEP_TIMEOUT', 'FIXTURE_MISSING', 'CALL_FAILED')
  },
  { requiredKeys: ['tool', 'result', 'durationMs'] }
);

describe('pbt exorcism report', () => {
  test.prop([fc.uniqueArray(entryArb, { selector: (entry) => entry.tool, maxLength: 8 }).chain((entries) => fc.tuple(fc.constant(entries), fc.shuffledSubarray(entries, { minLength: entries.length, maxLength: entries.length })))], {
    numRuns: 300
  })('pbt Feature: mcp-runtime, Property 16: the report serializes identically whatever the entry order', ([entries, shuffled]) => {
    const first = serializeReport(buildReport(entries));
    expect(serializeReport(buildReport(shuffled))).toBe(first);
    const report = JSON.parse(first);
    expect(Object.keys(report)).toEqual(['entries']);
    expect(report.entries).toHaveLength(entries.length);
    expect(failedCount(report)).toBe(entries.filter((entry) => entry.result === 'fail').length);
    for (const entry of report.entries) expect(Object.keys(entry).every((key) => ['tool', 'result', 'durationMs', 'errorCode'].includes(key))).toBe(true);
  });
});

function fakeClient(answer: (name: string, args: Record<string, unknown>) => Awaited<ReturnType<ToolClient['callTool']>>) {
  const calls: { name: string; arguments: Record<string, unknown> }[] = [];
  const client: ToolClient = {
    listTools: async () => ({ tools: [] }),
    callTool: async (request) => {
      calls.push(request);
      return answer(request.name, request.arguments);
    },
    close: async () => undefined
  };
  return { client, calls };
}

const manifest = referenceManifest();
const fixtures = parseFixtures(
  JSON.stringify({
    create_record: { documentNumber: `EX-${UNIQUE_PLACEHOLDER}`, fullName: 'Elena Prueba', birthDate: '01/02/1990', birthplace: '01', status: 'ACTIVE' },
    search_records: { documentNumber: `EX-${UNIQUE_PLACEHOLDER}` }
  })
);

describe('exorcism run', () => {
  test('mutating tools are skipped without --include-mutating; read-only tools run with the unique token replaced', async () => {
    const { client, calls } = fakeClient(() => ({ structuredContent: { records: [] } }));
    const entries = await exorciseTools(manifest, fixtures, client, { includeMutating: false, unique: '123', now: () => 0 });
    expect(entries.map((entry) => [entry.tool, entry.result])).toEqual([
      ['create_record', 'skipped'],
      ['search_records', 'pass'],
      ['change_record_status', 'skipped']
    ]);
    expect(calls).toEqual([{ name: 'search_records', arguments: { documentNumber: 'EX-123' } }]);
  });

  test('a missing fixture, an error result, an off-schema result and a thrown call each fail, and every tool still runs', async () => {
    const { client, calls } = fakeClient((name) => {
      if (name === 'create_record') return { isError: true, content: [{ type: 'text', text: JSON.stringify({ code: 'HTTP_ERROR' }) }] };
      if (name === 'search_records') return { structuredContent: { records: 'not a list' } };
      throw new Error('transport closed');
    });
    const entries = await exorciseTools(manifest, { ...fixtures, change_record_status: { documentNumber: 'X', newStatus: 'ACTIVE' } }, client, {
      includeMutating: true,
      unique: '9',
      now: () => 0
    });
    expect(entries.map((entry) => [entry.tool, entry.result, entry.errorCode])).toEqual([
      ['create_record', 'fail', 'HTTP_ERROR'],
      ['search_records', 'fail', 'OUTPUT_INVALID'],
      ['change_record_status', 'fail', 'CALL_FAILED']
    ]);
    expect(calls).toHaveLength(3);
    const withoutFixture = await exorciseTools(manifest, {}, fakeClient(() => ({})).client, { includeMutating: false, unique: '1' });
    expect(withoutFixture[1]).toMatchObject({ tool: 'search_records', result: 'fail', errorCode: 'FIXTURE_MISSING' });
  });

  test('an error body with a code outside the closed list is reported as CALL_FAILED', async () => {
    const { client } = fakeClient(() => ({ isError: true, content: [{ type: 'text', text: '{"code":"<b>injected</b>"}' }] }));
    const [, search] = await exorciseTools(manifest, fixtures, client, { includeMutating: false, unique: '1' });
    expect(search.errorCode).toBe('CALL_FAILED');
  });
});

describe('fixtures', () => {
  test('an unreadable fixture file is FIXTURE_UNREADABLE', async () => {
    await expect(loadFixtures('does-not-exist/fixtures.json')).rejects.toMatchObject({ code: 'FIXTURE_UNREADABLE' });
  });

  test('invalid fixture files are refused with stable codes', () => {
    expect(() => parseFixtures('{oops')).toThrow(expect.objectContaining({ code: 'FIXTURE_INVALID_JSON' }));
    expect(() => parseFixtures('[]')).toThrow(expect.objectContaining({ code: 'FIXTURE_INVALID_JSON' }));
    expect(() => parseFixtures('{"search_records": 5}')).toThrow(expect.objectContaining({ code: 'FIXTURE_INVALID_JSON' }));
  });

  test('the unique token is replaced in every string, and fresh values are numeric and differ', () => {
    expect(applyUnique({ a: `x${UNIQUE_PLACEHOLDER}y${UNIQUE_PLACEHOLDER}`, b: 3 }, '42')).toEqual({ a: 'x42y42', b: 3 });
    expect(freshUnique(1000, 0.5)).toBe('1000500');
    expect(freshUnique()).toMatch(/^\d+$/);
  });
});
