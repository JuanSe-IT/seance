import type { SpiritManifest } from '@seance/core';
import { ConnectSection } from './components/connect-section.js';
import { ErrorPanel } from './components/error-panel.js';
import { ExorcismSection } from './components/exorcism-section.js';
import { Hero } from './components/hero.js';
import { TargetSection } from './components/target-section.js';
import { ToolsSection } from './components/tools-section.js';
import { buildClientSnippets } from './model/client-snippets.js';
import type { LoadResult } from './model/load-result.js';
import { resolveMcpUrl } from './model/mcp-url.js';
import type { ParsedReport } from './model/parse-report.js';
import { summarizeReport } from './model/report-summary.js';
import { buildTargetView, buildToolCards } from './model/tool-cards.js';

export interface AppProps {
  /** Result of parseManifestText on the bundled manifest, computed in main.tsx. */
  manifest: LoadResult<SpiritManifest>;
  /** Result of parseReportText on the bundled report, computed in main.tsx. */
  report: LoadResult<ParsedReport>;
  /** Value of VITE_MCP_URL at build time, possibly empty. */
  mcpUrlSetting: string | undefined;
  /** window.location.origin in the browser ("null" for file://); a fixed value in tests. */
  origin: string;
}

/** The whole page as a pure function of its props: no effects, fetches or timers. */
export function App({ manifest, report, mcpUrlSetting, origin }: AppProps) {
  const snippets = buildClientSnippets(resolveMcpUrl(mcpUrlSetting, origin));

  return (
    <>
      <Hero />
      <main>
        {manifest.ok ? (
          <>
            <TargetSection target={buildTargetView(manifest.value)} />
            <ToolsSection cards={buildToolCards(manifest.value)} />
            {report.ok ? (
              <ExorcismSection summary={summarizeReport(manifest.value, report.value)} />
            ) : (
              <ExorcismSection error={report.error} />
            )}
          </>
        ) : (
          <section className="section" aria-labelledby="manifest-error-title">
            <h2 id="manifest-error-title" className="section__title">
              Resurrected app
            </h2>
            <ErrorPanel error={manifest.error} />
          </section>
        )}
        <ConnectSection snippets={snippets} />
      </main>
      <footer className="footer">
        <p className="muted">Séance is open source software released under the MIT License.</p>
      </footer>
    </>
  );
}
