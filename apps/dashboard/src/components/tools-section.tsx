import type { FieldRow, ToolCard } from '../model/tool-cards.js';
import { Badge } from './badge.js';

function FieldTable({ caption, rows }: { caption: string; rows: FieldRow[] }) {
  return (
    <div className="table-wrap">
      <table className="table">
        <caption>{caption}</caption>
        <thead>
          <tr>
            <th scope="col">Field</th>
            <th scope="col">Type</th>
            <th scope="col">Required</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={row.name}>
              <td data-label="Field" className="mono">
                {row.name}
              </td>
              <td data-label="Type" className="mono">
                {row.type}
              </td>
              <td data-label="Required">{row.required ? 'required' : 'optional'}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function ToolCardView({ card, index }: { card: ToolCard; index: number }) {
  const headingId = `tool-${index}-name`;
  return (
    <article className="card" aria-labelledby={headingId}>
      <h3 id={headingId} className="card__name mono">
        {card.name}
      </h3>
      {card.mutating ? <Badge label="mutating" style="outlined" tone="accent" /> : null}
      <p>{card.description}</p>
      <FieldTable caption="Inputs" rows={card.inputs} />
      {card.inputNote === undefined ? null : <p className="muted">{card.inputNote}</p>}
      <FieldTable caption="Outputs" rows={card.outputs} />
      <details>
        <summary>Raw JSON Schema</summary>
        <pre className="mono">{card.rawSchema}</pre>
      </details>
    </article>
  );
}

export function ToolsSection({ cards }: { cards: ToolCard[] }) {
  return (
    <section className="section" aria-labelledby="tools-title">
      <h2 id="tools-title" className="section__title">
        Discovered tools
      </h2>
      <div className="grid">
        {cards.map((card, index) => (
          <ToolCardView key={index} card={card} index={index} />
        ))}
      </div>
    </section>
  );
}
