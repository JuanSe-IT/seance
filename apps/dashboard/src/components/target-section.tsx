import type { TargetView } from '../model/tool-cards.js';

export function TargetSection({ target }: { target: TargetView }) {
  return (
    <section className="section" aria-labelledby="target-title">
      <h2 id="target-title" className="section__title">
        Resurrected app
      </h2>
      <dl className="card">
        <dt className="label">Name</dt>
        <dd>{target.name}</dd>
        <dt className="label">Base URL</dt>
        <dd className="mono">{target.baseUrl}</dd>
        <dt className="label">Tools</dt>
        <dd>{target.toolCount}</dd>
        <dt className="label">Scanned</dt>
        <dd>
          <time dateTime={target.scannedAt.iso}>{target.scannedAt.display}</time>
        </dd>
      </dl>
    </section>
  );
}
