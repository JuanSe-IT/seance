/**
 * Executor: runs one validated call and returns its raw output. Hidden behind an
 * interface so request handling can be tested with a fake, and so another
 * executor could replace the Playwright one.
 */
import type { CallBudget } from './call-gate.js';
import { RuntimeError } from './errors.js';
import type { ValidatedCall } from './input-validator.js';
import type { BrowserHost } from './browser-host.js';
import { PlaywrightDriver } from './playwright-driver.js';
import { runSteps } from './step-runner.js';

export interface Executor {
  execute(call: ValidatedCall, budget: CallBudget): Promise<Record<string, unknown>>;
}

export interface PlaywrightExecutorOptions {
  host: BrowserHost;
  baseUrl: string;
  stepTimeoutMs: number;
  maxRows: number;
  maxExtractedStringLength: number;
}

export class PlaywrightExecutor implements Executor {
  constructor(private readonly options: PlaywrightExecutorOptions) {}

  async execute(call: ValidatedCall, budget: CallBudget): Promise<Record<string, unknown>> {
    let session;
    try {
      session = await this.options.host.openSession();
    } catch {
      throw new RuntimeError('NAVIGATION_FAILED');
    }
    const { context, page } = session;
    // Closing the context on abort stops any pending browser operation at once.
    const closeContext = () => void context.close().catch(() => undefined);
    budget.signal.addEventListener('abort', closeContext, { once: true });
    try {
      const driver = new PlaywrightDriver(
        page,
        { stepTimeoutMs: this.options.stepTimeoutMs, remainingMs: budget.remainingMs },
        { maxCellLength: this.options.maxExtractedStringLength }
      );
      return await runSteps(call, {
        driver,
        baseUrl: this.options.baseUrl,
        maxRows: this.options.maxRows,
        signal: budget.signal
      });
    } finally {
      budget.signal.removeEventListener('abort', closeContext);
      await context.close().catch(() => undefined);
    }
  }
}
