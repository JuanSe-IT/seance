/**
 * Typed errors and warning codes of the scanner.
 * Callers branch on `code`, never on the message text.
 */

export type ScanErrorCode =
  | 'OPTIONS_INVALID'
  | 'TARGET_INVALID'
  | 'TARGET_NOT_ALLOWED'
  | 'TARGET_UNREACHABLE'
  | 'BROWSER_FAILED'
  | 'SCAN_ABORTED'
  | 'NO_TOOLS_FOUND';

export type ScanWarningCode =
  | 'REQUEST_BLOCKED'
  | 'TRANSFER_LIMIT'
  | 'PAGE_LIMIT'
  | 'DEPTH_LIMIT'
  | 'PAGE_SKIPPED'
  | 'TIME_LIMIT'
  | 'SUBMISSION_LIMIT'
  | 'FORMS_NOT_SUBMITTED'
  | 'DESTRUCTIVE_FORM_SKIPPED'
  | 'DUPLICATE_FORM'
  | 'UNSUPPORTED_FIELD'
  | 'UNFILLABLE_FIELD'
  | 'PATTERN_DROPPED'
  | 'SUBMISSION_FAILED'
  | 'NO_RESULT'
  | 'UNADDRESSABLE_ELEMENT'
  | 'UNADDRESSABLE_FORM'
  | 'PROBE_VALUE_LEAK'
  | 'TOOL_INVALID';

export interface ScanWarning {
  code: ScanWarningCode;
  message: string;
  /** Redacted path of the page concerned, when there is one. */
  path?: string;
}

export class ScanError extends Error {
  readonly code: ScanErrorCode;
  readonly warnings: readonly ScanWarning[];

  constructor(code: ScanErrorCode, message: string, warnings: readonly ScanWarning[] = []) {
    super(message);
    this.name = 'ScanError';
    this.code = code;
    this.warnings = warnings;
  }
}
