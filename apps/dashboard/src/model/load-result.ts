export type DataSource = 'manifest' | 'report';
export type DataErrorCode = 'MISSING' | 'TOO_LARGE' | 'INVALID_JSON' | 'INVALID_SHAPE';

export interface DataError {
  source: DataSource;
  code: DataErrorCode;
  /** Fixed template per code; never contains file content. */
  message: string;
}

export type LoadResult<T> = { ok: true; value: T } | { ok: false; error: DataError };

const FILE_NAMES: Record<DataSource, string> = {
  manifest: 'data/manifest.json',
  report: 'data/exorcism-report.json',
};

const REASONS: Record<DataErrorCode, string> = {
  MISSING: 'was not found at build time',
  TOO_LARGE: 'is larger than the 1 MiB display limit',
  INVALID_JSON: 'is not valid JSON',
  INVALID_SHAPE: 'does not have the expected structure',
};

/** Builds a DataError whose message comes only from fixed templates. */
export function dataError(source: DataSource, code: DataErrorCode): DataError {
  return { source, code, message: `${FILE_NAMES[source]} ${REASONS[code]}.` };
}

export function failure(source: DataSource, code: DataErrorCode): { ok: false; error: DataError } {
  return { ok: false, error: dataError(source, code) };
}

export function success<T>(value: T): { ok: true; value: T } {
  return { ok: true, value };
}
