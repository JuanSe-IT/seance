/**
 * scan(): validate the target, start the egress proxy and Chromium, observe,
 * compile, and always clean up.
 */

import { lookup } from 'node:dns/promises';
import { randomInt } from 'node:crypto';
import type { Browser } from 'playwright';
import { utcInstant } from '../manifest/primitives.js';
import { launchBrowser } from './browser.js';
import { compile } from './compile/compile.js';
import { crawl } from './crawler.js';
import { ScanError } from './errors.js';
import type { ScanWarning, ScanWarningCode } from './errors.js';
import { startEgressProxy } from './egress-proxy.js';
import type { EgressProxy } from './egress-proxy.js';
import { resolveTarget } from './target-policy.js';
import { redactPath } from './text.js';
import { resolveLimits } from './types.js';
import type { ScanEvent, ScanOptions, ScanResult } from './types.js';

const PROBE_LETTERS = 'BCDFGHJKLMNPQRSTVWXZ';

function randomProbeId(): string {
  return Array.from({ length: 8 }, () => PROBE_LETTERS[randomInt(PROBE_LETTERS.length)]).join('');
}

async function systemResolver(host: string): Promise<string[]> {
  const answers = await lookup(host, { all: true, verbatim: true });
  return answers.map((answer) => answer.address);
}

function checkOptions(options: ScanOptions): { generatedAt: string; probeId: string } {
  if (typeof options !== 'object' || options === null) throw new ScanError('OPTIONS_INVALID', 'options are required');
  if (typeof options.submitForms !== 'boolean') {
    throw new ScanError('OPTIONS_INVALID', 'submitForms must be set to true or false: submitting forms changes data in the target');
  }
  if (!options.policy || !Array.isArray(options.policy.allowedOrigins)) {
    throw new ScanError('OPTIONS_INVALID', 'policy.allowedOrigins must be a list of origins');
  }
  const probeId = options.probeId ?? randomProbeId();
  if (!/^[A-Za-z]{6,12}$/.test(probeId)) throw new ScanError('OPTIONS_INVALID', 'probeId must be 6 to 12 letters');
  const generatedAt = options.generatedAt ?? (options.clock ?? (() => new Date()))().toISOString();
  if (!utcInstant.safeParse(generatedAt).success) {
    throw new ScanError('OPTIONS_INVALID', 'generatedAt must be a UTC instant such as 2026-01-01T00:00:00.000Z');
  }
  return { generatedAt, probeId };
}

export async function scan(options: ScanOptions): Promise<ScanResult> {
  const { generatedAt, probeId } = checkOptions(options);
  const limits = resolveLimits(options.limits);
  const target = await resolveTarget(options.startUrl, options.policy, options.resolveHost ?? systemResolver);

  const warnings: ScanWarning[] = [];
  const emit = (event: ScanEvent) => {
    try {
      options.onProgress?.(event);
    } catch {
      // a failing progress listener must not break the scan
    }
  };
  const warn = (code: ScanWarningCode, message: string, path?: string) => {
    const warning: ScanWarning = path === undefined ? { code, message } : { code, message, path: redactPath(path, probeId) };
    warnings.push(warning);
    emit({ type: 'warning', warning });
  };

  if (options.signal?.aborted) throw new ScanError('SCAN_ABORTED', 'the scan was aborted');
  emit({ type: 'scan-started', origin: target.origin });

  let proxy: EgressProxy | null = null;
  let browser: Browser | null = null;
  try {
    proxy = await startEgressProxy({
      targetHost: target.host,
      targetPort: target.port,
      pinnedAddress: target.pinnedAddress,
      maxResponseBytes: limits.maxResponseBytes,
      maxTransferBytes: limits.maxTransferBytes,
      idleTimeoutMs: limits.actionTimeoutMs
    });
    try {
      browser = await launchBrowser(proxy.url, options.chromiumSandbox !== false);
    } catch (error) {
      throw new ScanError('BROWSER_FAILED', `Chromium could not be started: ${(error as Error).message.split('\n')[0]}`);
    }
    const onAbort = () => void browser?.close().catch(() => undefined);
    options.signal?.addEventListener('abort', onAbort, { once: true });

    let crawled;
    try {
      crawled = await crawl({
        browser,
        origin: target.origin,
        startPath: `${target.startUrl.pathname}${target.startUrl.search}`,
        probeId,
        submitForms: options.submitForms,
        limits,
        stopAt: Date.now() + limits.scanTimeoutMs,
        signal: options.signal,
        emit,
        warn
      });
    } catch (error) {
      if (options.signal?.aborted) throw new ScanError('SCAN_ABORTED', 'the scan was aborted', warnings);
      if (error instanceof ScanError) throw new ScanError(error.code, error.message, warnings);
      throw new ScanError('BROWSER_FAILED', `the browser failed during the scan: ${(error as Error).message.split('\n')[0]}`, warnings);
    } finally {
      options.signal?.removeEventListener('abort', onAbort);
    }

    for (const host of proxy.blockedHosts()) warn('REQUEST_BLOCKED', `a request to ${host} was blocked`);
    if (proxy.transferLimitReached()) warn('TRANSFER_LIMIT', 'the transfer limit was reached; some responses were cut');

    const { observation } = crawled;
    let compiled;
    try {
      compiled = compile(observation, { generatedAt, targetName: options.targetName });
    } catch (error) {
      if (error instanceof ScanError) {
        for (const warning of error.warnings) {
          warnings.push(warning);
          emit({ type: 'warning', warning });
        }
        throw new ScanError(error.code, error.message, warnings);
      }
      throw error;
    }
    for (const warning of compiled.warnings) {
      warnings.push(warning);
      emit({ type: 'warning', warning });
    }
    for (const tool of compiled.manifest.tools) emit({ type: 'tool-emitted', name: tool.name, mutating: tool.mutating });

    const stats = {
      pages: crawled.pages,
      forms: observation.forms.length,
      submissions: observation.submissions.length,
      tools: compiled.manifest.tools.length
    };
    emit({ type: 'scan-finished', tools: stats.tools, pages: stats.pages, submissions: stats.submissions, warnings: warnings.length });
    return { manifest: compiled.manifest, json: compiled.json, warnings, stats };
  } finally {
    await browser?.close().catch(() => undefined);
    await proxy?.close().catch(() => undefined);
  }
}
