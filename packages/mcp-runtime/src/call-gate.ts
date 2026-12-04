/**
 * Concurrency gate: at most `maxConcurrent` calls run at once, the rest wait in a
 * bounded FIFO queue, and a call that finds the queue full gets BUSY at once.
 *
 * The call budget starts when the call arrives, so queue time counts against it.
 * A call whose budget elapses in the queue leaves it with STEP_TIMEOUT and its
 * task never starts. A running call whose budget elapses answers STEP_TIMEOUT at
 * once and its signal aborts, but its slot stays taken until the task has really
 * finished (closing its browser context), so the cap on browsers always holds.
 */
import { RuntimeError } from './errors.js';

export interface GateOptions {
  maxConcurrent: number;
  maxQueue: number;
}

/** What a task receives: an abort signal for the budget and the time left in it. */
export interface CallBudget {
  signal: AbortSignal;
  remainingMs(): number;
}

interface Waiter {
  grant(): void;
}

export class CallGate {
  private active = 0;
  private readonly queue: Waiter[] = [];

  constructor(private readonly options: GateOptions) {}

  get running(): number {
    return this.active;
  }

  get waiting(): number {
    return this.queue.length;
  }

  async run<T>(budgetMs: number, task: (budget: CallBudget) => Promise<T>): Promise<T> {
    const arrivedAt = Date.now();
    const remainingMs = () => Math.max(0, budgetMs - (Date.now() - arrivedAt));
    await this.acquire(remainingMs());

    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const expired = new Promise<never>((_resolve, reject) => {
      timer = setTimeout(() => {
        controller.abort();
        reject(new RuntimeError('STEP_TIMEOUT'));
      }, remainingMs());
    });
    expired.catch(() => undefined);

    let running: Promise<T>;
    try {
      running = task({ signal: controller.signal, remainingMs });
    } catch (error) {
      clearTimeout(timer);
      this.release();
      throw error;
    }
    running.then(
      () => this.release(),
      () => this.release()
    );
    try {
      return await Promise.race([running, expired]);
    } finally {
      clearTimeout(timer);
    }
  }

  private acquire(budgetMs: number): Promise<void> {
    if (this.active < this.options.maxConcurrent && this.queue.length === 0) {
      this.active += 1;
      return Promise.resolve();
    }
    if (this.queue.length >= this.options.maxQueue) return Promise.reject(new RuntimeError('BUSY'));
    return new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => {
        const position = this.queue.indexOf(waiter);
        if (position >= 0) this.queue.splice(position, 1);
        reject(new RuntimeError('STEP_TIMEOUT'));
      }, budgetMs);
      const waiter: Waiter = {
        grant: () => {
          clearTimeout(timer);
          this.active += 1;
          resolve();
        }
      };
      this.queue.push(waiter);
    });
  }

  private release(): void {
    this.active -= 1;
    this.queue.shift()?.grant();
  }
}
