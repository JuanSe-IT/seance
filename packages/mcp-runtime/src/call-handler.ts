/**
 * Request handling for `tools/call`, independent of the MCP SDK and of the browser:
 * validate, queue, execute (with one retry for read-only tools), validate the
 * output, and shape the result. Every failure leaves here as a Failed Call result
 * with a code from the closed list; nothing else escapes.
 */
import type { CallBudget, CallGate } from './call-gate.js';
import { messageFor, RuntimeError, type RuntimeErrorCode, type StepAction } from './errors.js';
import type { Executor } from './executor.js';
import type { InputValidator, ValidatedCall } from './input-validator.js';
import type { Logger } from './logger.js';
import type { OutputValidator } from './output-validator.js';

export interface FailedCallBody {
  tool: string;
  stepIndex?: number;
  action?: StepAction;
  code: RuntimeErrorCode;
  message: string;
}

export interface CallResult {
  [key: string]: unknown;
  content: { type: 'text'; text: string }[];
  structuredContent?: Record<string, unknown>;
  isError?: true;
}

export interface CallHandlerDeps {
  inputs: InputValidator;
  outputs: OutputValidator;
  gate: CallGate;
  executor: Executor;
  logger: Logger;
  callTimeoutMs: number;
  now?: () => number;
}

/** Step failures carry stepIndex and ction; every other failure has exactly 	ool, code, message. */
export function failedCallBody(tool: string, error: RuntimeError): FailedCallBody {
  const message = messageFor(tool, error);
  if (error.atStep) return { tool, stepIndex: error.stepIndex, action: error.action, code: error.code, message };
  return { tool, code: error.code, message };
}

function failure(tool: string, error: RuntimeError): CallResult {
  return { isError: true, content: [{ type: 'text', text: JSON.stringify(failedCallBody(tool, error)) }] };
}

export class CallHandler {
  constructor(private readonly deps: CallHandlerDeps) {}

  /** True when `name` is a manifest tool. Unknown names are a protocol error, not a call result. */
  knows(name: string): boolean {
    return this.deps.inputs.has(name);
  }

  async handle(name: string, args: unknown): Promise<CallResult> {
    const now = this.deps.now ?? Date.now;
    const startedAt = now();
    try {
      const call = this.deps.inputs.prepare(name, args);
      const output = await this.deps.gate.run(this.deps.callTimeoutMs, (budget) => this.attempt(call, budget));
      this.deps.outputs.check(name, output);
      this.deps.logger.call({ tool: name, durationMs: now() - startedAt, outcome: 'ok' });
      return { content: [{ type: 'text', text: JSON.stringify(output) }], structuredContent: output };
    } catch (caught) {
      // An exception that is not a RuntimeError is a defect; it is reported without its text.
      const error = caught instanceof RuntimeError ? caught : new RuntimeError('OUTPUT_INVALID');
      this.deps.logger.call({ tool: name, durationMs: now() - startedAt, outcome: 'error', code: error.code });
      return failure(name, error);
    }
  }

  /** Runs the call; a read-only tool whose step timed out is run once more, in a new context, within the same budget. */
  private async attempt(call: ValidatedCall, budget: CallBudget): Promise<Record<string, unknown>> {
    try {
      return await this.deps.executor.execute(call, budget);
    } catch (error) {
      const retry =
        error instanceof RuntimeError &&
        error.code === 'STEP_TIMEOUT' &&
        error.atStep &&
        !call.tool.mutating &&
        !budget.signal.aborted &&
        budget.remainingMs() > 0;
      if (!retry) throw error;
      return this.deps.executor.execute(call, budget);
    }
  }
}
