/**
 * Slow suite: scans of the real "Registro Civil 1999" application.
 * Feature: scanner, Property 14: Scan determinism against the real application.
 * Feature: scanner, Property 15: Scan then execute.
 */

import { chromium } from 'playwright';
import type { Browser } from 'playwright';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { fc, test } from '@fast-check/vitest';
import { parseManifest } from '../manifest/parse.js';
import type { SpiritManifest } from '../manifest/schema.js';
import { referenceText } from '../manifest/test-support/reference.js';
import { ScanError } from './errors.js';
import { scan } from './scan.js';
import type { ScanEvent, ScanOptions } from './types.js';
import { startLegacyApp } from './test-support/legacy-app.js';
import type { LegacyApp } from './test-support/legacy-app.js';
import { runTool } from './test-support/run-tool.js';
import { contract } from './test-support/skeleton.js';

const generatedAt = '2026-01-01T00:00:00.000Z';
let app: LegacyApp;
let browser: Browser;
let manifest: SpiritManifest;
let json: string;
let events: ScanEvent[];
let warningCodes: string[];

const options = (overrides: Partial<ScanOptions> = {}): ScanOptions => ({
  startUrl: `${app.origin}/`,
  policy: { allowedOrigins: [app.origin] },
  submitForms: true,
  generatedAt,
  probeId: 'Qwertyz',
  ...overrides
});

beforeAll(async () => {
  app = await startLegacyApp();
  await app.reset();
  events = [];
  const result = await scan(options({ onProgress: (event) => events.push(event) }));
  manifest = result.manifest;
  json = result.json;
  warningCodes = result.warnings.map((warning) => warning.code);
  browser = await chromium.launch();
});

afterAll(async () => {
  await browser?.close();
  await app?.stop();
});

describe('scan of Registro Civil 1999', () => {
  it('emits the three flows without warnings', () => {
    expect(manifest.tools.map((tool) => [tool.name, tool.mutating])).toEqual([
      ['create_record', true],
      ['search_records', false],
      ['change_record_status', true]
    ]);
    expect(warningCodes).toEqual([]);
    expect(manifest.target).toEqual({ name: 'Registro Civil 1999', baseUrl: app.origin });
  });

  it('matches the hand-written reference manifest on names, flags, inputs and steps', () => {
    expect(contract(manifest)).toEqual(contract(parseManifest(referenceText)));
  });

  it('is already in canonical form and contains no synthetic value', () => {
    expect(json.toLowerCase()).not.toContain('qwertyz');
    expect(JSON.stringify(events).toLowerCase()).not.toContain('qwertyz');
  });

  it('reports progress in order, with redacted paths', () => {
    expect(events[0]).toEqual({ type: 'scan-started', origin: app.origin });
    expect(events.at(-1)).toMatchObject({ type: 'scan-finished', tools: 3, submissions: 3 });
    expect(events).toContainEqual({ type: 'form-found', path: '/records/{probe}/change-status', fields: 1 });
    expect(events.filter((event) => event.type === 'tool-emitted')).toHaveLength(3);
  });

  it('uses only locators that are unique on the real pages', () => {
    const targets = manifest.tools.flatMap((tool) => tool.steps.flatMap((step) => ('target' in step ? [step.target] : [])));
    expect(targets.length).toBeGreaterThan(10);
    expect(targets.filter((target) => target.strategy === 'css').map((target) => (target as { value: string }).value).sort()).toEqual([
      'table table',
      'table table',
      'table.results-table'
    ]);
  });
});

const probeId = fc.stringOf(fc.constantFrom(...'BCDFGHJKLMNPQRSTVWXZ'), { minLength: 6, maxLength: 9 });

test.prop([probeId, probeId], { numRuns: 2 })(
  'pbt 14: scans with different Probe IDs produce byte-identical manifests',
  async (first, second) => {
    const one = await scan(options({ probeId: first }));
    const two = await scan(options({ probeId: second }));
    expect(two.json).toBe(one.json);
    expect(one.json).toBe(json);
  }
);

const SEEDS = new Set(Array.from({ length: 10 }, (_unused, i) => `DOC${String(i + 1).padStart(3, '0')}`));
const recordArb = fc.record({
  documentNumber: fc.stringOf(fc.constantFrom(...'ABCDEFGHJK0123456789-'), { minLength: 4, maxLength: 12 }).filter((doc) => !SEEDS.has(doc) && !doc.startsWith('-')),
  fullName: fc.array(fc.constantFrom('Ana', 'José', 'Núñez', "O'Neil", 'María-José', 'Pérez'), { minLength: 2, maxLength: 3 }).map((parts) => parts.join(' ')),
  birthDate: fc.tuple(fc.integer({ min: 1, max: 28 }), fc.integer({ min: 1, max: 12 }), fc.integer({ min: 1900, max: 2020 })).map(
    ([d, m, y]) => `${String(d).padStart(2, '0')}/${String(m).padStart(2, '0')}/${y}`
  ),
  birthplace: fc.constantFrom('01', '02', '03', '04', '05', '06', '07'),
  status: fc.constantFrom('ACTIVE', 'SUSPENDED', 'ARCHIVED')
});

test.prop([recordArb, fc.constantFrom('ACTIVE', 'SUSPENDED', 'ARCHIVED')], { numRuns: 5 })(
  'pbt 15: the scanned tools create, find and update a record in the real application',
  async (record, newStatus) => {
    await app.reset();
    const tool = (name: string) => manifest.tools.find((entry) => entry.name === name)!;
    const run = async (name: string, input: Record<string, string>) => {
      const context = await browser.newContext({ javaScriptEnabled: false });
      try {
        return await runTool(await context.newPage(), app.origin, tool(name), input);
      } finally {
        await context.close();
      }
    };

    const created = await run('create_record', record);
    expect(created).toMatchObject({ documentNumber: record.documentNumber, fullName: record.fullName, status: record.status });

    const found = await run('search_records', { documentNumber: record.documentNumber });
    expect(found.records).toEqual([expect.objectContaining({ documentNumber: record.documentNumber, fullName: record.fullName })]);

    const changed = await run('change_record_status', { documentNumber: record.documentNumber, newStatus });
    expect(changed).toMatchObject({ documentNumber: record.documentNumber, status: newStatus });
  }
);

describe('scan options', () => {
  it('finds forms but emits no tool when submitting is not allowed', async () => {
    try {
      await scan(options({ submitForms: false }));
      expect.unreachable();
    } catch (error) {
      expect((error as ScanError).code).toBe('NO_TOOLS_FOUND');
      expect((error as ScanError).warnings.map((warning) => warning.code)).toContain('FORMS_NOT_SUBMITTED');
    }
  });

  it('stops with SCAN_ABORTED when aborted, and the application keeps working', async () => {
    const controller = new AbortController();
    const started = Date.now();
    try {
      await scan(options({ signal: controller.signal, onProgress: (event) => event.type === 'page-visited' && controller.abort() }));
      expect.unreachable();
    } catch (error) {
      expect((error as ScanError).code).toBe('SCAN_ABORTED');
    }
    expect(Date.now() - started).toBeLessThan(30_000);
    expect((await fetch(`${app.origin}/`)).status).toBe(200);
  });

  it('fails with TARGET_UNREACHABLE when the start page does not load', async () => {
    try {
      await scan(options({ startUrl: `${app.origin}/no-such-page` }));
      expect.unreachable();
    } catch (error) {
      expect((error as ScanError).code).toBe('TARGET_UNREACHABLE');
    }
  });
});
