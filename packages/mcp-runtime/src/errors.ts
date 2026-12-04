/**
 * Typed errors with stable codes. Callers branch on `code`, never on the message.
 *
 * Messages are fixed templates. The only variable parts are the tool name, the
 * step index and action, and for `INPUT_INVALID` the declared property names and
 * rule keywords that failed. Page text and argument values never appear.
 */
import type { Step } from '@seance/core';
import type { SchemaIssue } from './schema-validator.js';

export const RUNTIME_ERROR_CODES = [
  'INPUT_INVALID',
  'STEP_TIMEOUT',
  'TARGET_NOT_FOUND',
  'NAVIGATION_FAILED',
  'HTTP_ERROR',
  'EXTRACT_MISMATCH',
  'OUTPUT_INVALID',
  'BUSY'
] as const;

export type RuntimeErrorCode = (typeof RUNTIME_ERROR_CODES)[number];

export type StartupErrorCode =
  | 'MANIFEST_UNREADABLE'
  | 'TARGET_NOT_ALLOWED'
  | 'USAGE'
  | 'FIXTURE_UNREADABLE'
  | 'FIXTURE_INVALID_JSON'
  | 'BROWSER_UNAVAILABLE';

export type StepAction = Step['action'];

const MESSAGES: Record<RuntimeErrorCode, string> = {
  INPUT_INVALID: 'The arguments do not match the tool input schema.',
  STEP_TIMEOUT: 'The step or the call exceeded its time limit.',
  TARGET_NOT_FOUND: 'The target element was not found, or more than one element matched.',
  NAVIGATION_FAILED: 'The navigation or the browser operation failed.',
  HTTP_ERROR: 'The legacy application answered with an error status.',
  EXTRACT_MISMATCH: 'The page content does not match the declared extraction.',
  OUTPUT_INVALID: 'The result does not match the output schema or exceeds a size cap.',
  BUSY: 'The runtime is at capacity. Try again later.'
};

export interface ErrorLocation {
  stepIndex?: number;
  action?: StepAction;
  /** Failed rules, for `INPUT_INVALID` only. */
  issues?: readonly SchemaIssue[];
}

/** A failure of one tool call. Becomes a Failed Call result. */
export class RuntimeError extends Error {
  readonly code: RuntimeErrorCode;
  readonly stepIndex?: number;
  readonly action?: StepAction;
  readonly issues: readonly SchemaIssue[];

  constructor(code: RuntimeErrorCode, location: ErrorLocation = {}) {
    super(MESSAGES[code]);
    this.name = 'RuntimeError';
    this.code = code;
    this.stepIndex = location.stepIndex;
    this.action = location.action;
    this.issues = location.issues ?? [];
  }

  get atStep(): boolean {
    return this.stepIndex !== undefined;
  }

  /** The same failure, located at a step. */
  located(stepIndex: number, action: StepAction): RuntimeError {
    return new RuntimeError(this.code, { stepIndex, action, issues: this.issues });
  }
}

/** Builds the agent-facing message from fixed text and names only. */
export function messageFor(tool: string, error: RuntimeError): string {
  const base = MESSAGES[error.code];
  const where = error.atStep ? `Step ${error.stepIndex} (${error.action}) of ${tool}: ` : `${tool}: `;
  const rules = error.issues.map((issue) => `${issue.property} (${issue.rule})`).join(', ');
  return rules ? `${where}${base} Failed: ${rules}.` : `${where}${base}`;
}

/** A failure before the runtime serves any request. The process exits non-zero. */
export class StartupError extends Error {
  readonly code: StartupErrorCode;

  constructor(code: StartupErrorCode, message: string) {
    super(message);
    this.name = 'StartupError';
    this.code = code;
  }
}
