/**
 * PageDriver over a Playwright page. Maps each operation to auto-waiting locator
 * calls and each failure to a stable code:
 *
 * - a target that does not appear, or matches more than one element: TARGET_NOT_FOUND
 * - a wait that is not satisfied, or any other timeout: STEP_TIMEOUT
 * - a navigation that fails at the network level (including a blocked hop): NAVIGATION_FAILED
 *
 * Every timeout is the smaller of the step timeout and the time left in the call budget.
 */
import { errors, type Locator, type Page, type Response } from 'playwright';
import type { Target } from '@seance/core';
import { RuntimeError } from './errors.js';
import type { FieldRow, PageDriver, TableData } from './page-driver.js';

export interface DriverTiming {
  stepTimeoutMs: number;
  remainingMs(): number;
}

export interface DriverLimits {
  /** Characters kept per cell; longer text is cut to cap + 1 so the output check rejects it. */
  maxCellLength: number;
}

function isTimeout(error: unknown): boolean {
  return error instanceof errors.TimeoutError;
}

async function guard<T>(operation: () => Promise<T>, onTimeout: 'STEP_TIMEOUT' | 'TARGET_NOT_FOUND'): Promise<T> {
  try {
    return await operation();
  } catch (error) {
    if (error instanceof RuntimeError) throw error;
    throw new RuntimeError(isTimeout(error) ? onTimeout : 'NAVIGATION_FAILED');
  }
}

export class PlaywrightDriver implements PageDriver {
  private navigations: number[] = [];
  private navigationFailed = false;

  constructor(
    private readonly page: Page,
    private readonly timing: DriverTiming,
    private readonly limits: DriverLimits
  ) {
    page.on('response', (response) => {
      if (this.isMainNavigation(response)) this.navigations.push(response.status());
    });
    page.on('requestfailed', (request) => {
      if (request.isNavigationRequest() && request.frame() === page.mainFrame()) this.navigationFailed = true;
    });
  }

  async goto(url: string): Promise<{ status: number }> {
    const response = await guard(() => this.page.goto(url, { timeout: this.timeout(), waitUntil: 'load' }), 'STEP_TIMEOUT');
    if (!response) throw new RuntimeError('NAVIGATION_FAILED');
    return { status: response.status() };
  }

  async fill(target: Target, value: string): Promise<void> {
    const locator = await this.single(target, 'visible');
    await guard(() => locator.fill(value, { timeout: this.timeout() }), 'STEP_TIMEOUT');
  }

  async select(target: Target, value: string): Promise<void> {
    const locator = await this.single(target, 'visible');
    await guard(() => locator.selectOption({ value }, { timeout: this.timeout() }), 'STEP_TIMEOUT');
  }

  async click(target: Target): Promise<{ status: number | null }> {
    const locator = await this.single(target, 'visible');
    this.navigations = [];
    this.navigationFailed = false;
    await guard(() => locator.click({ timeout: this.timeout() }), 'STEP_TIMEOUT');
    await guard(() => this.page.waitForLoadState('load', { timeout: this.timeout() }), 'STEP_TIMEOUT');
    if (this.navigationFailed) throw new RuntimeError('NAVIGATION_FAILED');
    const final = this.navigations.at(-1);
    return { status: final ?? null };
  }

  async waitForUrl(pathAndQuery: string): Promise<void> {
    await guard(
      () => this.page.waitForURL((url) => url.pathname + url.search === pathAndQuery, { timeout: this.timeout() }),
      'STEP_TIMEOUT'
    );
  }

  async waitForVisible(target: Target): Promise<void> {
    const locator = this.locate(target);
    await guard(() => locator.first().waitFor({ state: 'visible', timeout: this.timeout() }), 'STEP_TIMEOUT');
    await this.requireOne(locator);
  }

  async readFields(target: Target): Promise<FieldRow[]> {
    const locator = await this.single(target, 'attached');
    const cap = this.limits.maxCellLength + 1;
    return guard(
      () =>
        locator.evaluate((element, max) => {
          const rows = (element as HTMLTableElement).rows;
          if (!rows) return [];
          const out: { label: string; text: string }[] = [];
          for (const row of Array.from(rows)) {
            if (row.cells.length < 2) continue;
            out.push({
              label: (row.cells[0].textContent ?? '').slice(0, max),
              text: (row.cells[1].textContent ?? '').slice(0, max)
            });
          }
          return out;
        }, cap),
      'STEP_TIMEOUT'
    );
  }

  async readTable(target: Target, options: { optional: boolean; maxRows: number }): Promise<TableData | null> {
    if (options.optional) {
      const present = await guard(() => this.locate(target).count(), 'STEP_TIMEOUT');
      if (present === 0) return null;
    }
    const locator = await this.single(target, 'attached');
    const limits = { maxCell: this.limits.maxCellLength + 1, maxRows: options.maxRows + 1 };
    return guard(
      () =>
        locator.evaluate((element, max) => {
          // Runs in the page. No named inner functions: the TypeScript loader would wrap
          // them in a helper that does not exist in the page.
          const headers: string[] = [];
          const rows: string[][] = [];
          for (const row of Array.from((element as HTMLTableElement).rows ?? [])) {
            const cells = Array.from(row.cells).map((cell) => (cell.textContent ?? '').slice(0, max.maxCell));
            if (cells.length === 0) continue;
            const header =
              row.parentElement?.tagName === 'THEAD' || Array.from(row.cells).every((cell) => cell.tagName === 'TH');
            if (header) {
              if (headers.length === 0) headers.push(...cells);
            } else if (rows.length < max.maxRows) {
              rows.push(cells);
            }
          }
          return { headers, rows };
        }, limits),
      'STEP_TIMEOUT'
    );
  }

  private timeout(): number {
    return Math.max(1, Math.min(this.timing.stepTimeoutMs, this.timing.remainingMs()));
  }

  private isMainNavigation(response: Response): boolean {
    const request = response.request();
    return request.isNavigationRequest() && request.frame() === this.page.mainFrame();
  }

  private locate(target: Target): Locator {
    switch (target.strategy) {
      case 'role':
        return this.page.getByRole(target.role, { name: target.name, exact: target.exact });
      case 'label':
        return this.page.getByLabel(target.value, { exact: target.exact });
      case 'text':
        return this.page.getByText(target.value, { exact: target.exact });
      case 'css':
        return this.page.locator(target.value);
    }
  }

  /** Waits for the target to appear, then requires exactly one match. */
  private async single(target: Target, state: 'visible' | 'attached'): Promise<Locator> {
    const locator = this.locate(target);
    await guard(() => locator.first().waitFor({ state, timeout: this.timeout() }), 'TARGET_NOT_FOUND');
    await this.requireOne(locator);
    return locator;
  }

  private async requireOne(locator: Locator): Promise<void> {
    const count = await guard(() => locator.count(), 'STEP_TIMEOUT');
    if (count !== 1) throw new RuntimeError('TARGET_NOT_FOUND');
  }
}
