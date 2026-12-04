import { readFileSync } from 'node:fs';
import { renderToStaticMarkup } from 'react-dom/server';
import type { SpiritManifest } from '@seance/core';
import { App } from './app.js';
import { buildClientSnippets } from './model/client-snippets.js';
import { resolveMcpUrl } from './model/mcp-url.js';
import { parseManifestText } from './model/parse-manifest.js';
import { parseReportText } from './model/parse-report.js';

const manifestText = readFileSync(new URL('../data/manifest.json', import.meta.url), 'utf8');
const fixtureText = readFileSync(new URL('./__fixtures__/sample-report.json', import.meta.url), 'utf8');

const manifest = parseManifestText(manifestText);
const report = parseReportText(fixtureText);

/** The same escaping React applies to text content in static markup. */
function escapeHtmlText(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#x27;');
}

function render(origin = 'https://example.test', reportText = fixtureText): string {
  return renderToStaticMarkup(
    <App manifest={manifest} report={parseReportText(reportText)} mcpUrlSetting="" origin={origin} />,
  );
}

function loadedManifest(): SpiritManifest {
  if (!manifest.ok) throw new Error('reference manifest did not load');
  return manifest.value;
}

describe('App static render', () => {
  it('loads the bundled manifest and the fixture report', () => {
    expect(manifest.ok).toBe(true);
    expect(report.ok).toBe(true);
  });

  it('shows the hero and the target summary', () => {
    const html = render();
    const value = loadedManifest();
    expect(html).toContain('Séance');
    expect(html).toContain('Legacy web apps with no API become verified MCP tools');
    expect(html).toContain('href="/records/search"');
    expect(html).toContain('href="/records/create"');
    expect(html).toContain(escapeHtmlText(value.target.name));
    expect(html).not.toContain(`href="${value.target.baseUrl}"`);
  });

  it('shows every tool name with one raw-schema <details> per tool', () => {
    const html = render();
    const tools = loadedManifest().tools;
    for (const tool of tools) {
      expect(html).toContain(escapeHtmlText(tool.name));
    }
    expect(html.match(/<details>/g)?.length).toBe(tools.length);
    expect(html.match(/<summary>Raw JSON Schema<\/summary>/g)?.length).toBe(tools.length);
  });

  it('shows the mutating badge only on mutating tools', () => {
    const html = render();
    const mutating = loadedManifest().tools.filter((tool) => tool.mutating).length;
    expect(html.match(/>mutating<\/span>/g)?.length ?? 0).toBe(mutating);
  });

  it('puts the full text of each snippet, with the MCP URL, in a focusable <pre>', () => {
    const html = render();
    const snippets = buildClientSnippets(resolveMcpUrl('', 'https://example.test'));
    expect(snippets.map((s) => s.id)).toEqual(['http', 'stdio']);
    for (const snippet of snippets) {
      expect(html).toContain(escapeHtmlText(snippet.text));
    }
    expect(html).toContain('https://example.test/mcp');
    expect(html.match(/<pre[^>]*tabindex="0"/g)?.length).toBe(2);
    expect(html).not.toContain('Example URL');
  });

  it('shows per-tool results, marks, error codes, warnings and the sample label', () => {
    const html = render();
    expect(html).toContain('<span aria-hidden="true">✓ </span>PASS');
    expect(html).toContain('<span aria-hidden="true">✗ </span>FAIL');
    expect(html).toContain('STEP_TIMEOUT');
    expect(html).toContain('BUSY');
    expect(html).toContain('data-status="fail"');
    expect(html).toContain('ghost_tool');
    expect(html).toContain('Sample report');
  });

  it('hides the sample label when the report has no sample flag', () => {
    const real = JSON.parse(fixtureText) as Record<string, unknown>;
    delete real.sample;
    expect(render('https://example.test', JSON.stringify(real))).not.toContain('Sample report');
  });

  it('falls back to the example URL and serve command when the origin is null', () => {
    const html = render('null');
    expect(html).toContain('http://localhost:8080/mcp');
    expect(html).toContain('Example URL');
    expect(html).toContain('seance serve --manifest &lt;file&gt; --http 8080');
  });

  it('renders manifest text as escaped text, never as HTML', () => {
    const value = loadedManifest();
    const hostile = '<img src=x onerror=alert(1)>';
    const [first, ...rest] = value.tools;
    if (first === undefined) throw new Error('reference manifest has no tools');
    const tampered: SpiritManifest = { ...value, tools: [{ ...first, description: hostile }, ...rest] };
    const html = renderToStaticMarkup(
      <App manifest={{ ok: true, value: tampered }} report={report} mcpUrlSetting="" origin="https://example.test" />,
    );
    expect(html).toContain('&lt;img src=x onerror=alert(1)&gt;');
    expect(html).not.toContain('<img');
  });

  it('shows a readable error panel instead of a blank page when the manifest is missing', () => {
    const html = renderToStaticMarkup(
      <App manifest={parseManifestText(undefined)} report={report} mcpUrlSetting="" origin="https://example.test" />,
    );
    expect(html).toContain('role="alert"');
    expect(html).toContain('data/manifest.json');
    expect(html).toContain('Legacy web apps with no API become verified MCP tools');
    expect(html).not.toContain('Raw JSON Schema');
  });

  it('keeps the other sections when only the report is invalid', () => {
    const html = render('https://example.test', '{ not json');
    expect(html).toContain('role="alert"');
    expect(html).toContain('data/exorcism-report.json');
    expect(html).toContain('Raw JSON Schema');
  });
});