/**
 * The exorcism report, `exorcism-report.json`:
 *
 *   { "entries": [ { "durationMs": 377, "result": "pass", "tool": "search_records" }, ... ] }
 *
 * One entry per manifest tool, sorted by tool name, written in canonical JSON, so the
 * same results always produce the same bytes. `errorCode` is present only on a
 * failure. The report holds no inputs, no extracted values, no target name and no
 * timestamp: the manifest already carries the target, and a timestamp would break
 * determinism.
 */
import { canonicalJson } from '@seance/core';

export type ExorcismResult = 'pass' | 'fail' | 'skipped';

export interface ExorcismEntry {
  tool: string;
  result: ExorcismResult;
  durationMs: number;
  /** A runtime error code, `FIXTURE_MISSING`, or `CALL_FAILED` when the MCP call itself failed. */
  errorCode?: string;
}

export interface ExorcismReport {
  entries: ExorcismEntry[];
}

export function buildReport(entries: readonly ExorcismEntry[]): ExorcismReport {
  return {
    entries: entries
      .map(({ tool, result, durationMs, errorCode }) =>
        errorCode === undefined ? { tool, result, durationMs } : { tool, result, durationMs, errorCode }
      )
      .sort((a, b) => (a.tool < b.tool ? -1 : a.tool > b.tool ? 1 : 0))
  };
}

export function failedCount(report: ExorcismReport): number {
  return report.entries.filter((entry) => entry.result === 'fail').length;
}

export function serializeReport(report: ExorcismReport): string {
  return canonicalJson(report);
}
