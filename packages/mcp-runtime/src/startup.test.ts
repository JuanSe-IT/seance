/**
 * Startup hardening: the call budget stays under the CDN timeout, a manifest with a
 * pattern that backtracks exponentially never starts, and a browser that cannot
 * launch stops startup with a one-line cause.
 */
import { spawn } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, test } from 'vitest';
import { parseManifest, serializeManifest } from '@seance/core';
import { launchFailureCause } from './browser-host.js';
import { DEFAULT_CONFIG, resolveConfig } from './config.js';
import { createLogger } from './logger.js';
import { loadManifest } from './manifest-loader.js';
import { startRuntime } from './runtime.js';
import { referenceManifest, referenceText } from '../test-support/manifests.js';

const BIN = fileURLToPath(new URL('../bin/seance.mjs', import.meta.url));
const CDN_ORIGIN_READ_TIMEOUT_MS = 60_000;

describe('call budget', () => {
  test('the default call budget ends before the CDN origin timeout, leaving room for the answer', () => {
    expect(DEFAULT_CONFIG.callTimeoutMs).toBe(45_000);
    expect(DEFAULT_CONFIG.callTimeoutMs).toBeLessThanOrEqual(CDN_ORIGIN_READ_TIMEOUT_MS - 10_000);
  });
});

describe('unsafe patterns', () => {
  const dir = mkdtempSync(join(tmpdir(), 'seance-pattern-'));
  const withPattern = (pattern: string) => {
    const manifest = JSON.parse(referenceText);
    manifest.tools[1].inputSchema.properties.nameSubstring.pattern = pattern;
    manifest.tools[1].inputSchema.properties.nameSubstring.maxLength = 100;
    const path = join(dir, `m-${Buffer.from(pattern).toString('hex')}.json`);
    writeFileSync(path, JSON.stringify(manifest));
    return path;
  };

  test('a nested quantifier such as ^(a+)+$ is refused when the manifest loads', async () => {
    await expect(loadManifest(withPattern('^(a+)+$'))).rejects.toMatchObject({ code: 'MANIFEST_INVALID' });
    await expect(loadManifest(withPattern('^([a-z]|[a-z]{2})*$'))).rejects.toMatchObject({ code: 'MANIFEST_INVALID' });
  });

  test('a linear pattern still loads', async () => {
    expect((await loadManifest(withPattern("^[\\p{L} '-]+$"))).tools).toHaveLength(3);
  });

  test('`seance serve` exits with status 1 and MANIFEST_INVALID, before any transport or browser', async () => {
    const child = spawn(process.execPath, [BIN, 'serve', '--manifest', withPattern('^(a+)+$')], { stdio: ['ignore', 'pipe', 'pipe'] });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (chunk) => (stdout += chunk));
    child.stderr.on('data', (chunk) => (stderr += chunk));
    const status = await new Promise<number | null>((resolve) => child.once('exit', resolve));
    expect(status).toBe(1);
    expect(stderr).toMatch(/^MANIFEST_INVALID: /);
    expect(stderr).toContain('/pattern');
    expect(stdout).toBe('');
  }, 30_000);
});

describe('browser launch failures', () => {
  test('a sandbox failure gets a fixed hint; other failures keep one line without URLs', () => {
    const sandbox = new Error('browserType.launch: Target closed\n[pid=1][err] No usable sandbox! Update your kernel\nhttps://chromium.example/linux-sandbox');
    expect(launchFailureCause(sandbox)).toMatch(/^Chromium sandbox unavailable: .*SEANCE_CHROMIUM_SANDBOX=0$/);
    expect(launchFailureCause(new Error("browserType.launch: Executable doesn't exist at /ms-playwright/chrome"))).toMatch(/not installed/);
    const other = launchFailureCause(new Error('browserType.launch: failed http://10.0.0.1:9/x\nsecond line'));
    expect(other).toBe('browserType.launch: failed <url>');
  });

  test('a browser that cannot launch stops startup with BROWSER_UNAVAILABLE and logs one line', async () => {
    const lines: string[] = [];
    const manifest = parseManifest(serializeManifest({ ...referenceManifest(), target: { name: 'Local', baseUrl: 'http://127.0.0.1:9' } }));
    const attempt = startRuntime(manifest, {
      config: resolveConfig(),
      allowance: { allowedHosts: ['127.0.0.1'], allowedOrigins: [] },
      sandbox: true,
      logger: createLogger((line) => lines.push(line)),
      launch: async () => {
        throw new Error('browserType.launch: Target closed\nNo usable sandbox!');
      }
    });
    await expect(attempt).rejects.toMatchObject({ code: 'BROWSER_UNAVAILABLE' });
    expect(lines).toHaveLength(1);
    expect(JSON.parse(lines[0])).toEqual({ event: 'browser_launch_failed', cause: expect.stringMatching(/^Chromium sandbox unavailable/) });
  });
});
