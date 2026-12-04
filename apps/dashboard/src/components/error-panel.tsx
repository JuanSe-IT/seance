import type { DataError, DataErrorCode, DataSource } from '../model/load-result.js';

const FILE_NAMES: Record<DataSource, string> = {
  manifest: 'data/manifest.json',
  report: 'data/exorcism-report.json',
};

const SUBJECT: Record<DataSource, string> = { manifest: 'Manifest', report: 'Report' };

/** Fixed explanation per code; never contains text from the data file. */
const EXPLANATIONS: Record<DataErrorCode, string> = {
  MISSING: 'The file was not present when the page was built.',
  TOO_LARGE: 'The file is larger than the size this page will read.',
  INVALID_JSON: 'The file is not valid JSON.',
  INVALID_SHAPE: 'The file is valid JSON but does not have the structure this page expects.',
};

function titleFor(error: DataError): string {
  if (error.code === 'MISSING') return `${SUBJECT[error.source]} not found`;
  return `${SUBJECT[error.source]} could not be read`;
}

export interface ErrorPanelProps {
  error: DataError;
  /** Id for the heading, so a section can reference it with aria-labelledby. */
  headingId?: string;
}

export function ErrorPanel({ error, headingId }: ErrorPanelProps) {
  const file = FILE_NAMES[error.source];
  return (
    <div className="error-panel" role="alert">
      <h3 id={headingId}>{titleFor(error)}</h3>
      <p>
        File: <code className="mono">{file}</code>
      </p>
      <p>
        Error code: <code className="mono">{error.code}</code>
      </p>
      <p>{EXPLANATIONS[error.code]}</p>
      {error.source === 'report' ? (
        <p>
          Generate a report with <code className="mono">seance exorcise</code> and place it at{' '}
          <code className="mono">{file}</code>.
        </p>
      ) : (
        <p>
          Check <code className="mono">{file}</code> and rebuild the page.
        </p>
      )}
    </div>
  );
}
