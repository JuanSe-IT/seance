/**
 * Chromium launch and per-visit browser contexts.
 *
 * All traffic goes through the egress proxy (loopback included). Contexts run
 * with JavaScript disabled, block service workers, downloads and permissions,
 * and skip images, fonts and media.
 */

import { chromium } from 'playwright';
import type { Browser, BrowserContext } from 'playwright';

const SKIPPED_RESOURCES = new Set(['image', 'font', 'media']);

export async function launchBrowser(proxyUrl: string, sandbox: boolean): Promise<Browser> {
  return chromium.launch({
    headless: true,
    chromiumSandbox: sandbox,
    args: [
      `--proxy-server=${proxyUrl}`,
      // Chromium bypasses proxies for loopback by default; this removes that exception.
      '--proxy-bypass-list=<-loopback>',
      '--disable-background-networking',
      '--disable-component-update',
      '--disable-default-apps',
      '--disable-domain-reliability',
      '--disable-sync',
      '--no-first-run',
      '--no-pings'
    ]
  });
}

/** A fresh, isolated context for one page visit or one Submission. */
export async function newScanContext(browser: Browser, origin: string, actionTimeoutMs: number): Promise<BrowserContext> {
  const context = await browser.newContext({
    javaScriptEnabled: false,
    serviceWorkers: 'block',
    acceptDownloads: false,
    permissions: [],
    locale: 'en-US',
    timezoneId: 'UTC',
    viewport: { width: 1024, height: 768 },
    ignoreHTTPSErrors: false
  });
  context.setDefaultTimeout(actionTimeoutMs);
  context.setDefaultNavigationTimeout(actionTimeoutMs);
  // Defense in depth: the proxy is the control, this keeps obvious off-origin traffic local.
  await context.route('**/*', async (route) => {
    const request = route.request();
    if (SKIPPED_RESOURCES.has(request.resourceType())) return route.abort('blockedbyclient');
    let url: URL;
    try {
      url = new URL(request.url());
    } catch {
      return route.abort('blockedbyclient');
    }
    if ((url.protocol !== 'http:' && url.protocol !== 'https:') || url.origin !== origin) {
      return route.abort('blockedbyclient');
    }
    return route.continue();
  });
  return context;
}

/** Path and query of a URL (no fragment). */
export function pathOf(href: string): string {
  const url = new URL(href);
  return `${url.pathname}${url.search}`;
}
