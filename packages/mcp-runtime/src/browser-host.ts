/**
 * Browser lifecycle. One Chromium process is launched by the startup probe (or the
 * first call) and reused; every call gets a new context (no shared cookies or
 * storage) that the caller must close. A crashed or closed browser is replaced on
 * the next call. A failed launch is reported once per attempt as a one-line cause.
 *
 * Every context is confined twice: all traffic goes through the origin proxy, and a
 * route handler aborts any request that is not http(s) on the Target origin.
 */
import { chromium, type Browser, type BrowserContext, type LaunchOptions, type Page } from 'playwright';
import { isAllowedRequest } from './request-guard.js';

export type Launch = (options: LaunchOptions) => Promise<Browser>;

export interface BrowserHostOptions {
  targetOrigin: string;
  /** Origin proxy URL; every request of every context goes through it. */
  proxyUrl: string;
  /** Chromium's own sandbox. Disable only where the container requires it. */
  sandbox: boolean;
  stepTimeoutMs: number;
  launch?: Launch;
  /** Receives a one-line cause when Chromium fails to start (no URLs, no inputs). */
  onLaunchFailure?: (cause: string) => void;
}

const SANDBOX_HINT = /sandbox|namespace|clone|setns|unshare|EPERM|Operation not permitted/i;
const MISSING_HINT = /Executable doesn't exist|playwright install/i;

/**
 * A one-line, data-free cause for a launch failure. Playwright's message carries the
 * browser's stderr; only a fixed hint or the first line, without URLs, is kept.
 */
export function launchFailureCause(error: unknown): string {
  const text = error instanceof Error ? error.message : String(error);
  if (SANDBOX_HINT.test(text)) {
    return 'Chromium sandbox unavailable: allow user namespaces with a seccomp profile, or set SEANCE_CHROMIUM_SANDBOX=0';
  }
  if (MISSING_HINT.test(text)) return 'Chromium is not installed: run npx playwright install chromium';
  const first = text.split('\n').map((line) => line.trim()).find((line) => line !== '') ?? 'unknown error';
  return first.replace(/[a-z][a-z0-9+.-]*:\/\/\S+/gi, '<url>').replace(/[^\x20-\x7e]/g, '').slice(0, 200);
}

export interface Session {
  context: BrowserContext;
  page: Page;
}

export class BrowserHost {
  private browser: Promise<Browser> | null = null;
  private readonly contexts = new Set<BrowserContext>();
  private closed = false;

  constructor(private readonly options: BrowserHostOptions) {}

  /** Open contexts, for shutdown and tests. */
  get openContexts(): number {
    return this.contexts.size;
  }

  /** A new context with one page. The caller closes `context` when the call ends. */
  async openSession(): Promise<Session> {
    if (this.closed) throw new Error('browser host is closed');
    const browser = await this.getBrowser();
    const context = await browser.newContext({
      acceptDownloads: false,
      permissions: [],
      serviceWorkers: 'block',
      javaScriptEnabled: true
    });
    this.contexts.add(context);
    context.on('close', () => this.contexts.delete(context));
    try {
      context.setDefaultTimeout(this.options.stepTimeoutMs);
      context.setDefaultNavigationTimeout(this.options.stepTimeoutMs);
      await context.route('**/*', (route) =>
        isAllowedRequest(route.request().url(), this.options.targetOrigin)
          ? route.continue()
          : route.abort('blockedbyclient')
      );
      let page: Page | null = null;
      context.on('page', (opened) => {
        if (page !== null && opened !== page) void opened.close().catch(() => undefined);
      });
      page = await context.newPage();
      return { context, page };
    } catch (error) {
      await context.close().catch(() => undefined);
      throw error;
    }
  }

  /** Launches the browser and opens and closes one context. Throws when Chromium cannot start. */
  async probe(): Promise<void> {
    const { context } = await this.openSession();
    await context.close();
  }

  async close(): Promise<void> {
    this.closed = true;
    await Promise.all([...this.contexts].map((context) => context.close().catch(() => undefined)));
    const pending = this.browser;
    this.browser = null;
    if (pending) await (await pending.catch(() => null))?.close().catch(() => undefined);
  }

  private getBrowser(): Promise<Browser> {
    if (this.browser) return this.browser;
    const launch = this.options.launch ?? ((options: LaunchOptions) => chromium.launch(options));
    const launching = launch({
      headless: true,
      chromiumSandbox: this.options.sandbox,
      // `<-loopback>` removes Chromium's implicit loopback bypass, so local targets use the proxy too.
      proxy: { server: this.options.proxyUrl, bypass: '<-loopback>' }
    });
    this.browser = launching;
    launching.then(
      (browser) =>
        browser.on('disconnected', () => {
          if (this.browser === launching) this.browser = null;
        }),
      (error: unknown) => {
        if (this.browser === launching) this.browser = null;
        this.options.onLaunchFailure?.(launchFailureCause(error));
      }
    );
    return launching;
  }
}
