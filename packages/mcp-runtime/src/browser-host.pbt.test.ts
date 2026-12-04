/**
 * Browser host with a stubbed browser: context hygiene, confinement settings,
 * lazy launch and crash recovery.
 * Feature: mcp-runtime, Property 12.
 */
import { EventEmitter } from 'node:events';
import { describe, expect } from 'vitest';
import { fc, test } from '@fast-check/vitest';
import type { Browser, LaunchOptions } from 'playwright';
import { BrowserHost } from './browser-host.js';
import { PlaywrightExecutor } from './executor.js';
import { RuntimeError } from './errors.js';
import { InputValidator } from './input-validator.js';
import { createAjvCompiler } from './schema-validator.js';
import { referenceManifest } from '../test-support/manifests.js';

class StubContext extends EventEmitter {
  closed = false;
  options: unknown;
  routes = 0;
  constructor(private readonly onGoto: () => Promise<unknown>) {
    super();
  }
  setDefaultTimeout() {}
  setDefaultNavigationTimeout() {}
  async route() {
    this.routes += 1;
  }
  async newPage() {
    const page = Object.assign(new EventEmitter(), { goto: this.onGoto, mainFrame: () => null });
    this.emit('page', page);
    return page;
  }
  async close() {
    if (!this.closed) {
      this.closed = true;
      this.emit('close');
    }
  }
}

function stubBrowser(onGoto: () => Promise<unknown>) {
  const contexts: StubContext[] = [];
  const launches: LaunchOptions[] = [];
  let current: (EventEmitter & { close(): Promise<void> }) | null = null;
  const launch = async (options: LaunchOptions) => {
    launches.push(options);
    const browser = Object.assign(new EventEmitter(), {
      async newContext(contextOptions: unknown) {
        const context = new StubContext(onGoto);
        context.options = contextOptions;
        contexts.push(context);
        return context;
      },
      async close() {}
    });
    current = browser;
    return browser as unknown as Browser;
  };
  return { launch, contexts, launches, crash: () => current?.emit('disconnected') };
}

const manifest = referenceManifest();
const validator = new InputValidator(manifest, createAjvCompiler(), { maxStringLength: 1000 });
const call = validator.prepare('search_records', { documentNumber: 'DOC001' });

function hostWith(stub: ReturnType<typeof stubBrowser>) {
  return new BrowserHost({ targetOrigin: 'http://localhost:3000', proxyUrl: 'http://127.0.0.1:9', sandbox: true, stepTimeoutMs: 1000, launch: stub.launch });
}

describe('pbt browser host', () => {
  test.prop([fc.array(fc.constantFrom('ok', 'fail', 'throw', 'abort'), { minLength: 1, maxLength: 8 })], { numRuns: 60 })(
    'pbt Feature: mcp-runtime, Property 12: every opened context is closed, whatever the call outcome',
    async (outcomes) => {
      let index = 0;
      const stub = stubBrowser(async () => {
        const outcome = outcomes[index++];
        if (outcome === 'fail') throw new RuntimeError('HTTP_ERROR');
        if (outcome === 'throw') throw new Error('crash');
        return { status: () => 500 };
      });
      const host = hostWith(stub);
      const executor = new PlaywrightExecutor({ host, baseUrl: 'http://localhost:3000', stepTimeoutMs: 1000, maxRows: 10, maxExtractedStringLength: 100 });
      for (const outcome of outcomes) {
        const controller = new AbortController();
        if (outcome === 'abort') controller.abort();
        await executor.execute(call, { signal: controller.signal, remainingMs: () => 1000 }).catch(() => undefined);
      }
      expect(stub.contexts).toHaveLength(outcomes.length);
      expect(stub.contexts.every((context) => context.closed)).toBe(true);
      expect(host.openContexts).toBe(0);
      expect(stub.launches).toHaveLength(1);
    }
  );
});

describe('browser host examples', () => {
  test('contexts are confined: proxy for all traffic, no downloads, no permissions, service workers blocked, a route guard', async () => {
    const stub = stubBrowser(async () => null);
    const host = hostWith(stub);
    const { context } = await host.openSession();
    expect(stub.launches[0]).toMatchObject({ headless: true, chromiumSandbox: true, proxy: { server: 'http://127.0.0.1:9', bypass: '<-loopback>' } });
    expect(stub.contexts[0].options).toMatchObject({ acceptDownloads: false, permissions: [], serviceWorkers: 'block' });
    expect(stub.contexts[0].routes).toBe(1);
    await context.close();
    await host.close();
  });

  test('a crashed browser is replaced on the next call', async () => {
    const stub = stubBrowser(async () => null);
    const host = hostWith(stub);
    await (await host.openSession()).context.close();
    stub.crash();
    await (await host.openSession()).context.close();
    expect(stub.launches).toHaveLength(2);
    await host.close();
  });

  test('a failed launch fails the call with NAVIGATION_FAILED and is retried on the next call', async () => {
    let attempts = 0;
    const stub = stubBrowser(async () => null);
    const host = new BrowserHost({
      targetOrigin: 'http://localhost:3000',
      proxyUrl: 'http://127.0.0.1:9',
      sandbox: true,
      stepTimeoutMs: 1000,
      launch: async (options) => {
        attempts += 1;
        if (attempts === 1) throw new Error('no browser');
        return stub.launch(options);
      }
    });
    const executor = new PlaywrightExecutor({ host, baseUrl: 'http://localhost:3000', stepTimeoutMs: 1000, maxRows: 10, maxExtractedStringLength: 100 });
    const budget = { signal: new AbortController().signal, remainingMs: () => 1000 };
    await expect(executor.execute(call, budget)).rejects.toMatchObject({ code: 'NAVIGATION_FAILED' });
    await host.openSession();
    expect(attempts).toBe(2);
    await host.close();
    expect(host.openContexts).toBe(0);
  });

  test('extra pages opened by the legacy page are closed', async () => {
    const stub = stubBrowser(async () => null);
    const host = hostWith(stub);
    await host.openSession();
    const popup = Object.assign(new EventEmitter(), { closed: false, close: async () => void (popup.closed = true) });
    stub.contexts[0].emit('page', popup);
    expect(popup.closed).toBe(true);
    await host.close();
  });
});
