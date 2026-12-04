import { DISPLAY_LIMITS } from '../limits.js';
import { failure, success, type LoadResult } from './load-result.js';

export type ExorcismResult = 'pass' | 'fail' | 'skipped';

/** Defined here, not imported: the dashboard imports types only from @seance/core. */
export interface ReportEntry {
  tool: string;
  result: ExorcismResult;
  durationMs: number;
  errorCode?: string;
}

export interface ParsedReport {
  entries: ReportEntry[];
  /** Entries that failed the entry guard, by position, e.g. "entry 3: result is not pass, fail or skipped". */
  rejected: string[];
  /** True exactly when the top level is an object whose `sample` is the boolean `true`. */
  sample: boolean;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** First problem found in a candidate entry, as a fixed message that never echoes file content; undefined when valid. */
function firstProblem(value: unknown): string | undefined {
  if (!isPlainObject(value)) return 'not an object';
  const { tool, result, durationMs, errorCode } = value;
  if (typeof tool !== 'string' || tool === '') return 'tool is not a non-empty string';
  if (result !== 'pass' && result !== 'fail' && result !== 'skipped') {
    return 'result is not pass, fail or skipped';
  }
  if (typeof durationMs !== 'number' || !Number.isFinite(durationMs) || durationMs < 0) {
    return 'durationMs is not a finite number of at least 0';
  }
  if (errorCode !== undefined && typeof errorCode !== 'string') return 'errorCode is not a string';
  return undefined;
}

function pickEntry(value: Record<string, unknown>): ReportEntry {
  const entry: ReportEntry = {
    tool: value.tool as string,
    result: value.result as ExorcismResult,
    durationMs: value.durationMs as number,
  };
  if (typeof value.errorCode === 'string') entry.errorCode = value.errorCode;
  return entry;
}

/** Parses the exorcism report text. Never throws. Checks in order: MISSING, TOO_LARGE, INVALID_JSON, INVALID_SHAPE. */
export function parseReportText(text: string | undefined): LoadResult<ParsedReport> {
  if (text === undefined) return failure('report', 'MISSING');
  if (new TextEncoder().encode(text).length > DISPLAY_LIMITS.maxDataBytes) {
    return failure('report', 'TOO_LARGE');
  }
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return failure('report', 'INVALID_JSON');
  }

  let raw: unknown[];
  let sample = false;
  if (Array.isArray(value)) {
    raw = value;
  } else if (isPlainObject(value) && Array.isArray(value.entries)) {
    raw = value.entries;
    sample = value.sample === true;
  } else {
    return failure('report', 'INVALID_SHAPE');
  }

  const entries: ReportEntry[] = [];
  const rejected: string[] = [];
  const read = Math.min(raw.length, DISPLAY_LIMITS.maxReportEntries);
  for (let i = 0; i < read; i += 1) {
    const candidate = raw[i];
    const problem = firstProblem(candidate);
    if (problem === undefined) entries.push(pickEntry(candidate as Record<string, unknown>));
    else rejected.push(`entry ${i + 1}: ${problem}`);
  }
  if (raw.length > read) rejected.push(`${raw.length - read} entries beyond the limit were not read`);

  return success({ entries, rejected, sample });
}
