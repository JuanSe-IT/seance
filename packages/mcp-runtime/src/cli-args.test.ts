/** Command-line parsing, startup errors and the log format. */
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, test } from 'vitest';
import { parseCli } from './cli-args.js';
import { DEFAULT_CONFIG } from './config.js';
import { createLogger } from './logger.js';
import { describeStartupFailure, loadManifest } from './manifest-loader.js';
import { referenceText } from '../test-support/manifests.js';

const usage = (argv: string[], env: NodeJS.ProcessEnv = {}) => {
  try {
    parseCli(argv, env);
  } catch (error) {
    return (error as { code: string }).code;
  }
  return 'accepted';
};

describe('command line', () => {
  test('serve over stdio with defaults', () => {
    const options = parseCli(['serve', '--manifest', 'm.json'], {});
    expect(options).toMatchObject({ command: 'serve', manifest: 'm.json', config: DEFAULT_CONFIG, sandbox: true, http: undefined });
  });

  test('serve over HTTP with limits, allowances and environment', () => {
    const options = parseCli(
      ['serve', '--manifest', 'm.json', '--http', '8080', '--host', '0.0.0.0', '--allow-local-target', 'localhost', '--max-concurrent', '1', '--call-timeout', '90000'],
      { SEANCE_ALLOWED_TARGETS: 'http://legacy:3000, http://other:3000', SEANCE_ALLOWED_ORIGINS: 'https://dash.test', SEANCE_CHROMIUM_SANDBOX: '0' }
    );
    expect(options).toMatchObject({
      http: { port: 8080, host: '0.0.0.0', allowedOrigins: ['https://dash.test'] },
      allowance: { allowedHosts: ['localhost'], allowedOrigins: ['http://legacy:3000', 'http://other:3000'] },
      sandbox: false,
      config: { maxConcurrentCalls: 1, callTimeoutMs: 90_000 }
    });
  });

  test('exorcise passes the serve flags on to the child server', () => {
    const options = parseCli(['exorcise', '--manifest', 'm.json', '--fixtures', 'f.json', '--include-mutating', '--allow-local-target', 'localhost', '--step-timeout', '5000'], {});
    expect(options).toMatchObject({
      command: 'exorcise',
      includeMutating: true,
      report: 'exorcism-report.json',
      serveArgs: ['--allow-local-target', 'localhost', '--step-timeout', '5000']
    });
  });

  test('missing, unknown or out-of-range arguments are USAGE errors', () => {
    expect(usage([])).toBe('USAGE');
    expect(usage(['scan', '--manifest', 'm.json'])).toBe('USAGE');
    expect(usage(['serve'])).toBe('USAGE');
    expect(usage(['serve', '--manifest', 'm.json', '--shell'])).toBe('USAGE');
    expect(usage(['serve', '--manifest', 'm.json', '--http', '70000'])).toBe('USAGE');
    expect(usage(['serve', '--manifest', 'm.json', '--host', '0.0.0.0'])).toBe('USAGE');
    expect(usage(['serve', '--manifest', 'm.json', '--step-timeout', '30001'])).toBe('USAGE');
    expect(usage(['serve', '--manifest', 'm.json', '--call-timeout', '120001'])).toBe('USAGE');
    expect(usage(['serve', '--manifest', 'm.json', '--max-concurrent', '0'])).toBe('USAGE');
    expect(usage(['serve', '--manifest', 'm.json', '--max-queue', 'lots'])).toBe('USAGE');
    expect(usage(['exorcise', '--manifest', 'm.json'])).toBe('USAGE');
    expect(usage(['serve', '--manifest', 'm.json', '--step-timeout', '30000', '--call-timeout', '120000'])).toBe('accepted');
  });
});

describe('manifest loading', () => {
  const dir = mkdtempSync(join(tmpdir(), 'seance-runtime-'));

  test('a valid manifest loads', async () => {
    const path = join(dir, 'ok.json');
    writeFileSync(path, referenceText);
    expect((await loadManifest(path)).tools).toHaveLength(3);
  });

  test('an unreadable file is MANIFEST_UNREADABLE', async () => {
    await expect(loadManifest(join(dir, 'missing.json'))).rejects.toMatchObject({ code: 'MANIFEST_UNREADABLE' });
  });

  test('an invalid manifest reports its code and every issue path', async () => {
    const path = join(dir, 'bad.json');
    const broken = JSON.parse(referenceText);
    broken.tools[0].steps[1].param = 'ghost';
    broken.tools[1].name = 'Bad Name';
    writeFileSync(path, JSON.stringify(broken));
    const error = await loadManifest(path).catch((e) => e);
    const lines = describeStartupFailure(error);
    expect(lines[0]).toMatch(/^MANIFEST_INVALID: /);
    expect(lines.length).toBeGreaterThan(1);
    expect(lines.slice(1).every((line) => line.startsWith('  /tools/'))).toBe(true);
  });

  test('text that is not JSON and an unsupported version keep their manifest codes', async () => {
    const notJson = join(dir, 'not.json');
    writeFileSync(notJson, '{ nope');
    await expect(loadManifest(notJson)).rejects.toMatchObject({ code: 'MANIFEST_INVALID_JSON' });
    const v2 = join(dir, 'v2.json');
    writeFileSync(v2, JSON.stringify({ ...JSON.parse(referenceText), manifestVersion: '2' }));
    await expect(loadManifest(v2)).rejects.toMatchObject({ code: 'MANIFEST_UNSUPPORTED_VERSION' });
  });

  test('an oversized file is MANIFEST_TOO_LARGE without being read in full', async () => {
    const path = join(dir, 'big.json');
    writeFileSync(path, ' '.repeat(3 * 1024 * 1024));
    await expect(loadManifest(path)).rejects.toMatchObject({ code: 'MANIFEST_TOO_LARGE' });
  });
});

describe('logger', () => {
  test('one JSON line per call with only the tool, duration, outcome and code', () => {
    const lines: string[] = [];
    createLogger((line) => lines.push(line)).call({ tool: 'search_records', durationMs: 12, outcome: 'error', code: 'BUSY', ...({ input: 'x' } as object) });
    expect(lines).toEqual(['{"event":"call","tool":"search_records","durationMs":12,"outcome":"error","code":"BUSY"}\n']);
  });
});
