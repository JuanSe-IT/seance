/**
 * Slow suite: a real Chromium against the real legacy application on a free port.
 * Feature: mcp-runtime, Property 15, plus containment and transport checks.
 */
import { spawn } from 'node:child_process';
import http from 'node:http';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, beforeEach, describe, expect } from 'vitest';
import { fc, test } from '@fast-check/vitest';
import { parseManifest, serializeManifest } from '@seance/core';
import { resolveConfig } from './config.js';
import { parseFixtures } from './exorcism/fixtures.js';
import { connectChild, exorciseTools } from './exorcism/run.js';
import { silentLogger } from './logger.js';
import { startRuntime, type Runtime } from './runtime.js';
import { freePort, startLegacyApp, type LegacyApp } from '../test-support/legacy-app.js';
import { referenceAt, referenceManifest } from '../test-support/manifests.js';

const BIN = fileURLToPath(new URL('../bin/seance.mjs', import.meta.url));
const FIXTURES = fileURLToPath(new URL('../fixtures/legacy-exorcism.json', import.meta.url));
const SANDBOX = process.env.SEANCE_CHROMIUM_SANDBOX !== '0';
// Short enough to keep the slow suite fast, long enough for a loaded machine to render a page.
const HOSTILE_STEP_MS = 2_500;
const HOSTILE_CALL_MS = 8_000;

let app: LegacyApp;
let runtime: Runtime;

const body = (result: { content: { text: string }[] }) => JSON.parse(result.content[0].text);

beforeAll(async () => {
  app = await startLegacyApp();
  runtime = await startRuntime(referenceAt(app.baseUrl), {
    config: resolveConfig(),
    allowance: { allowedHosts: ['127.0.0.1'], allowedOrigins: [] },
    sandbox: SANDBOX,
    logger: silentLogger
  });
}, 60_000);

afterAll(async () => {
  await runtime?.close();
  await app?.stop();
});

beforeEach(() => app.reset());

const LETTERS = [...'abcdefghijklmnopqrstuvwxyzáéíóúñ'];
const nameWord = fc.stringOf(fc.constantFrom(...LETTERS), { minLength: 2, maxLength: 10 }).map((w) => w[0].toUpperCase() + w.slice(1));
const recordArb = fc.record({
  documentNumber: fc.stringOf(fc.constantFrom(...'ABCDEFGHJKLMNPQRSTUVWXYZ0123456789-'), { minLength: 4, maxLength: 16 }).map((s) => `P${s}`),
  fullName: fc.array(nameWord, { minLength: 1, maxLength: 3 }).map((words) => words.join(' ')),
  birthDate: fc.date({ min: new Date(Date.UTC(1900, 0, 1)), max: new Date(Date.UTC(2020, 11, 31)) }).map((d) =>
    [d.getUTCDate(), d.getUTCMonth() + 1].map((n) => String(n).padStart(2, '0')).concat(String(d.getUTCFullYear())).join('/')
  ),
  birthplace: fc.constantFrom('01', '02', '03', '04', '05', '06', '07'),
  status: fc.constantFrom('ACTIVE', 'SUSPENDED', 'ARCHIVED')
});

describe('pbt legacy app round trip', () => {
  test.prop([recordArb], { numRuns: 15, endOnFailure: true })(
    'pbt Feature: mcp-runtime, Property 15: create then search returns the record; a duplicate create is an error',
    async (record) => {
      await app.reset();
      const created = await runtime.handler.handle('create_record', record);
      expect(created.isError, created.content[0].text).toBeUndefined();
      expect(created.structuredContent).toMatchObject({ documentNumber: record.documentNumber, fullName: record.fullName, status: record.status });

      const found = await runtime.handler.handle('search_records', { documentNumber: record.documentNumber });
      const records = (found.structuredContent as { records: { documentNumber: string; fullName: string }[] }).records;
      expect(records).toHaveLength(1);
      expect(records[0]).toMatchObject({ documentNumber: record.documentNumber, fullName: record.fullName, birthDate: record.birthDate });

      const duplicate = await runtime.handler.handle('create_record', record);
      expect(duplicate.isError).toBe(true);
      expect(body(duplicate as never)).toMatchObject({ code: 'HTTP_ERROR', action: 'click' });
    },
    300_000
  );
});

describe('legacy app examples', () => {
  test('change_record_status passes the confirmation page and returns the new status', async () => {
    const result = await runtime.handler.handle('change_record_status', { documentNumber: 'DOC001', newStatus: 'ARCHIVED' });
    expect(result.structuredContent).toEqual({ documentNumber: 'DOC001', status: 'ARCHIVED' });
  }, 60_000);

  test('a name search returns typed rows, and an empty search returns an empty list', async () => {
    const some = await runtime.handler.handle('search_records', { nameSubstring: 'ar' });
    expect(some.isError, some.content[0].text).toBeUndefined();
    expect((some.structuredContent as { records: unknown[] }).records.length).toBeGreaterThan(0);
    const none = await runtime.handler.handle('search_records', { documentNumber: 'NO-SUCH-1' });
    expect(none.structuredContent).toEqual({ records: [] });
  }, 60_000);

  test('a status change on an unknown record fails with HTTP_ERROR at the first step', async () => {
    const result = await runtime.handler.handle('change_record_status', { documentNumber: 'NO-SUCH-1', newStatus: 'ACTIVE' });
    expect(body(result as never)).toMatchObject({ code: 'HTTP_ERROR', stepIndex: 0, action: 'goto' });
  }, 60_000);

  test('`seance exorcise --include-mutating` passes every tool, writes the report and exits 0', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'seance-exorcism-'));
    const manifestPath = join(dir, 'manifest.json');
    const reportPath = join(dir, 'exorcism-report.json');
    writeFileSync(manifestPath, serializeManifest(referenceAt(app.baseUrl)));
    const args = [BIN, 'exorcise', '--manifest', manifestPath, '--fixtures', FIXTURES, '--report', reportPath, '--include-mutating', '--allow-local-target', '127.0.0.1'];
    const status = await new Promise<number | null>((resolve) => {
      const child = spawn(process.execPath, args, { stdio: 'ignore' });
      child.once('exit', resolve);
    });
    expect(status).toBe(0);
    const report = JSON.parse(readFileSync(reportPath, 'utf8'));
    expect(Object.keys(report)).toEqual(['entries']);
    expect(report.entries.map((entry: { tool: string; result: string }) => [entry.tool, entry.result])).toEqual([
      ['change_record_status', 'pass'],
      ['create_record', 'pass'],
      ['search_records', 'pass']
    ]);
  }, 120_000);

  test('over stdio, a real MCP client lists the tools, gets a result and gets an isError result', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'seance-stdio-'));
    const manifestPath = join(dir, 'manifest.json');
    writeFileSync(manifestPath, serializeManifest(referenceAt(app.baseUrl)));
    const client = await connectChild({ binPath: BIN, manifestPath, serveArgs: ['--allow-local-target', '127.0.0.1'], env: process.env });
    try {
      const fixtures = parseFixtures(readFileSync(FIXTURES, 'utf8'));
      const [, search] = await exorciseTools(referenceManifest(), fixtures, client, { includeMutating: false, unique: 'X' });
      expect(search).toMatchObject({ tool: 'search_records', result: 'pass' });
      const failed = await client.callTool({ name: 'search_records', arguments: {} });
      expect(failed.isError).toBe(true);
      expect(JSON.parse((failed.content as { text: string }[])[0].text).code).toBe('INPUT_INVALID');
    } finally {
      await client.close();
    }
  }, 120_000);
});

describe('containment against a hostile target', () => {
  let hostile: http.Server;
  let outside: http.Server;
  let outsideHits = 0;
  let hostileRuntime: Runtime;

  beforeAll(async () => {
    outside = http.createServer((_req, res) => {
      outsideHits += 1;
      res.end('outside');
    });
    const outsidePort = await freePort();
    await new Promise<void>((resolve) => outside.listen(outsidePort, '127.0.0.1', () => resolve()));
    hostile = http.createServer((req, res) => {
      if (req.url === '/hop') return res.writeHead(302, { location: '/away' }).end();
      if (req.url === '/away') return res.writeHead(302, { location: `http://127.0.0.1:${outsidePort}/secret` }).end();
      if (req.url === '/slow') return; // never answers
      res.writeHead(200, { 'content-type': 'text/html' });
      res.end(`<table><tr><td>Name</td><td>Ok</td></tr></table><img src="http://127.0.0.1:${outsidePort}/pixel">`);
    });
    const port = await freePort();
    await new Promise<void>((resolve) => hostile.listen(port, '127.0.0.1', () => resolve()));
    const tool = (name: string, path: string) => ({
      name,
      description: `Open ${path}.`,
      mutating: false,
      inputSchema: { type: 'object', additionalProperties: false, properties: {} },
      outputSchema: { type: 'object', additionalProperties: false, properties: { name: { type: 'string', description: 'Name.' } }, required: ['name'] },
      steps: [
        { action: 'goto', path },
        { action: 'extractFields', target: { strategy: 'css', value: 'table' }, fields: [{ label: 'Name', into: 'name' }] }
      ]
    });
    const manifest = parseManifest(
      JSON.stringify({
        ...JSON.parse(serializeManifest(referenceManifest())),
        target: { name: 'Hostile', baseUrl: `http://127.0.0.1:${port}` },
        tools: [tool('open_home', '/'), tool('open_hop', '/hop'), tool('open_slow', '/slow')]
      })
    );
    hostileRuntime = await startRuntime(manifest, {
      config: resolveConfig({ stepTimeoutMs: HOSTILE_STEP_MS, callTimeoutMs: HOSTILE_CALL_MS }),
      allowance: { allowedHosts: ['127.0.0.1'], allowedOrigins: [] },
      sandbox: SANDBOX,
      logger: silentLogger
    });
  }, 60_000);

  afterAll(async () => {
    await hostileRuntime?.close();
    hostile?.close();
    outside?.close();
  });

  test('sub-resources off the target origin are never fetched', async () => {
    outsideHits = 0;
    const result = await hostileRuntime.handler.handle('open_home', {});
    expect(result.structuredContent).toEqual({ name: 'Ok' });
    expect(outsideHits).toBe(0);
  }, 60_000);

  test('a same-origin URL that redirects off the origin fails with NAVIGATION_FAILED and never reaches the other host', async () => {
    outsideHits = 0;
    const result = await hostileRuntime.handler.handle('open_hop', {});
    expect(body(result as never)).toMatchObject({ code: 'NAVIGATION_FAILED', stepIndex: 0 });
    expect(outsideHits).toBe(0);
  }, 60_000);

  test('a page that never answers fails with STEP_TIMEOUT, after one retry for a read-only tool, within the call budget', async () => {
    const startedAt = Date.now();
    const result = await hostileRuntime.handler.handle('open_slow', {});
    expect(body(result as never)).toMatchObject({ code: 'STEP_TIMEOUT', stepIndex: 0 });
    // Two attempts of one step timeout each, and an answer within the call budget.
    expect(Date.now() - startedAt).toBeGreaterThanOrEqual(2 * HOSTILE_STEP_MS);
    expect(Date.now() - startedAt).toBeLessThan(HOSTILE_CALL_MS + 1_000);
  }, 60_000);
});
