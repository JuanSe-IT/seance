/**
 * Typed errors raised by the record store.
 * Callers branch on `code`, never on the message text.
 */

export type StoreErrorCode = 'DUPLICATE_DOCUMENT_NUMBER' | 'RECORD_NOT_FOUND' | 'INVALID_CONFIGURATION';

export class StoreError extends Error {
  readonly code: StoreErrorCode;

  constructor(code: StoreErrorCode, message: string) {
    super(message);
    this.name = 'StoreError';
    this.code = code;
  }
}

export function isStoreError(error: unknown, code?: StoreErrorCode): error is StoreError {
  return error instanceof StoreError && (code === undefined || error.code === code);
}
