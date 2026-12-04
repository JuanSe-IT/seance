# Design Document: Dashboard ("the altar")

## Overview

`@seance/dashboard` is a single static page that presents one resurrected legacy app. In about 20 seconds a visitor learns which app was scanned, which MCP tools it now offers, whether those tools passed their exorcism tests, and how to connect an AI agent to them.

The page has no backend, no live scan, no login and no editing. Two JSON files are bundled at build time from committed copies in `apps/dashboard/data/`: a Spirit Manifest in canonical form (as written by `@seance/core`; the committed copy equals the reference `packages/core/examples/legacy-manifest.json`) and `exorcism-report.json` (in the format written by `seance exorcise` in `@seance/mcp-runtime`). The committed report is a sample and says so with a top-level `"sample": true` flag, which the page shows as a visible "Sample report" label; a real report written by `seance exorcise` has no such flag and can replace the sample file with no code or test change. The output is a folder of static files, `apps/dashboard/dist`, built with a relative base (`./`) so any process can serve it at `/` or under a prefix.

The page looks like a dark room lit by one candle: a near-black plum background warmed by a gold glow rising from the bottom, cards edged in thin gold lines, a serif wordmark and a single gold accent (see Visual design). Its two fonts are bundled with the page and their open-font licenses ship in `dist/`; the page makes no request to any other origin.

The design keeps every decision about *what to show* in pure view-model functions that take plain data and return plain data. React components only lay those view models out as text. Data loading and parsing happen once at the entry point (`main.tsx`); the page component receives already-parsed results as props and never loads data itself. This split makes the interesting logic (report matching, counts, snippets, error states) testable with many fast-check runs and no browser, makes the whole page renderable with `renderToStaticMarkup` in Node, and keeps data-derived text out of any HTML-producing path.

## Architecture

```mermaid
flowchart LR
  subgraph Build time
    M[data/manifest.json] -->|import.meta.glob ?raw| DS[data-source.ts]
    R[data/exorcism-report.json] -->|import.meta.glob ?raw| DS
    ENV[VITE_MCP_URL] --> CFG[import.meta.env]
  end
  subgraph Entry point
    MAIN[main.tsx]
  end
  DS -->|text or undefined| MAIN
  CFG --> MAIN
  subgraph Pure view models
    PM[parse-manifest.ts]
    PR[parse-report.ts]
    PM --> TC[tool-cards.ts]
    PM --> RS[report-summary.ts]
    PR --> RS
    MU[mcp-url.ts] --> SN[client-snippets.ts]
  end
  MAIN -->|calls| PM
  MAIN -->|calls| PR
  MAIN -->|LoadResult props, mcpUrlSetting, origin| APP
  subgraph React
    APP[app.tsx] --> HERO[hero.tsx]
    APP --> TARGET[target-section.tsx]
    APP --> TOOLS[tools-section.tsx]
    APP --> EXO[exorcism-section.tsx]
    APP --> CONNECT[connect-section.tsx]
  end
  APP -->|calls| TC
  APP -->|calls| RS
  APP -->|calls| MU
  TC --> TOOLS
  RS --> EXO
  SN --> CONNECT
  APP --> TARGET
  APP --> DIST[dist/ static files]
```

Only `data-source.ts` and `main.tsx` touch Vite-specific APIs (`import.meta.glob`, `import.meta.env`, the DOM root). `main.tsx` is also the only place that reads and parses the data files. `App` and everything it calls are ordinary TypeScript that runs unchanged under Vitest in Node, so a test can render the full page by passing parsed results as props.

Three build-only Vite plugins live in `build/` and are registered in `vite.config.ts`. All declare `apply: 'build'`, so none runs under the dev server:

```mermaid
flowchart LR
  IDX[index.html] --> VB[vite build]
  SRC[src/**] --> VB
  FONTS[font packages: .woff2 + LICENSE] --> VB
  VB -->|transformIndexHtml| CSP[cspMetaPlugin: head-prepend CSP meta]
  VB -->|generateBundle| LIC[fontLicensesPlugin: emit fonts-licenses/*.txt]
  CSP --> OUT[dist/ written]
  LIC --> OUT
  OUT -->|writeBundle| CHK[distCheckPlugin: CSP meta present, license files present, no external loads]
  CHK -->|finding| FAIL[build fails, findings listed]
  CHK -->|clean| DONE[dist/ ready to serve]
```

### Sequence: page load

```mermaid
sequenceDiagram
  participant Main as main.tsx
  participant DS as data-source.ts
  participant App as App
  participant VM as view-model functions
  participant DOM as React DOM

  Main->>DS: loadDataTexts()
  DS-->>Main: { manifestText?, reportText? }
  Main->>VM: parseManifestText(manifestText)
  VM-->>Main: LoadResult<SpiritManifest>
  Main->>VM: parseReportText(reportText)
  VM-->>Main: LoadResult<ParsedReport>
  Main->>App: render(<App manifest report mcpUrlSetting origin />)
  App->>VM: buildClientSnippets(resolveMcpUrl(setting, origin))
  alt manifest ok
    App->>VM: buildToolCards(manifest), summarizeReport(manifest, report)
    VM-->>App: view models
    App->>DOM: hero, target, tools, exorcism (or report error panel), connect
  else manifest missing or invalid
    App->>DOM: hero, manifest error panel, connect
  end
```

`App` performs no effects, fetches or timers to obtain data; its output is a pure function of its props, which is what makes the static render test meaningful (Decisions D-11).

### Sequence: copy a snippet

```mermaid
sequenceDiagram
  participant U as Visitor
  participant B as CopyButton
  participant C as copy-text.ts
  participant CB as navigator.clipboard

  U->>B: click "Copy"
  B->>C: copyText(text, clipboard, selectFallback)
  C->>CB: writeText(text)
  alt resolved
    CB-->>C: ok
    C-->>B: "copied"
    B-->>U: live region: "Copied"
  else rejected or clipboard absent
    C->>C: selectFallback() selects the snippet text
    C-->>B: "manual"
    B-->>U: live region: "Copy blocked. Text selected, press Ctrl+C (Cmd+C on Mac)."
  end
```

## Module Layout

```
apps/dashboard/
├── index.html                     # root element, no external resources, no CSP meta (added at build)
├── vite.config.ts                 # base './', React plugin, build-only plugins, outDir dist
├── package.json                   # @seance/dashboard (scripts: dev, build, test)
├── build/                         # build-time code only, never bundled into the page
│   ├── csp.ts                     # CSP_POLICY, cspMetaPlugin() (apply: 'build')
│   ├── external-refs.ts           # findExternalReferences(), pure, loading contexts only
│   ├── font-licenses.ts           # FONT_LICENSES, fontLicensesPlugin() (apply: 'build', generateBundle)
│   └── dist-check.ts              # distCheckPlugin() (apply: 'build', writeBundle)
├── tsconfig.json                  # strict, ESM, DOM lib, verbatimModuleSyntax
├── data/                          # committed copies, bundled at build time
│   ├── manifest.json              # equals packages/core/examples/legacy-manifest.json
│   └── exorcism-report.json       # sample: { "entries": [...], "sample": true }, sorted by tool, errorCode only on fail; replaceable by a real report
└── src/
    ├── main.tsx                   # loads and parses data, mounts <App/> with results and settings
    ├── data-source.ts             # import.meta.glob(?raw), the only data import
    ├── app.tsx                    # section composition, error states; pure function of props
    ├── limits.ts                  # display caps (mirrors core values, see Decisions)
    ├── model/
    │   ├── load-result.ts         # LoadResult, DataError
    │   ├── text.ts                # clip(), formatDuration(), formatInstant()
    │   ├── parse-manifest.ts      # parseManifestText(), shape guard
    │   ├── parse-report.ts        # parseReportText(), entry guard
    │   ├── tool-cards.ts          # buildToolCards()
    │   ├── report-summary.ts      # summarizeReport()
    │   ├── mcp-url.ts             # resolveMcpUrl()
    │   ├── client-snippets.ts     # buildClientSnippets()
    │   └── copy-text.ts           # copyText() with selection fallback
    ├── components/
    │   ├── hero.tsx
    │   ├── target-section.tsx
    │   ├── tools-section.tsx      # ToolCard, field tables, <details> raw schema
    │   ├── exorcism-section.tsx   # results table, overall badge, warnings
    │   ├── connect-section.tsx    # snippets, CopyButton
    │   ├── error-panel.tsx
    │   ├── error-boundary.tsx     # top-level boundary, renders a plain error panel
    │   └── badge.tsx
    └── styles/
        ├── fonts.ts               # imports the two bundled font stylesheets (Latin subsets)
        └── theme.css              # tokens, type, components, background, focus, reduced motion
```

Modules under `build/` import only types from `vite` and Node built-ins (`node:fs/promises`, `node:path`, `node:module`), so Vitest imports them directly and their logic is tested like any other module. Tests sit next to the code: `*.test.ts(x)` for examples, `*.pbt.test.ts(x)` for properties. Shared fast-check arbitraries live in `src/model/test-arbitraries.ts`, imported only by tests. Every file stays under about 300 lines.

## Components and Interfaces

### data-source.ts

**Purpose:** read the two bundled files as raw text, or report that a file is absent.

```typescript
/** Raw file contents; `undefined` means the file was not present at build time. */
export interface DataTexts {
  manifestText: string | undefined;
  reportText: string | undefined;
}

export function loadDataTexts(): DataTexts;
```

Implementation: `import.meta.glob('/data/*.json', { eager: true, query: '?raw', import: 'default' })`, then picks the keys `/data/manifest.json` and `/data/exorcism-report.json`. A glob that matches nothing yields an empty record, so a missing file is a runtime `MISSING` error and never a build failure. The `?raw` query keeps the content as a string, so invalid JSON is a runtime `INVALID_JSON` error and never a build failure either. See Decisions D-2.

### App

**Purpose:** compose the five sections from view models; choose error panels.

```typescript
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
export function App(props: AppProps): JSX.Element;
```

**Responsibilities:**
- Render from props only: no `useEffect`, `fetch`, dynamic import or timer is used to obtain data, so `renderToStaticMarkup(<App/>)` produces the complete page.
- Always render the hero and the connect section; they need no data file.
- Render the target, tools and exorcism sections only when the manifest loads.
- When the manifest loads but the report does not, render the exorcism section as an error panel; the other sections stay intact.
- Never render data-derived text through `dangerouslySetInnerHTML` or any HTML string API.

### Sections

| Component | Input | Shows |
|---|---|---|
| `Hero` | none | "Séance", "Legacy web apps with no API become verified MCP tools", links "Try the legacy app" to `/records/search` and `/records/create` |
| `TargetSection` | `TargetView` | target name, base URL (as text), tool count, scan time |
| `ToolsSection` | `ToolCard[]` | one `<article>` per tool: monospace name, description, "mutating" badge when true, inputs table, outputs table, a native `<details>`/`<summary>` ("Raw JSON Schema") wrapping a `<pre>` with the schema |
| `ExorcismSection` | `ReportSummary` | "Sample report" label when `summary.sample` is true, overall badge, one row per manifest tool (result, duration, error code) carrying `data-status="pass|fail|skipped|not-run"`, warnings list |
| `Badge` | label, style, tone | the status word; `tone` (`ok`, `bad`, `neutral`, `accent`) selects the colour mapping in Visual design; `ok` and `bad` badges prefix the word with `✓` or `✗` inside an `aria-hidden="true"` span |
| `ConnectSection` | `ClientSnippet[]` | one `<pre tabIndex={0}>` per snippet holding the full snippet text, with a `CopyButton` and an `aria-live="polite"` status; for an example fallback, the "Example URL" label and the local command `seance serve --manifest <file> --http 8080` next to the HTTP snippet |
| `ErrorPanel` | `DataError` | `role="alert"` heading naming the file, a fixed explanation per error code, the file path to check |

The hero links are absolute paths on the same origin (`/records/search`, `/records/create`) because the legacy app is served at the origin root, while the dashboard may live under a prefix.

**Static-markup rule:** everything a visitor can reveal or copy is present in the initial markup. The raw schema sits inside a closed native `<details>` (no JavaScript toggle, no lazy rendering), and the copy-fallback text of each snippet is the content of its `<pre>` (a read-only `<textarea>` is an acceptable alternative). `<details>` is used only for raw schemas, so the page has exactly one per tool.

### ErrorBoundary

**Purpose:** keep an unexpected render exception from leaving a blank page. `main.tsx` wraps `<App/>` in a class component that implements `getDerivedStateFromError` and, after an error, renders a plain `ErrorPanel`-style message with fixed text. It does not log the error's message or any data. It is a browser-only safety net: `renderToStaticMarkup` does not run error boundaries, so the render tests exercise `App` directly.

### Build plugins (`build/`)

**Purpose:** add the Content-Security-Policy to the built page and fail the build when the output would load anything from another origin. Neither plugin runs under `vite` (dev).

```typescript
import type { Plugin } from 'vite';

/** The single policy string; also used by tests and the dist check. */
export const CSP_POLICY: string;

/** apply: 'build'. transformIndexHtml returns one head-prepend <meta http-equiv="Content-Security-Policy">. */
export function cspMetaPlugin(): Plugin;

export type LoadContext =
  | 'html-src' | 'html-href'          // src= / href= attribute values in HTML
  | 'css-url' | 'css-import'          // url(...) and @import in CSS
  | 'js-import' | 'js-dynamic-import' | 'js-fetch';  // string-literal specifiers in JS

export type OutputKind = 'html' | 'css' | 'js';

export interface ExternalReference {
  file: string;       // path relative to dist/
  context: LoadContext;
  value: string;      // the offending URL, clipped to maxTextLength
}

/** Pure: scans only loading contexts of one file's text. */
export function findExternalReferences(file: string, kind: OutputKind, text: string): ExternalReference[];

export interface FontLicense {
  packageName: '@fontsource/cardo' | '@fontsource-variable/inter';
  /** Output path relative to dist/. */
  fileName: 'fonts-licenses/cardo-OFL.txt' | 'fonts-licenses/inter-OFL.txt';
}

/** The two bundled fonts and where their license text is written. */
export const FONT_LICENSES: readonly FontLicense[];

/** apply: 'build'. generateBundle reads each package's LICENSE file and emits it as an asset at fileName. */
export function fontLicensesPlugin(): Plugin;

/** apply: 'build'. writeBundle checks the CSP meta tag and the font license files, and scans every .html/.css/.js file in outDir. */
export function distCheckPlugin(): Plugin;
```

**Responsibilities:**
- `cspMetaPlugin` injects the meta tag through Vite's own tag descriptors (`injectTo: 'head-prepend'`), so the policy precedes every script and stylesheet in `dist/index.html`. The source `index.html` carries no CSP, so the dev page, which needs the React plugin's inline refresh preamble, is never blocked.
- `fontLicensesPlugin` resolves each font package's directory with Node's module resolution (`createRequire(import.meta.url).resolve('<package>/package.json')`), reads its `LICENSE` file (the SIL Open Font License 1.1 text) and emits it with `this.emitFile({ type: 'asset', fileName, source })`. A package or license file that cannot be read fails the build with a message naming the package.
- `distCheckPlugin` asserts that `dist/index.html` contains exactly one CSP meta tag whose `content` equals `CSP_POLICY`, that every `FONT_LICENSES` file exists in `dist/` and is not empty, and that `findExternalReferences` returns nothing for every output file. On failure it calls `this.error` with one line per finding (file, context, URL), which makes `vite build` exit non-zero.

## Data Models

### Imported types (type-only)

```typescript
import type { SpiritManifest, Tool, InputSchema, OutputSchema, ScalarProperty, ListProperty } from '@seance/core';
```

These are the `z.infer` types exported from `packages/core/src/manifest/index.ts`. Fields the page reads: `manifestVersion`, `generatedAt`, `target.name`, `target.baseUrl`, `tools[].name`, `tools[].description`, `tools[].mutating`, `tools[].inputSchema` (`properties`, `required?`, `anyOf?`), `tools[].outputSchema` (`properties`, `required`). Steps are not displayed.

### Load results

```typescript
export type DataSource = 'manifest' | 'report';
export type DataErrorCode = 'MISSING' | 'TOO_LARGE' | 'INVALID_JSON' | 'INVALID_SHAPE';

export interface DataError {
  source: DataSource;
  code: DataErrorCode;
  /** Fixed template per code; never contains file content. */
  message: string;
}

export type LoadResult<T> = { ok: true; value: T } | { ok: false; error: DataError };
```

### Report

The report written by `seance exorcise` (`buildReport` and `serializeReport` in `@seance/mcp-runtime`) has a fixed form:

- The top level is an object with exactly one key, `entries`: `{ "entries": [ ... ] }`, written as canonical JSON.
- Entries are sorted by tool name, one per manifest tool.
- `errorCode` is present only on entries whose `result` is `fail`.
- It never has a `sample` key.

The committed sample follows the same conventions (entries sorted by tool name, `errorCode` only on `fail` entries) and adds one top-level key: `{ "entries": [ ... ], "sample": true }`.

The parser is more lenient than the writer. It also accepts a bare array of entries, ignores extra keys, and does not depend on entry order. An `errorCode` on a `pass` or `skipped` entry is accepted and displayed like any other error code; it never causes an error.

At the top level, the dashboard recognizes exactly two keys, `entries` and `sample`, and ignores all others. `sample` marks a sample report only when its value is the literal boolean `true`; any other value (`"true"`, `1`, `false`, an object) and the bare-array form mean "not a sample". Inside entries, keys other than the four entry fields are ignored.

```typescript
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
```

**Entry validation rules:** `tool` is a non-empty string; `result` is one of the three values; `durationMs` is a finite number ≥ 0; `errorCode`, when present, is a string. Anything else rejects the single entry (listed as a warning), not the whole file. The file is `INVALID_SHAPE` only when the top level is neither an array nor an object with an `entries` array.

### View models

```typescript
export interface FieldRow {
  name: string;
  /** "string", "integer", "number", "boolean", or "list of {a, b, c}" for array outputs. */
  type: string;
  required: boolean;
}

export interface ToolCard {
  name: string;
  description: string;
  mutating: boolean;
  inputs: FieldRow[];
  /** Present when inputSchema.anyOf exists: "At least one of: documentNumber, nameSubstring". */
  inputNote?: string;
  outputs: FieldRow[];
  /** JSON.stringify({ inputSchema, outputSchema }, null, 2) */
  rawSchema: string;
}

export interface TargetView {
  name: string;
  baseUrl: string;
  toolCount: number;
  /** generatedAt formatted as "YYYY-MM-DD HH:mm UTC"; raw ISO kept for the <time> element. */
  scannedAt: { display: string; iso: string };
}

export type RowStatus = ExorcismResult | 'not-run';
export type OverallStatus = 'pass' | 'fail' | 'partial';

export interface SummaryRow {
  tool: string;
  status: RowStatus;
  durationMs?: number;
  errorCode?: string;
}

export interface ReportSummary {
  rows: SummaryRow[];          // one per manifest tool, manifest order
  counts: Record<RowStatus, number>;
  overall: OverallStatus;
  /** Unknown tools, duplicates and rejected entries, each listed once. */
  warnings: string[];
  /** Copied from ParsedReport.sample; drives the "Sample report" label. */
  sample: boolean;
}

/** Where the MCP URL came from, in precedence order. */
export type McpUrlSource = 'setting' | 'origin' | 'example';

export interface ResolvedMcpUrl {
  /** Absolute http: or https: URL. */
  url: string;
  source: McpUrlSource;
}

export const EXAMPLE_MCP_URL = 'http://localhost:8080/mcp';
export const EXAMPLE_LABEL = 'Example URL';
export const EXAMPLE_SERVE_COMMAND = 'seance serve --manifest <file> --http 8080';

export interface ClientSnippet {
  id: 'http' | 'stdio';
  title: string;               // "Streamable HTTP", "Local stdio"
  hint: string;                // one sentence on where to paste it
  text: string;                // pretty-printed JSON
  /** Only on the http snippet, only when the URL source is 'example'. */
  example?: { label: typeof EXAMPLE_LABEL; command: typeof EXAMPLE_SERVE_COMMAND };
}
```

### Display limits

```typescript
export const DISPLAY_LIMITS = {
  maxDataBytes: 1024 * 1024,     // same as core LIMITS.maxJsonBytes
  maxToolNameLength: 64,         // same as core LIMITS.maxToolNameLength
  maxDescriptionLength: 1000,    // same as core LIMITS.maxDescriptionLength
  maxTextLength: 200,            // same as core LIMITS.maxTextLength
  maxErrorCodeLength: 64,
  maxReportEntries: 200          // four times core LIMITS.maxTools
} as const;
```

## Algorithmic Pseudocode

### parseManifestText

```pascal
ALGORITHM parseManifestText(text)
INPUT:  text: string | undefined
OUTPUT: LoadResult<SpiritManifest>

BEGIN
  IF text = undefined THEN RETURN error('manifest', MISSING) END IF
  IF byteLength(text) > maxDataBytes THEN RETURN error('manifest', TOO_LARGE) END IF
  TRY value ← JSON.parse(text) CATCH RETURN error('manifest', INVALID_JSON) END TRY
  IF NOT isRenderableManifest(value) THEN RETURN error('manifest', INVALID_SHAPE) END IF
  RETURN ok(value AS SpiritManifest)
END
```

`isRenderableManifest` checks only what the page reads: `manifestVersion = "1"`, `generatedAt`, `target.name` and `target.baseUrl` are strings, `tools` is a non-empty array, and each tool has a string `name`, string `description`, boolean `mutating`, and `inputSchema`/`outputSchema` objects whose `properties` are objects of objects with a string `type`, with `required` (when present) an array of strings. Full manifest validation belongs to `@seance/core` and is not repeated in the browser (Decisions D-3).

### parseReportText

```pascal
ALGORITHM parseReportText(text)
INPUT:  text: string | undefined
OUTPUT: LoadResult<ParsedReport>

BEGIN
  IF text = undefined THEN RETURN error('report', MISSING) END IF
  IF byteLength(text) > maxDataBytes THEN RETURN error('report', TOO_LARGE) END IF
  TRY value ← JSON.parse(text) CATCH RETURN error('report', INVALID_JSON) END TRY

  IF isArray(value) THEN raw ← value; sample ← false
  ELSE IF isPlainObject(value) AND isArray(value.entries) THEN
    raw ← value.entries
    sample ← (value.sample = true)      // strict: only the boolean true
  ELSE RETURN error('report', INVALID_SHAPE)
  END IF
  // all other top-level keys are ignored

  entries ← [], rejected ← []
  FOR i FROM 0 TO min(length(raw), maxReportEntries) - 1 DO
    // invariant: every element of entries passed isReportEntry
    IF isReportEntry(raw[i]) THEN entries.append(pick(raw[i], tool, result, durationMs, errorCode))
    ELSE rejected.append("entry " + (i + 1) + ": " + firstProblem(raw[i]))
    END IF
  END FOR
  IF length(raw) > maxReportEntries THEN
    rejected.append((length(raw) - maxReportEntries) + " entries beyond the limit were not read")
  END IF
  RETURN ok({ entries, rejected, sample })
END
```

### summarizeReport

```pascal
ALGORITHM summarizeReport(manifest, report)
INPUT:  manifest: SpiritManifest; report: ParsedReport
OUTPUT: ReportSummary

BEGIN
  known ← set of manifest.tools[].name
  first ← empty map tool → ReportEntry
  warnings ← copy of report.rejected

  FOR each e IN report.entries DO
    IF e.tool NOT IN known THEN warnings.append("Report entry for unknown tool " + clip(e.tool))
    ELSE IF e.tool IN first THEN warnings.append("Duplicate entry for " + e.tool + " ignored")
    ELSE first[e.tool] ← e
    END IF
  END FOR

  rows ← []
  FOR each t IN manifest.tools DO
    // invariant: length(rows) = number of manifest tools visited so far
    IF t.name IN first THEN rows.append(rowFrom(first[t.name]))
    ELSE rows.append({ tool: t.name, status: 'not-run' })
    END IF
  END FOR

  counts ← tally of rows[].status over {pass, fail, skipped, not-run}
  IF counts.fail > 0 THEN overall ← 'fail'
  ELSE IF counts.pass = length(rows) THEN overall ← 'pass'
  ELSE overall ← 'partial'
  END IF
  RETURN { rows, counts, overall, warnings, sample: report.sample }
END
```

The first entry for a tool wins. The runtime never writes duplicates, so any duplicate indicates a hand-edited or merged file, which is surfaced instead of guessed at.

### buildToolCards

```pascal
ALGORITHM buildToolCards(manifest)
OUTPUT: ToolCard[]   // same length and order as manifest.tools

BEGIN
  RETURN map over manifest.tools, t →
    inputRequired ← set(t.inputSchema.required OR [])
    {
      name: clip(t.name, maxToolNameLength),
      description: clip(t.description, maxDescriptionLength),
      mutating: t.mutating,
      inputs:  [ { name: k, type: typeLabel(p), required: k IN inputRequired }
                 FOR (k, p) IN entries(t.inputSchema.properties) ],
      inputNote: IF t.inputSchema.anyOf THEN "At least one of: " + join(union of anyOf[].required, ", ") END,
      outputs: [ { name: k, type: typeLabel(p), required: k IN set(t.outputSchema.required) }
                 FOR (k, p) IN entries(t.outputSchema.properties) ],
      rawSchema: JSON.stringify({ inputSchema: t.inputSchema, outputSchema: t.outputSchema }, null, 2)
    }
END

typeLabel(p) = IF p.type = 'array' THEN "list of {" + join(keys(p.items.properties), ", ") + "}" ELSE p.type
```

Property order follows the canonical manifest, which sorts object keys, so the order is stable across builds.

### resolveMcpUrl and buildClientSnippets

```pascal
ALGORITHM resolveMcpUrl(setting, origin)
INPUT:  setting: string | undefined; origin: string
OUTPUT: ResolvedMcpUrl

BEGIN
  s ← trim(setting OR "")
  IF s ≠ "" AND isHttpUrl(s) THEN RETURN { url: s, source: 'setting' } END IF
  IF isHttpUrl(origin) THEN RETURN { url: new URL('/mcp', origin).href, source: 'origin' } END IF
  // null or opaque origin, e.g. the page opened from disk (file://)
  RETURN { url: EXAMPLE_MCP_URL, source: 'example' }
END

ALGORITHM buildClientSnippets(resolved)
INPUT:  resolved: ResolvedMcpUrl
OUTPUT: ClientSnippet[2]
BEGIN
  http  ← { mcpServers: { seance: { url: resolved.url } } }
  stdio ← { mcpServers: { seance: {
              command: "node",
              args: [ "packages/mcp-runtime/bin/seance.mjs", "serve",
                      "--manifest", "packages/core/examples/legacy-manifest.json",
                      "--allow-local-target", "localhost" ] } } }
  httpSnippet ← snippet('http', JSON.stringify(http, null, 2))
  IF resolved.source = 'example' THEN
    httpSnippet.example ← { label: EXAMPLE_LABEL, command: EXAMPLE_SERVE_COMMAND }
  END IF
  RETURN [ httpSnippet, snippet('stdio', JSON.stringify(stdio, null, 2)) ]
END
```

URL precedence is `VITE_MCP_URL` (when an `http(s)` URL), then the page origin plus `/mcp`, then the example URL. The example uses port 8080 because `seance serve --http` has no default port, port 3000 is taken by the legacy app, and 8080 is the container's public listener, so the shown command and URL work together as written. The connect section renders the "Example URL" label and the command only when `example` is present.

The stdio command is the one documented in `packages/mcp-runtime/README.md` (`seance serve --manifest <file> --allow-local-target localhost`), written as `node packages/mcp-runtime/bin/seance.mjs` because the `seance` binary is not published and runs from a repository checkout. Its hint says to run it from the repository root with the legacy app running on `localhost`. Both snippets use the `mcpServers` object shape that common MCP clients read. A configured `VITE_MCP_URL` that is not an `http:` or `https:` URL is ignored at run time and rejected by `vite.config.ts` at build time, so a bad setting fails loudly where it was made.

### copyText

```pascal
ALGORITHM copyText(text, clipboard, selectFallback)
INPUT:  text; clipboard: { writeText(text): Promise } | undefined; selectFallback: () → void
OUTPUT: 'copied' | 'manual'
BEGIN
  IF clipboard ≠ undefined THEN
    TRY await clipboard.writeText(text); RETURN 'copied'
    CATCH (any) // permission denied, insecure context
    END TRY
  END IF
  TRY selectFallback() CATCH (any) END TRY
  RETURN 'manual'
END
```

The snippet is always visible in a focusable `<pre>` with `user-select: text`, so copying by hand works even when both the clipboard and the programmatic selection fail.

### cspMetaPlugin

```pascal
CONSTANT CSP_POLICY ← "default-src 'self'; style-src 'self'; script-src 'self'; font-src 'self'; " +
                      "img-src 'self' data:; connect-src 'none'; object-src 'none'; base-uri 'none'"

ALGORITHM cspMetaPlugin()
OUTPUT: Vite plugin
BEGIN
  RETURN {
    name: 'seance-csp-meta',
    apply: 'build',                       // never active under the dev server
    transformIndexHtml: html →
      [ { tag: 'meta',
          attrs: { 'http-equiv': 'Content-Security-Policy', content: CSP_POLICY },
          injectTo: 'head-prepend' } ]
  }
END
```

The production bundle has no inline script or style: Vite 5 emits the entry as an external `type="module"` script and bundles the module-preload polyfill into it, and React sets no inline `<style>`.

`font-src 'self'` allows exactly the `.woff2` files Vite emits into `dist/assets/` and nothing else: no font CDN and no `data:` font. Each Latin-subset `.woff2` file is larger than Vite's default 4 KiB `assetsInlineLimit`, so Vite emits it as a file rather than inlining it as a `data:` URL, which the policy would block. The font stylesheets are bundled into the page's own CSS file, so `style-src 'self'` needs no exception. The dev server, by contrast, serves an inline module script (the React refresh preamble) that `script-src 'self'` would block, which is why the tag is added at build time only.

### findExternalReferences

```pascal
FUNCTION isExternal(value)
  v ← lowercase(trim(value))
  RETURN startsWith(v, "http:") OR startsWith(v, "https:") OR startsWith(v, "//")
END

ALGORITHM findExternalReferences(file, kind, text)
INPUT:  file: string; kind: 'html' | 'css' | 'js'; text: string
OUTPUT: ExternalReference[]

BEGIN
  candidates ← []      // pairs (context, value); only loading contexts are collected
  IF kind = 'html' THEN
    FOR each attribute (name, value) of every tag DO      // quoted or unquoted values
      IF lowercase(name) = "src" THEN candidates.append(('html-src', value)) END IF
      IF lowercase(name) ∈ { "href", "xlink:href" } THEN candidates.append(('html-href', value)) END IF
    END FOR
  ELSE IF kind = 'css' THEN
    FOR each match of  url( [ws] [quote] value [quote] [ws] )               DO candidates.append(('css-url', value))    END FOR
    FOR each match of  @import [ws] ( quote value quote | url( ... ) )      DO candidates.append(('css-import', value)) END FOR
  ELSE  // js
    FOR each match of  (import | export) ... from [ws] quote value quote    DO candidates.append(('js-import', value))  END FOR
    FOR each match of  import [ws] quote value quote                         DO candidates.append(('js-import', value))  END FOR
    FOR each match of  import [ws] ( [ws] quote value quote                  DO candidates.append(('js-dynamic-import', value)) END FOR
    FOR each match of  fetch [ws] ( [ws] quote value quote                   DO candidates.append(('js-fetch', value))   END FOR
    // quote ∈ { ", ', ` }; template literals with ${...} are matched up to the first ${
  END IF

  findings ← []
  FOR each (context, value) IN candidates DO
    // invariant: every element of findings has an external value in a loading context
    IF isExternal(value) THEN findings.append({ file, context, value: clip(value, maxTextLength) }) END IF
  END FOR
  RETURN findings
END
```

Bundled fonts pass the check: Vite rewrites each `@font-face` source to a relative URL such as `url(./cardo-latin-400-normal-<hash>.woff2)` inside `dist/assets/`, which is not external. A font URL pointing to another origin (`url(https://fonts.example/x.woff2)` or `url(//fonts.example/x.woff2)`) is a `css-url` finding and fails the build.

Text anywhere else is ignored: the HTTP snippet's `http://localhost:8080/mcp`, React's `https://react.dev/errors/...` messages, namespace URIs, comments and license banners are plain string or text content and never sit in one of the seven contexts. HTML `<script>` and `<style>` bodies are scanned with the JS and CSS rules; the built page has none, and the dist check would still cover them if one appeared.

Specifiers that are not string literals (a variable passed to `import()` or `fetch()`) cannot be resolved statically and are not reported. The page code contains no `fetch(` or dynamic `import(` at all (an example test enforces this), and the CSP's `connect-src 'none'` and `script-src 'self'` block such loads at run time.

### distCheckPlugin

```pascal
ALGORITHM distCheckPlugin()
OUTPUT: Vite plugin
BEGIN
  RETURN {
    name: 'seance-dist-check',
    apply: 'build',
    writeBundle(options):
      dir ← options.dir
      problems ← []
      html ← readText(dir + "/index.html")
      metas ← all <meta http-equiv="Content-Security-Policy"> tags in html (case-insensitive)
      IF length(metas) ≠ 1 OR metas[0].content ≠ CSP_POLICY THEN
        problems.append("dist/index.html: expected one Content-Security-Policy meta tag with the dashboard policy")
      END IF
      FOR each l IN FONT_LICENSES DO
        IF NOT exists(dir + "/" + l.fileName) OR size(dir + "/" + l.fileName) = 0 THEN
          problems.append("dist/" + l.fileName + ": font license file missing or empty")
        END IF
      END FOR
      FOR each file f under dir with extension .html, .css or .js DO
        FOR each r IN findExternalReferences(relative(f), kindOf(f), readText(f)) DO
          problems.append(r.file + ": " + r.context + " loads " + r.value)
        END FOR
      END FOR
      IF problems ≠ [] THEN this.error(join(problems, "\n")) END IF
  }
END
```

`writeBundle` runs after Vite has written every file, including `index.html`, so the check sees exactly what will be served.

## Key Functions with Formal Specifications

### parseManifestText(text: string | undefined): LoadResult<SpiritManifest>

- **Preconditions:** none (any value of the declared type).
- **Postconditions:** never throws. `undefined` → `MISSING`. Over `maxDataBytes` → `TOO_LARGE`. Not JSON → `INVALID_JSON`. JSON failing the shape guard → `INVALID_SHAPE`. The canonical output of `serializeManifest` for any valid manifest → `ok`. `error.message` never contains any part of `text`.

### parseReportText(text: string | undefined): LoadResult<ParsedReport>

- **Preconditions:** none.
- **Postconditions:** never throws. `ok` exactly when the top level is an array or an object with an `entries` array. `entries.length + (rejected entries counted) = min(raw.length, maxReportEntries)`. `sample = true` exactly when the top level is an object whose `sample` is the boolean `true`. A bare array `A` and `{ entries: A, ...extraKeys }` (with `sample` absent or not `true` among the extra keys) produce equal results.
- **Loop invariant:** every element appended to `entries` satisfies `isReportEntry`.

### summarizeReport(manifest: SpiritManifest, report: ParsedReport): ReportSummary

- **Preconditions:** `manifest` passed `isRenderableManifest`.
- **Postconditions:** never throws; `rows.length = manifest.tools.length` and `rows[i].tool = manifest.tools[i].name`; `counts.pass + counts.fail + counts.skipped + counts['not-run'] = manifest.tools.length`; every entry whose `tool` is not a manifest tool name yields exactly one warning; `overall = 'fail' ⟺ counts.fail > 0`; `overall = 'pass' ⟺ counts.pass = manifest.tools.length`; `summary.sample = report.sample`.
- **Loop invariant:** after visiting k manifest tools, `rows` holds exactly k rows in manifest order.

### buildToolCards(manifest: SpiritManifest): ToolCard[]

- **Preconditions:** `manifest` passed `isRenderableManifest`.
- **Postconditions:** one card per tool, same order; `card.mutating = tool.mutating`; `card.inputs` names equal the keys of `inputSchema.properties`, with `required` true exactly for names in `inputSchema.required`; likewise for outputs; `JSON.parse(card.rawSchema)` deep-equals `{ inputSchema, outputSchema }`.

### resolveMcpUrl(setting: string | undefined, origin: string): ResolvedMcpUrl

- **Postconditions:** never throws; `url` is an absolute `http:` or `https:` URL. When the trimmed setting is an `http(s)` URL: `{ url: trimmed setting, source: 'setting' }`. Otherwise, when the origin is `http(s)`: `{ url: origin + '/mcp', source: 'origin' }`. Otherwise (null or opaque origin): `{ url: EXAMPLE_MCP_URL, source: 'example' }`.

### buildClientSnippets(resolved: ResolvedMcpUrl): ClientSnippet[]

- **Preconditions:** `resolved.url` is an absolute `http(s)` URL.
- **Postconditions:** two snippets, `http` then `stdio`; each `text` parses with `JSON.parse`; the parsed `http` snippet has `mcpServers.seance.url = resolved.url`; the parsed `stdio` snippet's `args` contain `serve` and `--manifest`; the `http` snippet has `example = { label: EXAMPLE_LABEL, command: EXAMPLE_SERVE_COMMAND }` exactly when `resolved.source = 'example'`; the `stdio` snippet never has `example`.

### findExternalReferences(file: string, kind: OutputKind, text: string): ExternalReference[]

- **Preconditions:** none (any string, including minified output and malformed markup).
- **Postconditions:** never throws; pure. Every returned reference has a value that starts (after trimming, case-insensitive) with `http:`, `https:` or `//` and was read from one of the loading contexts of `kind`. An external URL that appears only outside those contexts (string literals, text content, comments, other attributes) yields no reference. Same-origin and inline values (`./assets/x.js`, `/records/search`, `data:` URIs, `#anchors`) yield no reference.
- **Loop invariant:** every element of `findings` is external and came from a loading context.

### cspMetaPlugin(): Plugin

- **Postconditions:** `apply = 'build'`; `transformIndexHtml` returns exactly one tag descriptor `{ tag: 'meta', attrs: { 'http-equiv': 'Content-Security-Policy', content: CSP_POLICY }, injectTo: 'head-prepend' }` for any input HTML.

### fontLicensesPlugin(): Plugin

- **Postconditions:** `apply = 'build'`; `generateBundle` emits exactly one asset per `FONT_LICENSES` entry, at its `fileName`, whose content equals the package's `LICENSE` file; if a package or its `LICENSE` cannot be read, the build fails with a message naming the package.

### clip(text: string, max: number): string

- **Postconditions:** returns `text` when `text.length ≤ max`; otherwise the first `max - 1` code points followed by `…`; the result never exceeds `max` code points and never splits a surrogate pair.

## Example Usage

```typescript
// main.tsx
import { createRoot } from 'react-dom/client';
import { App } from './app.js';
import { loadDataTexts } from './data-source.js';
import { parseManifestText } from './model/parse-manifest.js';
import { parseReportText } from './model/parse-report.js';
import { ErrorBoundary } from './components/error-boundary.js';
import './styles/fonts.js';   // bundled Cardo 400 and Inter variable, Latin subsets
import './styles/theme.css';

// The only place that reads and parses data; App receives the results.
const { manifestText, reportText } = loadDataTexts();
createRoot(document.getElementById('root')!).render(
  <ErrorBoundary>
    <App
      manifest={parseManifestText(manifestText)}
      report={parseReportText(reportText)}
      mcpUrlSetting={import.meta.env.VITE_MCP_URL}
      origin={window.location.origin}
    />
  </ErrorBoundary>
);
```

```typescript
// vite.config.ts
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { cspMetaPlugin } from './build/csp.js';
import { fontLicensesPlugin } from './build/font-licenses.js';
import { distCheckPlugin } from './build/dist-check.js';

export default defineConfig({
  base: './',
  plugins: [react(), cspMetaPlugin(), fontLicensesPlugin(), distCheckPlugin()], // the last three are build-only
  build: { outDir: 'dist' }
});
```

```typescript
// src/styles/fonts.ts: Latin subsets only, where the package offers one
import '@fontsource/cardo/latin-400.css';
import '@fontsource-variable/inter/wght.css'; // or the package's Latin-only variable stylesheet when published
```

```typescript
// Loading contexts only: the snippet text is ignored, the script src is reported
findExternalReferences('assets/index.js', 'js',
  'const s="http://localhost:8080/mcp";import("https://cdn.example/x.js")');
// → [{ file: 'assets/index.js', context: 'js-dynamic-import', value: 'https://cdn.example/x.js' }]
```

```typescript
// Inside App: pure, no effects
const snippets = buildClientSnippets(resolveMcpUrl(mcpUrlSetting, origin));
if (!manifest.ok) return <Page><Hero /><ErrorPanel error={manifest.error} /><ConnectSection snippets={snippets} /></Page>;
const cards = buildToolCards(manifest.value);
const summary = report.ok ? summarizeReport(manifest.value, report.value) : undefined;
```

```typescript
// Render test (Node, no DOM)
import { renderToStaticMarkup } from 'react-dom/server';
const manifest = parseManifestText(sampleManifestText);
const report = parseReportText(sampleReportFixtureText); // test fixture with "sample": true, not data/
const html = renderToStaticMarkup(
  <App manifest={manifest} report={report} mcpUrlSetting="" origin="https://example.test" />
);
const tools = JSON.parse(sampleManifestText).tools;
for (const tool of tools) expect(html).toContain(tool.name);
expect(html.match(/<details[\s>]/g)?.length).toBe(tools.length);
const snippets = buildClientSnippets(resolveMcpUrl('', 'https://example.test'));
for (const s of snippets) expect(html).toContain(escapeHtmlText(s.text));
expect(html).toContain('https://example.test/mcp');
expect(html).toContain('Sample report');
```

`escapeHtmlText` is a test helper that applies the same escaping React uses for text children (`&`, `<`, `>`, `"`, `'`), so the comparison checks the snippet as it appears in the markup.

## Correctness Properties

*A property is a characteristic or behavior that should hold true across all valid executions of a system. Properties bridge human-readable requirements and machine-verifiable guarantees.*

Each property becomes one fast-check test tagged `Feature: dashboard, Property <n>: <title>`. The "Validates" line names the acceptance criteria in `requirements.md` that the property checks.

### Property 1: Every tool appears exactly once

For any renderable manifest, `buildToolCards` returns exactly one card per tool, in manifest order, and the names of the cards equal the tool names. `summarizeReport` likewise returns exactly one row per tool, in manifest order, for any report.

**Validates: Requirements 6.1, 7.1**

### Property 2: Mutating badge if and only if mutating

For any renderable manifest, `card.mutating = tool.mutating` for every card, and the rendered markup of a card contains the mutating badge exactly when `tool.mutating` is true.

**Validates: Requirements 6.4**

### Property 3: Field rows mirror the schema

For any tool, the input rows' names equal `keys(inputSchema.properties)`, each row's `required` is true exactly when the name is in `inputSchema.required`, the same holds for outputs against `outputSchema.required`, and `JSON.parse(card.rawSchema)` deep-equals the tool's two schemas. The model is a direct key listing, not a call to `buildToolCards`.

**Validates: Requirements 6.5, 6.6, 6.8, 6.10**

### Property 4: Summary counts add up

For any renderable manifest and any parsed report (entries for known and unknown tools, duplicates, missing tools), the four counts sum to the number of manifest tools, each count equals the number of rows with that status, and entries for unknown tools contribute to no count.

**Validates: Requirements 7.4, 7.7**

### Property 5: Missing, unknown, duplicate and rejected entries are reported, never thrown

For any manifest and any report, `summarizeReport` does not throw; every manifest tool without an entry has status `not-run`; every entry naming a tool absent from the manifest produces exactly one warning containing that (clipped) name; for a tool with several entries, the row reflects the first entry and each later entry produces exactly one warning; and every message in `report.rejected` appears in `warnings`.

**Validates: Requirements 2.8, 7.3, 7.4, 7.5**

### Property 6: Overall badge is consistent

For any summary, `overall = 'fail'` exactly when at least one row failed, `overall = 'pass'` exactly when every row passed, and `overall = 'partial'` otherwise.

**Validates: Requirements 7.8, 7.9, 7.10**

### Property 7: Both report shapes are accepted

For any array `A` of JSON values and any extra top-level keys other than `entries` and `sample`, `parseReportText(JSON.stringify(A))` and `parseReportText(JSON.stringify({ entries: A, ...extra }))` return equal results (both with `sample = false`), and extra keys inside valid entries do not change the parsed entries.

**Validates: Requirements 2.1, 2.2, 2.4, 2.5**

### Property 8: Parsers are total and leak nothing

For any string (including non-JSON, JSON of every type, and text over 1 MiB) and for `undefined`, `parseManifestText` and `parseReportText` never throw and return either `ok` or one of the four error codes: `undefined` yields `MISSING`, oversized text `TOO_LARGE`, non-JSON `INVALID_JSON`, and JSON that fails the shape check (for the report: a top level that is neither an array nor an object with an `entries` array) `INVALID_SHAPE`. An error message never contains the input text (the generator draws inputs of at least 8 characters that are not substrings of the fixed message templates).

**Validates: Requirements 1.3, 1.5, 1.6, 1.7, 1.8, 2.3, 3.7**

### Property 9: Canonical manifests load

For any renderable manifest generated by the test arbitrary, serialized with sorted keys, `parseManifestText` returns `ok` with a value deep-equal to the input.

**Validates: Requirements 1.4**

### Property 10: Snippets carry the resolved URL and parse as JSON

For any setting and origin, with `r = resolveMcpUrl(setting, origin)` and `s = buildClientSnippets(r)`: both snippet texts parse with `JSON.parse`; the `http` snippet's `mcpServers.seance.url` equals `r.url`; the `stdio` snippet's args contain `serve` and `--manifest`; the `http` snippet carries the "Example URL" label and the command `seance serve --manifest <file> --http 8080` exactly when `r.source = 'example'` (that is, for a null or opaque origin with no usable setting, where `r.url = http://localhost:8080/mcp`); and the rendered connect section contains the label and the command exactly when `r.source = 'example'`.

**Validates: Requirements 8.1, 8.2, 8.3, 8.8, 8.9, 8.10**

### Property 11: URL resolution precedence

For any setting and origin (origins drawn from `http(s)` origins, `"null"` and other opaque values): an `http(s)` setting (after trimming) is returned unchanged with source `setting`; otherwise an `http(s)` origin yields `origin + '/mcp'` with source `origin`; otherwise the result is `http://localhost:8080/mcp` with source `example`. The URL is always an absolute `http(s)` URL.

**Validates: Requirements 8.5, 8.6, 8.7**

### Property 12: Data text is rendered as text

For any manifest and report whose string fields contain HTML-like text (generated with a marker such as `<x-spirit>` and `&` sequences), `renderToStaticMarkup(<App/>)` never contains the raw marker tag; the marker appears only in escaped form (`&lt;x-spirit&gt;`).

**Validates: Requirements 10.1**

### Property 13: Clipping bounds length and keeps the prefix

For any string and any limit ≥ 1, `clip` returns the input unchanged when it fits; otherwise the result has at most `limit` code points, ends with `…`, and its body is a prefix of the input with no split surrogate pair. For any renderable manifest, every card's name and description are within the tool-name and description limits.

**Validates: Requirements 6.2, 6.3, 10.3, 10.4**

### Property 14: Copy always ends in a usable state

For any clipboard behavior (absent, resolving, rejecting, throwing synchronously) and any selection behavior (succeeding or throwing), `copyText` never rejects, returns `'copied'` exactly when `writeText` resolved, and calls the selection fallback exactly when it returns `'manual'`.

**Validates: Requirements 9.3, 9.4, 9.5, 9.6**

### Property 15: Sample label if and only if `sample === true`

For any top-level report value (bare arrays, and objects with an `entries` array and a `sample` key absent or holding any JSON value: `true`, `false`, `"true"`, `1`, `null`, objects), `parseReportText` returns `sample = true` exactly when the value is an object whose `sample` is the boolean `true`; `summarizeReport` carries that flag unchanged; and the rendered exorcism section contains the "Sample report" label exactly when the flag is true. The model is a direct check `isPlainObject(v) && v.sample === true` on the generated value.

**Validates: Requirements 2.6, 2.7, 7.11, 7.12, 15.4**

### Property 16: The output check reports exactly the external loads

For any generated HTML, CSS or JS text built from fragments, where each fragment is either a loading context (from that kind's contexts) holding a relative, root-relative, `data:`, fragment or external value, or a non-loading fragment (string literal, text content, comment, unrelated attribute) holding any URL including `http://` and `https://` ones, `findExternalReferences` returns exactly the loading-context fragments whose value is external, with their file, context and value, in document order. CSS fragments include `@font-face` blocks whose `src: url(...)` holds either a bundled relative `.woff2` path (for example `./assets/inter-latin-wght-normal-<hash>.woff2`, never reported) or an external font URL (always reported as `css-url`). The model is the generator's own list of placed fragments filtered by `isExternal`, not a second scanner.

**Validates: Requirements 13.1, 13.4, 13.5, 13.7, 13.8**

## Error Handling

| Scenario | Condition | Response | Recovery |
|---|---|---|---|
| Manifest missing | `data/manifest.json` absent at build time | Hero, error panel "Manifest not found", connect section | Add the file and rebuild |
| Manifest invalid | too large, not JSON, or failing the shape guard | Error panel naming the file and the error code, with a fixed explanation | Regenerate it with `npm run summon -w @seance/core` and rebuild |
| Report missing or invalid | `data/exorcism-report.json` absent, too large, not JSON, wrong top level | All sections render; exorcism section shows an error panel and a pointer to `seance exorcise` | Run the exorcism and rebuild |
| Bad report entries | an entry fails the entry guard | Entry skipped and listed in the warnings list | Fix or regenerate the report |
| Unknown or duplicate tools in report | entry names no manifest tool, or repeats one | Listed in warnings; never counted | none needed |
| Sample report shown | report has top-level `"sample": true` | "Sample report" label in the exorcism section | Replace the file with a real `seance exorcise` report and rebuild; the label disappears |
| Page opened from disk | origin is `null` or opaque and `VITE_MCP_URL` is unset | HTTP snippet uses `http://localhost:8080/mcp`, labelled "Example URL", with the command `seance serve --manifest <file> --http 8080` | Run that command, or set `VITE_MCP_URL` and rebuild |
| Clipboard denied | `writeText` rejects or is absent | Text selected, live-region instruction to press Ctrl+C | Manual copy from the visible text |
| Invalid `VITE_MCP_URL` | not an `http(s)` URL | `vite build` fails with a message naming the variable | Fix the variable |
| External load in build output | a `src`/`href`, CSS `url(`/`@import`, or JS `import`/`import(`/`fetch(` literal points to `http:`, `https:` or `//` | `vite build` fails, listing file, context and URL for each finding | Bundle the resource locally or remove it |
| CSP meta missing or altered | `dist/index.html` lacks exactly one CSP meta tag equal to `CSP_POLICY` | `vite build` fails naming `dist/index.html` | Restore `cspMetaPlugin` in `vite.config.ts` |
| Font license missing | a font package or its `LICENSE` cannot be read, or `dist/fonts-licenses/*-OFL.txt` is absent or empty | `vite build` fails naming the package or the file | Reinstall the font packages and restore `fontLicensesPlugin` |
| Bundled font fails to load | a `.woff2` file is unavailable in the browser | `font-display: swap` keeps text visible in the fallback stack (`"Iowan Old Style", Georgia, serif` or `system-ui, …`) | none needed; the page stays legible |
| Unexpected render exception | bug in a component | A top-level React error boundary renders a plain error panel instead of a blank page | Fix the bug |

Error messages come from fixed templates per code and never quote file content, so a hostile or broken file cannot inject text into an error panel.

## Testing Strategy

### Unit and example tests (`*.test.ts(x)`)

Each example test lists the acceptance criteria it covers.

- **Render test:** `react-dom/server`'s `renderToStaticMarkup(<App/>)` in the Node environment (no jsdom, no testing library), with the parsed manifest and a test fixture report that is a Sample Report as props (the fixture lives with the tests, not in `data/`, so the test does not depend on which report is shipped). It asserts that every tool name appears; that the markup holds exactly one closed `<details>` per tool, each with the summary "Raw JSON Schema"; that each snippet's text, HTML-escaped as React escapes text, appears in full inside a `<pre tabindex="0">`, including the resolved MCP URL; that each snippet has a "Copy" button, a hint and a polite live region; that each result row shows its status word (`PASS`, `FAIL`, `SKIPPED`, `NOT RUN`), duration and error code when present; that the overall badge appears; that the "Sample report" label appears for the Sample Report fixture; and that the same fixture rewritten without `sample` (the Runtime Report Format) renders without the label. A fixture entry with `result: "pass"` and an `errorCode` renders that code without error. (Requirements 1.1, 1.2, 6.10, 6.11, 7.2, 7.11, 7.12, 8.4, 9.1, 9.2, 11.4, 15.4)
- **Hero and target:** the markup contains "Séance", the tagline, a link "Try the legacy app" to `/records/search` and a link to `/records/create`; the target name, the tool count, and a `<time datetime="…">` with the `YYYY-MM-DD HH:mm UTC` text; `target.baseUrl` appears as text and in no `href`. (Requirements 4.1, 4.2, 4.3, 5.1, 5.2, 5.3, 5.4)
- **Field labels:** for the sample search tool, the card shows "At least one of: documentNumber, nameSubstring"; an array output shows "list of {…}" with its item property names; tool names carry the monospace class. (Requirements 6.2, 6.7, 6.9)
- **Warnings shown:** a report with an unknown tool, a duplicate and a malformed entry renders each warning text in the exorcism section; a report with 201 entries yields the warning "1 entries beyond the limit were not read". (Requirements 2.8, 2.9, 7.6)
- **Example fallback render:** with `origin = "null"` and no `VITE_MCP_URL`, the markup contains `http://localhost:8080/mcp`, the "Example URL" label and `seance serve --manifest &lt;file&gt; --http 8080`; with an `https:` origin it contains none of the label and command. (Requirements 8.7, 8.8, 8.9, 8.10)
- **Exact stdio snippet:** the parsed stdio snippet equals the documented `node packages/mcp-runtime/bin/seance.mjs serve --manifest packages/core/examples/legacy-manifest.json --allow-local-target localhost`. (Requirements 8.2)
- **Bad `VITE_MCP_URL`:** the setting check used by `vite.config.ts` throws a message naming `VITE_MCP_URL` for `ftp://x` and `not a url`, and accepts unset, empty and `https://` values. (Requirements 8.11)
- **Copy messages:** the button maps `'copied'` to "Copied" and `'manual'` to "Copy blocked. Text selected, press Ctrl+C (Cmd+C on Mac).". (Requirements 9.3, 9.5)
- **Error states:** a manifest result of `MISSING` renders "Manifest not found" with `data/manifest.json`; `TOO_LARGE`, `INVALID_JSON` and `INVALID_SHAPE` render the file name and the code; each panel has `role="alert"`; the hero and connect section remain and the target, tools and exorcism sections are absent. A report error result renders an error panel in the exorcism section naming `data/exorcism-report.json`, the code and `seance exorcise`, and keeps the hero, target, tools and connect sections. (Requirements 1.3, 3.1, 3.2, 3.3, 3.4, 3.5, 3.6, 3.8)
- **Landmarks and headings:** the markup has one `<header>`, one `<main>` whose `<section>` elements each carry `aria-labelledby` pointing to an existing heading, a `<footer>` with the MIT license line, and heading levels that never skip. (Requirements 11.9, 11.10)
- **No data loading in the page:** no file under `src/components/` or `src/app.tsx` contains `useEffect`, `fetch(`, `import.meta.glob` or a dynamic `import(`; `import.meta.glob` appears only in `src/data-source.ts`, and `parseManifestText`/`parseReportText` are called only from `src/main.tsx`. (Requirements 12.6)
- **Bundled data consistency:** `data/manifest.json` deep-equals `packages/core/examples/legacy-manifest.json` and passes core's `parseManifest`; every tool named in `data/exorcism-report.json` exists in that manifest. The test does not assert anything about the `sample` key, so it passes for both the committed sample and a real report written by `seance exorcise`. (Tests may import runtime code from `@seance/core`; the bundle may not.) (Requirements 15.1, 15.2, 15.3)
- **Mirrored limits:** `DISPLAY_LIMITS` values equal the corresponding core `LIMITS` values. (Requirements 12.7)
- **Type-only imports:** every import of `@seance/core` under `src/` (excluding tests) is an `import type`. (Requirements 12.4)
- **Runtime dependencies:** `apps/dashboard/package.json` lists exactly `react` and `react-dom` under `dependencies`, and `@fontsource/cardo` and `@fontsource-variable/inter` under `devDependencies` with exact versions. (Requirements 12.5, 12.8)
- **No HTML sinks:** no file under `src/` contains `dangerouslySetInnerHTML`, `innerHTML` or `insertAdjacentHTML`. (Requirements 10.2)
- **Palette:** `theme.css` declares every token of the Visual design palette with its listed value; `--gold` is the only accent token (no other saturated hue outside `--ok`, `--bad` and `--ember`); no text token is `#ffffff` and no card or panel background is `#000000`; `--ok` and `--bad` are referenced only by the pass and fail rules (row, badge) and the error panel; `--ember` is referenced only inside the background gradient. (Requirements 11.1, 11.11, 11.12)
- **Fonts:** the only `font-family` names in `theme.css` are Cardo, Inter, their fallbacks and the monospace stack `ui-monospace, "Cascadia Mono", "DejaVu Sans Mono", Menlo, Consolas, monospace`, which applies to tool names, field names, error codes and `<pre>`; the wordmark and titles use Cardo and the body uses Inter. `theme.css` contains no `@import` and no external `url(`. Every `@font-face` rule in the font stylesheets that `src/styles/fonts.ts` imports has only relative `.woff2` sources and `font-display: swap`. (Requirements 11.2, 11.14, 11.17, 13.1, 13.12)
- **Contrast:** a pure helper `contrastRatio(hexA, hexB)` (WCAG 2.x relative luminance) computes the ratio of each Text Token (`--text`, `--text-2`, `--text-dim`, `--text-muted`, `--gold`, `--ok`, `--bad`) against `--bg-mid`, reading the hex values from `theme.css`, and asserts each is at least 4.5:1. The helper itself is checked against two known pairs (`#ffffff`/`#000000` is 21:1; equal colours are 1:1). (Requirements 11.3)
- **Focus and layout rules:** `theme.css` has a `:focus-visible` rule with a 2 px outline in `--gold` covering `a`, `button`, `summary` and `pre[tabindex]`, and a `max-width: 639px` media query that switches to a single column, stacks tables and reduces panel padding to 18 px. (Requirements 11.5, 11.7)
- **Background layers:** the vignette rule is `position: fixed`, `pointer-events: none` and stacked below the content (`z-index` lower than `main`'s stacking context), and the wordmark is the only element with a `text-shadow`. (Requirements 11.15)
- **Motion:** `theme.css` contains no `@keyframes` and no `animation` declaration; every `transition` is on the card rule, lists only `box-shadow` and `border-color`, and lasts 150 to 250 ms; a `prefers-reduced-motion: reduce` block sets `transition: none` on it. (Requirements 11.8, 11.16)
- **Status marks:** a rendered `pass` row and badge contain `✓` and `PASS`, a `fail` row and badge contain `✗` and `FAIL`, each mark inside an `aria-hidden="true"` element, and every row carries its `data-status`. (Requirements 7.2, 7.13, 11.4, 11.11)
- **CSP is build-only:** `cspMetaPlugin().apply` is `'build'` and its `transformIndexHtml` returns the single head-prepend meta descriptor with `CSP_POLICY`; `distCheckPlugin().apply` is `'build'`; the source `index.html` contains no `Content-Security-Policy`, so the dev page carries none. (Requirements 13.2, 13.3, 13.9)
- **CSP check:** `CSP_POLICY` contains `font-src 'self'` and no font source other than `'self'`; the dist check reports `dist/index.html` when the CSP meta tag is missing, duplicated or carries a different policy, and reports nothing for the exact tag. (Requirements 13.2, 13.6)
- **Font licenses:** `fontLicensesPlugin().apply` is `'build'`; `FONT_LICENSES` names `fonts-licenses/cardo-OFL.txt` and `fonts-licenses/inter-OFL.txt`; `generateBundle` emits each with the package's `LICENSE` content (checked against the installed file); the dist check reports each license file that is missing or empty in a temporary `dist/` directory, naming it, and reports nothing when both are present. (Requirements 13.10, 13.11)
- **Output check examples:** `findExternalReferences` reports `<script src="https://…">`, `<link href="//…">`, CSS `url(https://…)` and `@import "http://…"`, an `@font-face` with `src: url(https://fonts.example/x.woff2)` or `url(//fonts.example/x.woff2)`, JS `import x from "https://…"`, `import("//…")` and `fetch("https://…")`; it reports nothing for the bundled React error-message URLs, the snippet text `"http://localhost:8080/mcp"`, `<a>` text content, comments, `./assets/…` references and an `@font-face` with `src: url(./assets/cardo-latin-400-normal-abc123.woff2) format("woff2")`. The dist check turns findings into one error line each with file, context and URL. (Requirements 13.1, 13.4, 13.5, 13.7, 13.8)
- **Error boundary:** `ErrorBoundary.getDerivedStateFromError` returns the error state, and rendering the boundary in its error state produces the fixed-text panel; the component source contains no `console.` call. (Requirements 14.1, 14.2)

**Manual check:** the page at a 360 px viewport shows no page-level horizontal scroll and the wordmark fits on one line without clipping; the browser's network panel shows every font loaded from the page's own `assets/` folder (Requirements 11.6, 11.13, 13.1). A static Node render cannot measure layout or font loading, so these are checked by hand in a browser's responsive mode; the rules they depend on are covered by the "Focus and layout rules" and "Fonts" tests.

### Property-based tests (`*.pbt.test.ts(x)`)

**Library:** fast-check with `@fast-check/vitest`. All properties are pure or use `renderToStaticMarkup`, so they run in the fast suite with at least 100 runs each. Arbitraries (`test-arbitraries.ts`) generate renderable manifests with 1 to 10 tools, scalar and list properties, optional `required` and `anyOf`; reports mixing known, unknown, duplicate and malformed entries, in both top-level forms, with a `sample` key absent or holding any JSON value; and origins that are `http(s)` origins, `"null"` or other opaque strings. Models are simpler than the code under test: counts are recomputed with a filter per status, field rows with `Object.keys`, never by calling the function under test.

### Build check

`npm run build -w @seance/dashboard` produces `dist/index.html` whose asset references are relative (`./assets/...`). `distCheckPlugin` runs in `writeBundle`, after every file is written, and fails the build unless both hold:

- `dist/index.html` contains exactly one `Content-Security-Policy` meta tag whose `content` equals `CSP_POLICY`.
- No HTML `src`/`href` attribute, CSS `url(`/`@import`, or JS `import`/`export … from`/`import(`/`fetch(` string literal in any `.html`, `.css` or `.js` output file references `http:`, `https:` or a protocol-relative `//` URL.

Only loading contexts are inspected, so the `http://` text in React's bundle and in the MCP snippet does not fail the build. The check runs on every production build and is not part of the fast suite; its scanning logic is covered by Property 16 and the example tests above. The same check fails the build when either font license file is missing or empty. A successful `npm run build -w @seance/dashboard` with the committed data is the smoke test for Requirements 1.1, 1.2, 12.1, 12.2, 12.3, 13.1 and 13.10; removing a data file and rebuilding is the smoke test for Requirement 1.3.

## Performance Considerations

The page is a few kilobytes of data, one small JavaScript bundle and the Latin-subset font files (one Cardo 400 file and one Inter variable file, each a few tens of kilobytes). Only Latin subsets are imported, which cover English text and the `É` of the wordmark; `font-display: swap` shows fallback text while a font loads. Both JSON files are inlined as strings at build time, so there is no request waterfall. React and React DOM are the only runtime code; with no UI kit or state library the bundle stays small. All view models are computed once per render and are linear in the number of tools and entries, both capped.

## Security Considerations

- **Text only:** every data-derived string reaches the DOM as a React text child or attribute value, which React escapes. No HTML string APIs are used (example test and Property 12).
- **Links from data:** `target.baseUrl` is displayed as text, not as a link, so a manifest cannot inject a `javascript:` URL. The only links are the fixed hero paths.
- **Caps:** data files above 1 MiB are refused; displayed strings are clipped to the core limits; at most 200 report entries are read.
- **No external resources:** `index.html` and `theme.css` reference no external fonts, font services, scripts, images or trackers. The two fonts are bundled `.woff2` files served from the page's own `assets/` folder; the monospace font is a system stack. The build output check enforces this on every production build.
- **Content-Security-Policy:** the built page carries a meta tag (`default-src 'self'; style-src 'self'; script-src 'self'; font-src 'self'; img-src 'self' data:; connect-src 'none'; object-src 'none'; base-uri 'none'`), injected first in `<head>` by `cspMetaPlugin` at build time. The dev page has no CSP because the React plugin's inline refresh preamble would be blocked; the dev server is a local tool and is never deployed. The serving process may send a stricter header in production.
- **No secrets:** `VITE_MCP_URL` is a public URL; no key or token is read at build or run time.

## Visual design

### Mood

A dark room lit by one candle. The background is a near-black plum, brightest just above the centre and warmed from below by a soft gold glow, as if a candle stood under the page. Cards float on it with thin gold edges. One serif wordmark, one gold accent, warm off-white text. Everything is static: nothing flickers, drifts or fades in, so the information is always fully visible and motion never competes with reading.

### Tokens

All colours are CSS custom properties on `:root` in `theme.css`.

| Token | Value | Use |
|---|---|---|
| `--bg` | `#09080c` | page base colour |
| `--bg-glow` | `#261a30` | centre of the background radial gradient |
| `--bg-mid` | `#120d18` | gradient midpoint; the solid Card Background behind cards and panels |
| `--bg-edge` | `#060508` | gradient edge |
| `--surface` | `rgba(18, 13, 24, .82)` | cards, panels |
| `--surface-raised` | `#1b1422` | inner boxes (`<pre>`, tables) |
| `--text` | `#ece4d1` | primary text, headings |
| `--text-2` | `#cfc6b3` | body text inside cards |
| `--text-dim` | `#a79f8d` | secondary labels, captions, tagline, skipped and not-run statuses |
| `--text-muted` | `#8f8775` | tertiary text, only at 14 px or larger |
| `--gold` | `#d9a441` | the single accent: kickers, links, focus ring, "mutating" badge, hover border |
| `--ember` | `#a05a28` | outer candle glow in the background only; never text |
| `--ok` | `#8fc7a8` | `pass` status only |
| `--bad` | `#d0705a` | `fail` status and error panels only |
| `--line-gold` | `rgba(217, 164, 65, .45)` | default card border |
| `--line` | `rgba(236, 228, 209, .22)` | neutral borders, skipped and not-run rows |
| `--line-strong` | `rgba(236, 228, 209, .35)` | table rules, `<pre>` border |
| `--line-ok` | `rgba(143, 199, 168, .35)` | `pass` row and badge border |
| `--line-bad` | `rgba(208, 112, 90, .55)` | `fail` row, badge and error panel border |

**Contrast against `--bg-mid` (`#120d18`), WCAG 2.x:** `--text` 15.1, `--text-2` 11.3, `--text-dim` 7.3, `--text-muted` 5.4, `--gold` 8.5, `--ok` 9.9, `--bad` 5.6. Every Text Token is at least 4.5:1, so any text token is legible on any card. Text sits on `--surface` over the gradient; the surface is 82 % opaque `--bg-mid` and the gradient's brightest point (`--bg-glow`) is darker than every text token, so measured contrast on cards stays close to these figures. No text is pure white and no card is pure black.

**Colour roles:** `--gold` is the only accent. `--ok` and `--bad` are status colours, used only for `pass` and `fail` (and `--bad` for error panels), always next to the status word or error text, so colour is never the only signal. `--ember` appears only inside the background gradient.

### Type

| Role | Family | Weight | Size / line-height | Other |
|---|---|---|---|---|
| Wordmark "SÉANCE" | Cardo | 400 | `clamp(2.25rem, 9vw, 4rem)` (about 64 px on desktop, fits at 360 px) / 1 | `text-transform: uppercase`; `letter-spacing: .2em` with an equal `padding-left: .2em` so the tracked word stays optically centred |
| Section and card titles (`h2`, `h3`) | Cardo | 400 | `h2` `clamp(1.75rem, 4vw, 2.75rem)`, `h3` about 31 px / 1.05 | sentence case, `letter-spacing: .03em` |
| Body | Inter | 300 | 16 to 17 px / 1.35 (1.32 inside cards) | `--text-2` in cards, `--text` elsewhere |
| Kicker (small label above a title) | Inter | 500 | 15 px | upper case, `letter-spacing: .16em`, `--gold` |
| Tagline | Inter | 300 | 17 px | `--text-dim` |
| Badges and chips | Inter | 300 | 16 px | |
| Tool names, field names, error codes, JSON | system monospace | 400 | 16 px / 1.42 in `<pre>` | |

Stacks:

- Serif: `"Cardo", "Iowan Old Style", Georgia, serif`
- Sans: `"Inter", system-ui, -apple-system, "Segoe UI", sans-serif` (the variable font covers weights 100 to 900)
- Monospace: `ui-monospace, "Cascadia Mono", "DejaVu Sans Mono", Menlo, Consolas, monospace` (system fonts; no third bundled font)

Cardo 400 and Inter variable are bundled from `@fontsource/cardo` and `@fontsource-variable/inter` through `src/styles/fonts.ts`, Latin subsets only, with `font-display: swap`. The DOM text of the wordmark stays "Séance"; the upper case is CSS, so screen readers read the word normally.

### Layout

- Spacing scale: 4, 8, 12, 16, 18, 24, 32, 48, 64, 96 px. No other spacing values.
- Content column: `max-width: 1200px`, centred; side margins 24 px, 16 px below 640 px.
- Panels (hero, section containers): padding 34 px, 18 px below 640 px; radius 16 px.
- Cards: padding 18 px; radius 14 px; 24 px gap between cards.
- Inner boxes (`<pre>`, tables): radius 12 px. List rows: radius 10 px. Chips and buttons: radius 8 px.
- Below 640 px: one column, tables become stacked label/value lists, nothing forces page-level horizontal scroll at 360 px.

### Components

- **Card:** background `--surface`; `1px solid var(--line-gold)`; radius 14 px; `box-shadow: 0 0 40px rgba(217, 164, 65, .08)`. Structure: kicker (Inter 500 15 px, `.16em`, upper case, `--gold`), title (Cardo 400 about 31 px), body (Inter 300 17 px / 1.32, `--text-2`). On `:hover` and `:focus-within` the glow rises to `rgba(217, 164, 65, .16)` and the border becomes `--gold`, with a 200 ms transition on `box-shadow` and `border-color` only.
- **Wordmark:** the only element with a glow: `text-shadow: 0 0 48px rgba(217, 164, 65, .30), 0 0 10px rgba(236, 228, 209, .45)`. Below it, a 1 px rule `linear-gradient(90deg, transparent, #d9a441, transparent)`, `max-width: 720px`, 100 % wide below 640 px, drawn by the wordmark's `::after` pseudo-element.
- **Mutating badge:** a chip with `1px solid var(--line-gold)`, radius 8 px, padding 7 px 12 px, background `rgba(217, 164, 65, .06)`, text `--gold`. Read-only tools show no badge.
- **Exorcism rows** (`data-status`): radius 10 px, padding 8 px 16 px, background `--surface-raised`.
  - `pass`: border `--line-ok`, status text "✓ PASS" in `--ok`.
  - `fail`: border `--line-bad`, status text "✗ FAIL" in `--bad`.
  - `skipped` and `not-run`: border `--line`, status text "SKIPPED" or "NOT RUN" in `--text-dim`.
  - The marks `✓` and `✗` sit in an `aria-hidden="true"` span, so assistive technology announces the word only. The badge style still differs per status (filled for pass, outlined for fail, dashed for skipped and not-run).
- **Overall badge:** the same mapping: `PASS` as `ok`, `FAIL` as `bad`, `PARTIAL` as neutral (`--text-dim`, `--line`).
- **Error panel:** `--surface`, border `--line-bad`, heading in `--text`, error code in monospace `--bad`, explanation in `--text-2`.
- **Snippets (`<pre>`):** background `--surface-raised`, border `--line-strong`, radius 12 px, monospace 16 px / 1.42, `overflow-x: auto` so long lines scroll inside the box. The "Copy" button is a chip: `1px solid var(--line-gold)`, radius 8 px, text `--gold`.
- **Links:** `--gold`, underlined.
- **Focus:** `:focus-visible` outline `2px solid var(--gold)` with a 2 px offset, on links, buttons, `<summary>` and focusable `<pre>`.

### Background

- `body`: two layered gradients, `background-attachment: fixed`:
  - top layer, the candle glow rising from the bottom: `radial-gradient(ellipse at 50% 105%, rgba(217, 164, 65, .26) 0%, rgba(160, 90, 40, .09) 45%, transparent 75%)`;
  - bottom layer, the room: `radial-gradient(circle at 50% 55%, #261a30 0%, #120d18 55%, #060508 100%)`;
  - `background-color: var(--bg)` beneath both.
- Vignette: one fixed, full-viewport layer drawn by `body::before` (`content: ""; position: fixed; inset: 0; pointer-events: none; z-index: -1`), so it needs no extra DOM element, with `radial-gradient(transparent 35%, rgba(0, 0, 0, .7))`, stacked **behind** all content (below `<header>`, `<main>` and `<footer>`). It darkens only the background at the edges and never lies between text and the Card Background, so it never reduces text contrast.

### Motion

None, by design. There is no flicker, fog, grain or entrance animation and no `@keyframes`. The only transitions are the card glow and border on hover and focus (150 to 250 ms). `prefers-reduced-motion: reduce` removes those too.

### Constraints

- No third-party logos or clip-art.
- At most two bundled font families (Cardo, Inter) plus the system monospace stack.
- One accent colour; status colours only for status.

### Accessibility

- Status is conveyed by words (`PASS`, `FAIL`, `SKIPPED`, `NOT RUN`, `PARTIAL`) and badge style, never by colour alone.
- Landmarks: `<header>`, `<main>` with one `<section aria-labelledby>` per section, `<footer>` with the MIT license line. Headings follow order h1 → h2 → h3.
- Every text token meets 4.5:1 on the Card Background; `--text-muted` is used only at 14 px or larger.

## Dependencies

| Package | Kind | Reason |
|---|---|---|
| `react`, `react-dom` | runtime | UI rendering; also `react-dom/server` for the render test |
| `vite` | dev | build; pinned to the 5.x line already installed for Vitest 1.6 (5.4.21) |
| `@vitejs/plugin-react` | dev | JSX transform for Vite 5 (a version whose peer range includes Vite 5) |
| `@types/react`, `@types/react-dom` | dev | types |
| `@types/node` | dev | types for `node:fs/promises`, `node:path` and `node:module` in `build/` (same version as the other packages) |
| `@seance/core` (`*`, workspace) | dev | types only in the bundle; runtime values only in tests |
| `vitest`, `fast-check`, `@fast-check/vitest`, `typescript` | dev | same versions as the other packages |
| `@fontsource/cardo` | dev | Cardo 400 `.woff2` (Latin subset) and its OFL 1.1 license, bundled into `dist/` at build time |
| `@fontsource-variable/inter` | dev | Inter variable `.woff2` (Latin subset) and its OFL 1.1 license, bundled into `dist/` at build time |

Exact versions are pinned when the package is created and the lockfile is committed; `npm audit` runs after installation.

## Decisions

- **D-1. View models are pure functions; components only lay out text.** This puts the logic where fast-check can reach it without a DOM and leaves one rendering path that React escapes.
- **D-2. Data files are read with `import.meta.glob(..., { eager: true, query: '?raw', import: 'default' })`.** A plain `import manifest from './manifest.json'` fails the build when the file is missing or invalid, so the page could never show the required error state. The glob returns an empty record for a missing file and the `?raw` query keeps the content as a string, so both cases become runtime `LoadResult` errors while the content is still bundled at build time. Detection happens at run time by design; a build does not fail on missing data.
- **D-3. A shape guard instead of full manifest validation in the browser.** The full validator is Zod code in `@seance/core`; bundling it would break the rule that the dashboard imports only types from core, and the manifest is produced by core's own canonical serializer. The guard checks exactly the fields the page reads, so a malformed file yields an error panel instead of a crash. A test checks that the sample manifest passes core's `parseManifest`.
- **D-4. Type-only imports from `@seance/core`.** `import type` is erased by TypeScript and esbuild, and `verbatimModuleSyntax: true` in `tsconfig.json` makes any non-type import of a type an error, so no core runtime code (and no Zod) enters the bundle. `@seance/core` is a dev dependency. Type checking still reads core's sources (its `types` entry is `src/index.ts`), which resolve `zod` types from the workspace `node_modules`.
- **D-5. Display limits are mirrored constants.** `LIMITS` is a runtime value, so importing it would pull core code into the bundle; the dashboard keeps a copy and a test asserts equality.
- **D-6. The dashboard defines its own `ReportEntry` type** rather than importing `ExorcismEntry` from `@seance/mcp-runtime`, because types may come only from core and the runtime package imports Playwright and the MCP SDK.
- **D-7. A broken report does not hide the rest of the page.** Tools and connection details are useful without verification results; only the exorcism section shows the error.
- **D-8. A `dev` script exists for local development only** (`vite`, which opens its own port). Production has no server of its own: `dist/` is served by another process. This is a development convenience, not a deviation from the single-container deployment in `tech.md`. The dev page has no CSP meta tag and the output check does not run under `vite` (D-13, D-14).
- **D-9. Vite 5 rather than the latest Vite.** The workspace uses Vitest 1.6, which runs on Vite 5; one Vite major across the workspace avoids two copies and peer conflicts.
- **D-10. Committed data copies in `apps/dashboard/data/`, with a marked sample report.** The dashboard bundles its own `manifest.json` and `exorcism-report.json`, so it does not depend on other packages' folder layout and the glob pattern stays a literal. Drift is caught by a consistency test: the manifest copy must equal `packages/core/examples/legacy-manifest.json`, and every tool named in the shipped report must exist in it. The consistency test does not require the shipped report to be a sample, so a real report can replace the sample file without any test change. The sample report follows the runtime's conventions (entries sorted by tool name, `errorCode` only on `fail` entries) and carries `"sample": true` so a visitor never mistakes illustrative results for a real run; `seance exorcise` writes no such flag, so replacing the file with a real report removes the label without any code change. Only the literal boolean `true` enables the label, so a stray or malformed value can never mark a real report as a sample. `sample` is the single recognized optional top-level key; every other unknown key is still ignored.
- **D-11. Static render tests in Node; the page is a pure function of parsed props.** Tests use `react-dom/server`'s `renderToStaticMarkup` with no jsdom and no testing library, which adds no dependency and checks exactly what matters here: text content and escaping. For this to cover the real page, `App` receives the parsed manifest and report as props and never loads data in an effect or through a fetch; loading (`import.meta.glob` raw) and parsing happen once in `main.tsx`. Revealable and copyable content is in the initial markup: raw schemas inside native `<details>`/`<summary>`, and each snippet's copy-fallback text inside a `<pre>` (or a read-only `<textarea>`). Click behavior of the copy button is covered by Property 14 on `copyText`, not by a DOM test.
- **D-12. Example URL `http://localhost:8080/mcp` when the page has no usable origin.** When the page is opened from disk, the origin is `null` and no same-origin MCP URL exists. Instead of hiding the HTTP snippet, the page shows `http://localhost:8080/mcp` labelled "Example URL", next to the command that serves it, `seance serve --manifest <file> --http 8080`. The runtime has no default HTTP port, port 3000 is used by the legacy app, and 8080 matches the container's public listener, so the URL and command work together as shown. Precedence: `VITE_MCP_URL` when set to an `http(s)` URL, then the page origin plus `/mcp`, then the example.
- **D-13. The CSP meta tag is injected into the built page only.** `@vitejs/plugin-react` serves the dev page with an inline module script (the refresh preamble), which `script-src 'self'` blocks, so a CSP in the source `index.html` would break `npm run dev`. Loosening the policy with `'unsafe-inline'` or a hash would weaken the deployed page to serve a local tool. Instead, `cspMetaPlugin` (`apply: 'build'`) returns the meta tag from `transformIndexHtml` with `injectTo: 'head-prepend'`, so it appears in `dist/index.html` before any script or stylesheet and never in the dev page. The production bundle has no inline script or style, so the strict policy holds there. The dist check fails the build if the tag is missing, duplicated or altered, and a unit test pins `apply: 'build'` and the descriptor.
- **D-14. The output check inspects loading contexts only.** The goal is that the built page loads nothing from another origin. A scan for any `http://` or `https://` string fails on legitimate text: React's production bundle embeds error-documentation URLs, and the connect section's snippet contains `http://localhost:8080/mcp`. The check therefore reads only the places that cause a load: `src`/`href` attributes in HTML, `url(` and `@import` in CSS, and string-literal `import`/`export … from`, `import(` and `fetch(` specifiers in JS, and flags `http:`, `https:` and protocol-relative `//` values. Non-literal specifiers are out of reach of a static check; the page code contains none (example test) and the CSP blocks them at run time. The check is a Vite plugin (`writeBundle`) rather than a separate script so it runs on every `vite build` with no extra tooling, and its scanner is a pure function covered by Property 16.
- **D-15. A top-level error boundary in `main.tsx`.** A bug in a component would otherwise unmount the tree and leave a blank page. The boundary renders a fixed-text error panel and logs no data. It wraps `App` in `main.tsx` rather than living inside `App`, so `App` stays a pure function of its props and the static render tests are unaffected (server rendering does not run boundaries).
- **D-16. Two fonts bundled with the page, never fetched from a font service.** The wordmark and titles need a serif with character (Cardo) and the body needs a legible sans with light weights (Inter); system stacks cannot guarantee either. Loading them from a font CDN would add a request to another origin, leak visits and require loosening the CSP, so the `.woff2` files are bundled: `@fontsource/cardo` (weight 400 only) and `@fontsource-variable/inter` are imported from `src/styles/fonts.ts`, and Vite emits the files into `dist/assets/` with relative URLs that work under `base: './'`. Only Latin subsets are imported to keep the build small. The packages are development dependencies because they are consumed at build time and their files become part of `dist/`; the page's runtime dependencies stay `react` and `react-dom`. Both fonts use the SIL Open Font License 1.1, which requires the license to travel with the font files, so `fontLicensesPlugin` copies each package's `LICENSE` into `dist/fonts-licenses/` and the dist check fails the build if either file is missing. `font-src 'self'` admits exactly these files. Monospace stays a system stack, so there is no third font.
- **D-17. A static theme.** The page has no animation: no flicker, fog, grain or entrance effect. This keeps the scope small, keeps every piece of information visible at all times, and makes the page reduced-motion friendly by default. The only transitions are the card glow and border on hover and focus (150 to 250 ms), and `prefers-reduced-motion: reduce` removes them. The candle mood comes from fixed gradients and one text glow on the wordmark.
- **D-18. One gold accent; green and rust only for status.** A single accent (`--gold`) keeps the page calm and makes interactive elements easy to find. Green (`--ok`) and rust (`--bad`) carry meaning only for `pass` and `fail` and are always paired with the status word and a `✓`/`✗` mark hidden from assistive technology, so colour is never the only signal. Every text token is checked by a test at 4.5:1 or more against `--bg-mid`, the solid colour behind cards. The vignette is drawn behind content so it never darkens text or card backgrounds.
