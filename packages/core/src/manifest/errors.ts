/**
 * Typed errors and issue codes for the manifest module.
 * Callers branch on `code`, never on the message text.
 */

export type ManifestErrorCode =
  | 'MANIFEST_TOO_LARGE'
  | 'MANIFEST_INVALID_JSON'
  | 'MANIFEST_UNSUPPORTED_VERSION'
  | 'MANIFEST_INVALID';

export type ManifestIssueCode =
  | 'SCHEMA'
  | 'UNSUPPORTED_VERSION'
  | 'DUPLICATE_TOOL_NAME'
  | 'UNKNOWN_PARAM'
  | 'UNKNOWN_PLACEHOLDER'
  | 'UNKNOWN_OUTPUT'
  | 'OUTPUT_NOT_PRODUCED'
  | 'OUTPUT_PRODUCED_TWICE'
  | 'TYPE_MISMATCH'
  | 'REQUIRED_NOT_DECLARED'
  | 'MUTATING_WITHOUT_STEPS'
  | 'STEP_ORDER';

export interface ManifestIssue {
  /** JSON-pointer-style location, for example `/tools/0/steps/2/param`. */
  path: string;
  code: ManifestIssueCode;
  message: string;
}

export class ManifestError extends Error {
  readonly code: ManifestErrorCode;
  readonly issues: readonly ManifestIssue[];

  constructor(code: ManifestErrorCode, message: string, issues: readonly ManifestIssue[] = []) {
    super(message);
    this.name = 'ManifestError';
    this.code = code;
    this.issues = issues;
  }
}

export type PathSubstitutionErrorCode =
  | 'MISSING_VALUE'
  | 'EMPTY_VALUE'
  | 'DOT_SEGMENT'
  | 'INVALID_TEMPLATE';

/** Raised when a value cannot be placed safely into a path template. */
export class PathSubstitutionError extends Error {
  readonly code: PathSubstitutionErrorCode;

  constructor(code: PathSubstitutionErrorCode, message: string) {
    super(message);
    this.name = 'PathSubstitutionError';
    this.code = code;
  }
}
