import { useRef, useState } from 'react';
import type { ClientSnippet } from '../model/client-snippets.js';
import { copyText } from '../model/copy-text.js';

const COPIED_MESSAGE = 'Copied';
const MANUAL_MESSAGE = 'Copy blocked. Text selected, press Ctrl+C (Cmd+C on Mac).';

function SnippetBlock({ snippet }: { snippet: ClientSnippet }) {
  const preRef = useRef<HTMLPreElement>(null);
  const [status, setStatus] = useState('');
  const titleId = `snippet-${snippet.id}-title`;

  const selectText = (): void => {
    const node = preRef.current;
    if (node === null || typeof window === 'undefined') return;
    const selection = window.getSelection();
    if (selection === null) return;
    const range = document.createRange();
    range.selectNodeContents(node);
    selection.removeAllRanges();
    selection.addRange(range);
  };

  const onCopy = async (): Promise<void> => {
    const clipboard = typeof navigator !== 'undefined' ? navigator.clipboard : undefined;
    const result = await copyText(snippet.text, clipboard, selectText);
    setStatus(result === 'copied' ? COPIED_MESSAGE : MANUAL_MESSAGE);
  };

  return (
    <div className="card">
      <h3 className="card__name" id={titleId}>
        {snippet.title}
      </h3>
      <p className="muted">{snippet.hint}</p>
      {snippet.example !== undefined && (
        <div>
          <p className="label">{snippet.example.label}</p>
          <p>
            <code className="mono">{snippet.example.command}</code>
          </p>
        </div>
      )}
      <pre className="snippet mono" tabIndex={0} ref={preRef} aria-labelledby={titleId}>
        {snippet.text}
      </pre>
      <button
        type="button"
        className="button"
        onClick={() => {
          void onCopy();
        }}
      >
        Copy
      </button>
      <span className="status" aria-live="polite">
        {status}
      </span>
    </div>
  );
}

export function ConnectSection({ snippets }: { snippets: ClientSnippet[] }) {
  return (
    <section className="section" aria-labelledby="connect-title">
      <h2 className="section__title" id="connect-title">
        Connect your agent
      </h2>
      <div className="grid">
        {snippets.map((snippet) => (
          <SnippetBlock key={snippet.id} snippet={snippet} />
        ))}
      </div>
    </section>
  );
}
