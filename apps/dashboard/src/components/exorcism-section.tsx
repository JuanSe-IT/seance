import type { DataError } from '../model/load-result.js';
import type { OverallStatus, ReportSummary, RowStatus } from '../model/report-summary.js';
import { formatDuration } from '../model/text.js';
import { Badge, type BadgeStyle, type BadgeTone } from './badge.js';
import { ErrorPanel } from './error-panel.js';

const ROW_LABEL: Record<RowStatus, string> = {
  pass: 'PASS',
  fail: 'FAIL',
  skipped: 'SKIPPED',
  'not-run': 'NOT RUN',
};
const ROW_STYLE: Record<RowStatus, BadgeStyle> = {
  pass: 'filled',
  fail: 'outlined',
  skipped: 'dashed',
  'not-run': 'dashed',
};
const ROW_TONE: Record<RowStatus, BadgeTone> = { pass: 'ok', fail: 'bad', skipped: 'neutral', 'not-run': 'neutral' };
const OVERALL_TONE: Record<OverallStatus, BadgeTone> = { pass: 'ok', fail: 'bad', partial: 'neutral' };
const OVERALL_LABEL: Record<OverallStatus, string> = { pass: 'PASS', fail: 'FAIL', partial: 'PARTIAL' };
const OVERALL_STYLE: Record<OverallStatus, BadgeStyle> = { pass: 'filled', fail: 'outlined', partial: 'dashed' };
const COUNT_ORDER: RowStatus[] = ['pass', 'fail', 'skipped', 'not-run'];

export interface ExorcismSectionProps {
  /** Present when the report loaded. */
  summary?: ReportSummary;
  /** Present when the report failed to load; shown in place of results. */
  error?: DataError;
}

export function ExorcismSection({ summary, error }: ExorcismSectionProps) {
  return (
    <section className="section" aria-labelledby="exorcism-title">
      <h2 id="exorcism-title" className="section__title">
        Exorcism results
      </h2>
      {error !== undefined ? <ErrorPanel error={error} /> : null}
      {error === undefined && summary !== undefined ? <Results summary={summary} /> : null}
    </section>
  );
}

function Results({ summary }: { summary: ReportSummary }) {
  return (
    <>
      {summary.sample ? <p className="label">Sample report</p> : null}
      <p>
        Overall: <Badge label={OVERALL_LABEL[summary.overall]} style={OVERALL_STYLE[summary.overall]} tone={OVERALL_TONE[summary.overall]} />
      </p>
      <ul className="muted">
        {COUNT_ORDER.map((status) => (
          <li key={status}>
            {ROW_LABEL[status]}: {summary.counts[status]}
          </li>
        ))}
      </ul>
      <div className="table-wrap">
        <table className="table">
          <caption>Result per tool</caption>
          <thead>
            <tr>
              <th scope="col">Tool</th>
              <th scope="col">Result</th>
              <th scope="col">Duration</th>
              <th scope="col">Error code</th>
            </tr>
          </thead>
          <tbody>
            {summary.rows.map((row, index) => (
              <tr key={index} data-status={row.status}>
                <td data-label="Tool" className="mono">
                  {row.tool}
                </td>
                <td data-label="Result">
                  <Badge label={ROW_LABEL[row.status]} style={ROW_STYLE[row.status]} tone={ROW_TONE[row.status]} />
                </td>
                <td data-label="Duration">{row.durationMs === undefined ? '' : formatDuration(row.durationMs)}</td>
                <td data-label="Error code" className="mono">
                  {row.errorCode ?? ''}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {summary.warnings.length > 0 ? (
        <ul className="warnings">
          {summary.warnings.map((warning, index) => (
            <li key={index}>{warning}</li>
          ))}
        </ul>
      ) : null}
    </>
  );
}
