import type { SpiritManifest } from '@seance/core';
import { DISPLAY_LIMITS } from '../limits.js';
import type { ExorcismResult, ParsedReport, ReportEntry } from './parse-report.js';
import { clip } from './text.js';

export type RowStatus = ExorcismResult | 'not-run';
export type OverallStatus = 'pass' | 'fail' | 'partial';

export interface SummaryRow {
  tool: string;
  status: RowStatus;
  durationMs?: number;
  errorCode?: string;
}

export interface ReportSummary {
  /** One per manifest tool, manifest order. */
  rows: SummaryRow[];
  counts: Record<RowStatus, number>;
  overall: OverallStatus;
  /** Unknown tools, duplicates and rejected entries, each listed once. */
  warnings: string[];
  /** Copied from ParsedReport.sample; drives the "Sample report" label. */
  sample: boolean;
}

function rowFrom(entry: ReportEntry): SummaryRow {
  const row: SummaryRow = { tool: entry.tool, status: entry.result, durationMs: entry.durationMs };
  if (entry.errorCode !== undefined) {
    row.errorCode = clip(entry.errorCode, DISPLAY_LIMITS.maxErrorCodeLength);
  }
  return row;
}

/** Matches the report to the manifest. The first entry for a tool wins; unknown tools are excluded from rows and counts. */
export function summarizeReport(manifest: SpiritManifest, report: ParsedReport): ReportSummary {
  const known = new Set(manifest.tools.map((tool) => tool.name));
  const first = new Map<string, ReportEntry>();
  const warnings = [...report.rejected];

  for (const entry of report.entries) {
    if (!known.has(entry.tool)) {
      warnings.push(`Report entry for unknown tool ${clip(entry.tool, DISPLAY_LIMITS.maxTextLength)}`);
    } else if (first.has(entry.tool)) {
      warnings.push(`Duplicate entry for ${entry.tool} ignored`);
    } else {
      first.set(entry.tool, entry);
    }
  }

  const rows: SummaryRow[] = manifest.tools.map((tool) => {
    const entry = first.get(tool.name);
    return entry === undefined ? { tool: tool.name, status: 'not-run' as const } : rowFrom(entry);
  });

  const counts: Record<RowStatus, number> = { pass: 0, fail: 0, skipped: 0, 'not-run': 0 };
  for (const row of rows) counts[row.status] += 1;

  let overall: OverallStatus;
  if (counts.fail > 0) overall = 'fail';
  else if (counts.pass === rows.length) overall = 'pass';
  else overall = 'partial';

  return { rows, counts, overall, warnings, sample: report.sample };
}
