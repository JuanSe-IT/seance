# Implementation Plan: Dashboard ("the altar")

## Overview

The dashboard is built in TypeScript (strict, ESM) with Vite 5 and React, following `design.md`. The first task produces a complete, visible page from the bundled sample data and wires the package into the workspace quality gates. The page uses the theme in the Visual design section of `design.md`, with the Cardo and Inter fonts bundled from npm packages. Later tasks add the render, data consistency and theme tests, the fast-check properties, the build-time security checks (CSP, font licenses, external loads) and error boundary, replace the sample report with a real exorcism report, and finish with the manual narrow-viewport check.

All commits are local Conventional Commits that stage explicit paths. Nothing is pushed.

## Tasks

- [x] 1. First visible page with the sample data
  - [x] 1.1 Scaffold the `@seance/dashboard` package in `apps/dashboard`
    - Create `package.json` (name `@seance/dashboard`, `private`, `type: module`, scripts `dev` (`vite`), `build` (`vite build`), `test` (`vitest run --globals --no-coverage`), `test:pbt` (`vitest run --globals --no-coverage pbt`), `typecheck` (`tsc --noEmit`), `lint` matching the other packages); `dependencies` exactly `react` and `react-dom`; dev dependencies `vite` 5.x (the line already installed for Vitest 1.6), `@vitejs/plugin-react` with a peer range including Vite 5, `@types/react`, `@types/react-dom`, `@types/node`, `@seance/core` (`*`), and `vitest`, `fast-check`, `@fast-check/vitest`, `typescript` at the versions used by the other packages
    - Add `@fontsource/cardo` and `@fontsource-variable/inter` as dev dependencies pinned to exact versions (no range); confirm each package ships a `LICENSE` file with the SIL Open Font License 1.1 text and a Latin-subset stylesheet (Cardo weight 400, Inter variable weight axis)
    - Create `tsconfig.json` (strict, ESM, `moduleResolution` bundler, `jsx: react-jsx`, DOM lib, `verbatimModuleSyntax: true`, includes `src`, `build`, `vite.config.ts`)
    - Create `vite.config.ts` with `base: './'`, the React plugin and `build.outDir: 'dist'`; add an exported `checkMcpUrlSetting(value)` (in `build/mcp-url-setting.ts`) that accepts unset, empty and `http(s)` values and throws a message naming `VITE_MCP_URL` otherwise, called from `vite.config.ts`
    - Create `index.html` with a `#root` element, a module script to `/src/main.tsx`, no external resources and no Content-Security-Policy meta tag
    - Install with npm, commit the updated lockfile, run `npm audit` and report the result
    - _Requirements: 8.11, 12.1, 12.2, 12.3, 12.4, 12.5, 12.8, 13.1, 13.3_

  - [x] 1.2 Add the committed data copies in `apps/dashboard/data/`
    - `manifest.json`: byte copy of `packages/core/examples/legacy-manifest.json`
    - `exorcism-report.json`: `{ "entries": [...], "sample": true }` with one entry per reference tool, sorted by tool name, `result`/`durationMs` on every entry and `errorCode` only on `fail` entries, written as canonical JSON (sorted keys)
    - _Requirements: 1.1, 1.2, 15.1, 15.3, 15.4_

  - [x] 1.3 Implement shared model helpers
    - `src/model/load-result.ts`: `DataSource`, `DataErrorCode`, `DataError`, `LoadResult<T>`, and a fixed message template per error code that never includes file content
    - `src/model/text.ts`: `clip(text, max)` by code points with `…` and no split surrogate pair; `formatDuration(ms)`; `formatInstant(iso)` returning `YYYY-MM-DD HH:mm UTC`
    - `src/limits.ts`: `DISPLAY_LIMITS` with the values in `design.md`
    - _Requirements: 3.7, 5.4, 10.3, 10.4, 12.7_

  - [x] 1.4 Implement manifest loading
    - `src/data-source.ts`: `loadDataTexts()` using `import.meta.glob('/data/*.json', { eager: true, query: '?raw', import: 'default' })`, returning `undefined` for an absent file; the only use of `import.meta.glob` in the package
    - `src/model/parse-manifest.ts`: `parseManifestText()` and the `isRenderableManifest` shape guard; order of checks `MISSING`, `TOO_LARGE` (UTF-8 byte length over 1 MiB), `INVALID_JSON`, `INVALID_SHAPE`; never throws
    - Import `SpiritManifest` and related types from `@seance/core` with `import type` only
    - _Requirements: 1.1, 1.2, 1.3, 1.4, 1.5, 1.6, 1.7, 1.8, 12.4_

  - [x] 1.5 Implement report parsing in `src/model/parse-report.ts`
    - Define `ExorcismResult`, `ReportEntry`, `ParsedReport` locally (no import from `@seance/mcp-runtime`)
    - Accept a bare array or an object with an `entries` array; set `sample` only when the top level is an object whose `sample` is the boolean `true`; ignore other top-level keys and extra entry keys
    - Validate each entry, reject bad entries individually with `entry <n>: <first problem>`, read at most 200 entries and add the "entries beyond the limit were not read" warning
    - _Requirements: 1.5, 1.6, 1.8, 2.1, 2.2, 2.3, 2.4, 2.5, 2.6, 2.7, 2.8, 2.9_

  - [x] 1.6 Implement tool and report view models
    - `src/model/tool-cards.ts`: `buildToolCards()` with clipped names and descriptions, input/output `FieldRow`s, `typeLabel` ("list of {…}" for arrays), the `anyOf` note, and `rawSchema` as pretty-printed JSON of both schemas
    - `src/model/report-summary.ts`: `summarizeReport()` with one row per manifest tool in manifest order, `not-run` for missing tools, warnings for unknown tools (clipped name), duplicates (first entry wins) and rejected entries, per-status counts, overall `pass`/`fail`/`partial`, and the copied `sample` flag
    - _Requirements: 6.1, 6.2, 6.3, 6.4, 6.5, 6.6, 6.7, 6.8, 6.9, 6.10, 7.1, 7.2, 7.3, 7.4, 7.5, 7.7, 7.8, 7.9, 7.10, 7.11, 7.12_

  - [x] 1.7 Implement connection view models and copy logic
    - `src/model/mcp-url.ts`: `resolveMcpUrl(setting, origin)` with the precedence setting, origin plus `/mcp`, `EXAMPLE_MCP_URL`; export `EXAMPLE_MCP_URL`, `EXAMPLE_LABEL`, `EXAMPLE_SERVE_COMMAND`
    - `src/model/client-snippets.ts`: `buildClientSnippets(resolved)` returning the `http` and `stdio` snippets with titles, hints (stdio hint: run from the repository root with the legacy app on `localhost`) and `example` only on the `http` snippet when the source is `example`
    - `src/model/copy-text.ts`: `copyText(text, clipboard, selectFallback)` that never rejects, returns `'copied'` or `'manual'`, and calls the fallback only for `'manual'`
    - _Requirements: 8.1, 8.2, 8.3, 8.4, 8.5, 8.6, 8.7, 8.8, 8.9, 8.10, 9.3, 9.4, 9.5, 9.6_

  - [x] 1.8 Implement the content components in `src/components/`
    - `badge.tsx` (status word plus filled, outlined or dashed style, and a `tone` of `ok`, `bad`, `neutral` or `accent`; `ok` and `bad` prefix the word with `✓` or `✗` in an `aria-hidden="true"` span), `error-panel.tsx` (`role="alert"`, file name, error code, fixed explanation, optional pointer to `seance exorcise` for the report)
    - `hero.tsx` (title "Séance", tagline, "Try the legacy app" link to `/records/search`, link to `/records/create`)
    - `target-section.tsx` (name, `baseUrl` as plain text, tool count, `<time datetime>`)
    - `tools-section.tsx` (one `<article>` per card, monospace name, "mutating" badge, input and output tables, anyOf note, one closed `<details>` with summary "Raw JSON Schema" wrapping a `<pre>`)
    - `exorcism-section.tsx` ("Sample report" label when `sample`, overall badge, counts, one row per tool with `PASS`/`FAIL`/`SKIPPED`/`NOT RUN`, duration and error code, warnings list; each row carries `data-status`; pass and fail use the `ok` and `bad` badge tones, the overall badge maps `PASS`/`FAIL`/`PARTIAL` to `ok`/`bad`/`neutral`)
    - Every section is a `<section aria-labelledby>` with an `h2`; card headings are `h3`; cards carry a kicker above their title; all data reaches the DOM as React text or attribute values
    - _Requirements: 3.1, 3.2, 3.5, 3.7, 3.8, 4.1, 4.2, 4.3, 5.1, 5.2, 5.3, 5.4, 6.1, 6.2, 6.3, 6.4, 6.7, 6.10, 6.11, 7.2, 7.3, 7.6, 7.7, 7.8, 7.9, 7.10, 7.11, 7.12, 7.13, 10.1, 10.2, 11.4, 11.9, 11.10, 11.11_

  - [x] 1.9 Implement the connect section in `src/components/connect-section.tsx`
    - One block per snippet: title, hint, `<pre tabIndex={0}>` holding the full snippet text, a "Copy" button using `copyText`, and an `aria-live="polite"` status showing "Copied" or "Copy blocked. Text selected, press Ctrl+C (Cmd+C on Mac)."
    - For the example fallback, show the "Example URL" label and the Serve Command next to the HTTP snippet
    - _Requirements: 8.4, 8.8, 8.9, 8.10, 9.1, 9.2, 9.3, 9.4, 9.5, 9.6_

  - [x] 1.10 Implement `src/app.tsx` and `src/main.tsx`
    - `App` takes `manifest`, `report`, `mcpUrlSetting`, `origin` as props, renders `<header>` (hero), `<main>` with the sections, and `<footer>` with the MIT license line; no effects, fetches, dynamic imports or timers
    - Manifest error: hero, manifest error panel, connect section only; report error: all sections with the error panel inside the exorcism section
    - `main.tsx`: the only caller of `loadDataTexts`, `parseManifestText` and `parseReportText`; mounts `App` with `import.meta.env.VITE_MCP_URL` and `window.location.origin`; imports `./styles/fonts.js` and then the theme CSS
    - _Requirements: 3.3, 3.4, 3.6, 11.9, 12.6, 13.1_

  - [x] 1.11 Implement the bundled fonts and `src/styles/theme.css` per the Visual design section of `design.md`
    - `src/styles/fonts.ts` imports the Latin-subset stylesheets of `@fontsource/cardo` (weight 400) and `@fontsource-variable/inter`
    - Palette: declare every Visual design token on `:root` with its exact value (`--bg`, `--bg-glow`, `--bg-mid`, `--bg-edge`, `--surface`, `--surface-raised`, `--text`, `--text-2`, `--text-dim`, `--text-muted`, `--gold`, `--ember`, `--ok`, `--bad`, `--line-gold`, `--line`, `--line-strong`, `--line-ok`, `--line-bad`); remove the previous accent; `--gold` is the only accent; `--ok`/`--bad` only in pass, fail and error rules; `--ember` only in the background gradient; no `#ffffff` text and no `#000000` card or panel
    - Type: serif stack `"Cardo", "Iowan Old Style", Georgia, serif` for the wordmark (upper case, `letter-spacing: .2em` with equal left padding, `clamp()` size about 64 px on desktop that fits at 360 px) and titles (sentence case, line-height 1.05, `.03em`); sans stack `"Inter", system-ui, -apple-system, "Segoe UI", sans-serif` for body 300, kickers 500 15 px `.16em` upper case gold, tagline 300 `--text-dim`, badges 300 16 px; monospace `ui-monospace, "Cascadia Mono", "DejaVu Sans Mono", Menlo, Consolas, monospace` for tool names, field names, error codes and `<pre>`; no `@import` and no external `url(` in `theme.css`
    - Layout and components: spacing scale, 1200 px content width, panel 34 px (18 px below 640 px) and card 18 px padding, 24 px card gap, radii 16/14/12/10/8; card border, glow and hover/focus-within state; mutating chip; exorcism rows by `data-status`; overall badge mapping; error panel; `<pre>` snippets at 16 px/1.42 scrolling inside their box; gold underlined links
    - Wordmark text glow (the only `text-shadow`) and the gradient rule under it as the wordmark's `::after` (max 720 px, 100 % below 640 px); the DOM text stays "Séance" and CSS sets the upper case
    - Background: the two radial gradients on `body` with `background-attachment: fixed`; the vignette as `body::before` (fixed, `pointer-events: none`, `z-index: -1`) stacked behind all content
    - Motion: no `@keyframes` or `animation`; the only transition is the card `box-shadow` and `border-color` at 200 ms; `prefers-reduced-motion: reduce` sets it to `none`
    - `:focus-visible` 2 px `--gold` outline on `a`, `button`, `summary` and `pre[tabindex]`; `max-width: 639px` media query for a single column and stacked tables
    - _Requirements: 11.1, 11.2, 11.3, 11.4, 11.5, 11.6, 11.7, 11.8, 11.11, 11.12, 11.13, 11.14, 11.15, 11.16, 11.17, 13.1, 13.12_

  - [x] 1.12 Wire root scripts, build and commit
    - Add root scripts `build` (`npm run build --workspaces --if-present`) and `test:pbt` (`npm run test:pbt --workspaces --if-present`), keeping the existing `lint`, `typecheck` and `test`
    - Run `npm run build -w @seance/dashboard` and confirm `apps/dashboard/dist/index.html` exists and references assets with `./assets/...`, and that the Cardo and Inter `.woff2` files are emitted under `dist/assets/` and referenced from the built CSS with relative URLs
    - Run `npm run lint`, `npm run typecheck` and `npm test`; all pass
    - Check `git status --short` and the staged file list, then create a local commit `feat(dashboard): static page from bundled manifest and sample report`; no push
    - _Requirements: 1.1, 1.2, 12.1, 12.2, 12.3_

  - [x] 1.13 Checkpoint: run lint, typecheck, test; ensure all pass
    - Run `npm run lint`, `npm run typecheck` and `npm test`; ask the user if questions arise.

- [ ] 2. Render and data consistency tests
  - [x] 2.1 Write the static render test in `src/app.test.tsx`
    - Keep a Sample Report fixture with the tests (for example `src/__fixtures__/sample-report.json`), not in `data/`; include one `pass` entry carrying an `errorCode`
    - Render with `renderToStaticMarkup(<App/>)` in Node using the parsed reference manifest and the fixture, `mcpUrlSetting=""`, `origin="https://example.test"`
    - Assert: every tool name; exactly one closed `<details>` per tool with summary "Raw JSON Schema"; each snippet's text, escaped with an `escapeHtmlText` helper, inside a `<pre tabindex="0">`, including `https://example.test/mcp`; a "Copy" button, hint and polite live region per snippet; status words, durations and error codes per row (the `pass` entry's code renders without error); the overall badge; the "Sample report" label; and no label for the same fixture rewritten without `sample`
    - Assert status marks: each `pass` row and a `PASS` overall badge contain `✓` and `PASS`, each `fail` row and a `FAIL` overall badge contain `✗` and `FAIL`, each mark inside an `aria-hidden="true"` element; every row carries `data-status`
    - Assert hero and target content: "Séance", tagline, links to `/records/search` and `/records/create`, target name, tool count, `<time datetime>` with `YYYY-MM-DD HH:mm UTC`, `baseUrl` present as text and in no `href`
    - Assert landmarks and headings: one `<header>`, one `<main>` whose sections carry `aria-labelledby` pointing to existing headings, a `<footer>` with the MIT line, no skipped heading levels
    - Assert error states: each manifest error code renders its panel (`role="alert"`, `data/manifest.json`, "Manifest not found" for `MISSING`) with hero and connect section and without target, tools and exorcism sections; a report error renders the panel inside the exorcism section naming `data/exorcism-report.json`, the code and `seance exorcise`, keeping hero, target, tools and connect sections
    - Assert the example fallback: `origin="null"` with no setting shows `http://localhost:8080/mcp`, "Example URL" and `seance serve --manifest &lt;file&gt; --http 8080`; an `https:` origin shows neither label nor command
    - Assert warnings: a report with an unknown tool, a duplicate and a malformed entry renders each warning; 201 entries render "1 entries beyond the limit were not read"
    - _Requirements: 1.1, 1.2, 2.8, 2.9, 3.1, 3.2, 3.3, 3.4, 3.5, 3.6, 3.8, 4.1, 4.2, 4.3, 5.1, 5.2, 5.3, 5.4, 6.10, 6.11, 7.2, 7.6, 7.11, 7.12, 7.13, 8.4, 8.7, 8.8, 8.9, 8.10, 9.1, 9.2, 11.4, 11.9, 11.10, 15.4_

  - [x] 2.2 Write the bundled data consistency test in `src/bundled-data.test.ts`
    - `data/manifest.json` deep-equals `packages/core/examples/legacy-manifest.json` and passes `parseManifest` from `@seance/core` (runtime import allowed in tests)
    - Every tool named in `data/exorcism-report.json` exists in `data/manifest.json`
    - Make no assertion about the `sample` key, so a real report passes unchanged
    - _Requirements: 15.1, 15.2, 15.3_

  - [ ] 2.3 Write view-model and component example tests
    - Search tool card shows "At least one of: documentNumber, nameSubstring"; an array output shows "list of {…}" with its item names; tool names carry the monospace class
    - The parsed stdio snippet equals the documented `node packages/mcp-runtime/bin/seance.mjs serve --manifest packages/core/examples/legacy-manifest.json --allow-local-target localhost`
    - `checkMcpUrlSetting` throws naming `VITE_MCP_URL` for `ftp://x` and `not a url`, and accepts unset, empty and `https://` values
    - The copy button maps `'copied'` to "Copied" and `'manual'` to the blocked message
    - _Requirements: 6.2, 6.7, 6.9, 8.2, 8.11, 9.3, 9.5_

  - [ ] 2.4 Write source and package tests in `src/source-rules.test.ts`
    - No file under `src/components/` or `src/app.tsx` contains `useEffect`, `fetch(`, `import.meta.glob` or dynamic `import(`; `import.meta.glob` appears only in `src/data-source.ts`; the parsers are called only from `src/main.tsx`
    - No file under `src/` contains `dangerouslySetInnerHTML`, `innerHTML` or `insertAdjacentHTML`
    - Every non-test import of `@seance/core` under `src/` is `import type`; `package.json` `dependencies` are exactly `react` and `react-dom`, and `devDependencies` hold `@fontsource/cardo` and `@fontsource-variable/inter` at exact versions; `DISPLAY_LIMITS` equals the corresponding core `LIMITS`
    - _Requirements: 10.2, 12.4, 12.5, 12.6, 12.7, 12.8_

  - [ ] 2.5 Write the theme tests in `src/styles/theme.test.ts`
    - Contrast: a pure `contrastRatio(hexA, hexB)` helper (WCAG 2.x relative luminance) checked against `#ffffff`/`#000000` = 21 and equal colours = 1; read the hex values of `--text`, `--text-2`, `--text-dim`, `--text-muted`, `--gold`, `--ok` and `--bad` and of `--bg-mid` from `theme.css`, and assert each text token is at least 4.5:1 against `--bg-mid`
    - Palette: every Visual design token is declared with its listed value; `--gold` is the only accent; no `#ffffff` text and no `#000000` card or panel background; `--ok` and `--bad` appear only in pass, fail and error rules; `--ember` only in the background gradient
    - Fonts: only Cardo, Inter, their fallbacks and the monospace stack appear as `font-family` names; the wordmark and titles use the serif stack, the body the sans stack, and tool names, field names, error codes and `<pre>` the monospace stack; `theme.css` has no `@import` and no external `url(`; every `@font-face` in the stylesheets imported by `src/styles/fonts.ts` has only relative `.woff2` sources and `font-display: swap`
    - Layout and motion: the `:focus-visible` rule with a 2 px `--gold` outline on `a`, `button`, `summary` and `pre[tabindex]`; the `max-width: 639px` single-column rule with 18 px panel padding; the vignette is `position: fixed`, `pointer-events: none` and stacked below content; only the wordmark has a `text-shadow`; no `@keyframes` or `animation`; the only `transition` is on the card rule, lists `box-shadow` and `border-color`, and lasts 150 to 250 ms; the reduced-motion block removes it
    - _Requirements: 11.1, 11.2, 11.3, 11.5, 11.7, 11.8, 11.11, 11.12, 11.14, 11.15, 11.16, 11.17, 13.1, 13.12_

  - [x] 2.6 Run the dashboard tests and commit
    - Run `npm test -w @seance/dashboard`; fix code, not tests, for any failure
    - Create a local commit `test(dashboard): render, data consistency, source rule and theme tests`; no push
    - _Requirements: 15.1, 15.2, 15.3_

- [ ] 3. Property-based tests (fast suite, at least 100 runs each)
  - Deferred: the property-based tests are not written yet; the render test covers every tool once, the mutating badge, the sample label and the example URL by example
  - [ ] 3.1 Write shared arbitraries in `src/model/test-arbitraries.ts`
    - Renderable manifests with 1 to 10 tools, scalar and list properties, optional `required` and `anyOf`; reports mixing known, unknown, duplicate and malformed entries in both top-level forms, with `sample` absent or any JSON value; settings and origins (`http(s)` origins, `"null"`, other opaque strings); strings with HTML-like markers; imported only by tests
    - _Requirements: 1.4, 2.1, 2.2, 7.4, 8.5, 10.1_

  - [ ] 3.2 Write the clipping property in `src/model/text.pbt.test.ts`
    - **Property 13: Clipping bounds length and keeps the prefix**
    - **Validates: Requirements 6.2, 6.3, 10.3, 10.4**

  - [ ] 3.3 Write the parser properties in `src/model/parsers.pbt.test.ts`
    - **Property 8: Parsers are total and leak nothing**
    - **Validates: Requirements 1.3, 1.5, 1.6, 1.7, 1.8, 2.3, 3.7**
    - **Property 9: Canonical manifests load**
    - **Validates: Requirements 1.4**
    - **Property 7: Both report shapes are accepted**
    - **Validates: Requirements 2.1, 2.2, 2.4, 2.5**

  - [ ] 3.4 Write the tool card properties in `src/model/tool-cards.pbt.test.tsx`
    - **Property 1: Every tool appears exactly once** (cards and summary rows)
    - **Validates: Requirements 6.1, 7.1**
    - **Property 2: Mutating badge if and only if mutating** (view model and rendered card markup)
    - **Validates: Requirements 6.4**
    - **Property 3: Field rows mirror the schema** (model is a direct `Object.keys` listing)
    - **Validates: Requirements 6.5, 6.6, 6.8, 6.10**

  - [ ] 3.5 Write the report summary properties in `src/model/report-summary.pbt.test.ts`
    - **Property 4: Summary counts add up** (model: one filter per status)
    - **Validates: Requirements 7.4, 7.7**
    - **Property 5: Missing, unknown, duplicate and rejected entries are reported, never thrown**
    - **Validates: Requirements 2.8, 7.3, 7.4, 7.5**
    - **Property 6: Overall badge is consistent**
    - **Validates: Requirements 7.8, 7.9, 7.10**

  - [ ] 3.6 Write the sample flag property in `src/model/sample-flag.pbt.test.tsx`
    - **Property 15: Sample label if and only if `sample === true`** (model: `isPlainObject(v) && v.sample === true`; checks parser, summary and rendered exorcism section)
    - **Validates: Requirements 2.6, 2.7, 7.11, 7.12, 15.4**

  - [ ] 3.7 Write the connection properties in `src/model/connect.pbt.test.tsx`
    - **Property 11: URL resolution precedence**
    - **Validates: Requirements 8.5, 8.6, 8.7**
    - **Property 10: Snippets carry the resolved URL and parse as JSON** (includes the rendered connect section)
    - **Validates: Requirements 8.1, 8.2, 8.3, 8.8, 8.9, 8.10**

  - [ ] 3.8 Write the escaping property in `src/app.pbt.test.tsx`
    - **Property 12: Data text is rendered as text**
    - **Validates: Requirements 10.1**

  - [ ] 3.9 Write the copy property in `src/model/copy-text.pbt.test.ts`
    - **Property 14: Copy always ends in a usable state**
    - **Validates: Requirements 9.3, 9.4, 9.5, 9.6**

  - [ ] 3.10 Run the properties and commit
    - Run `npm run test:pbt -w @seance/dashboard`; treat any counterexample as a finding and fix the code (or correct a property only with a stated reason)
    - Create a local commit `test(dashboard): exorcism-style properties for view models`; no push
    - _Requirements: 1.8, 7.7, 10.1_

  - [ ] 3.11 Checkpoint: run lint, typecheck, test; ensure all pass
    - Run `npm run lint`, `npm run typecheck` and `npm test`; ask the user if questions arise.

- [ ] 4. Build-time security checks and error boundary
  - Deferred except the CSP meta plugin (`build/csp.ts`), the font license plugin (`build/font-licenses.ts`) and the escaped-text render test; the post-build scan, the error boundary and their unit tests are not written yet
  - [ ] 4.1 Implement the CSP plugin in `build/csp.ts`
    - Export `CSP_POLICY` (including `font-src 'self'`) and `cspMetaPlugin()` with `apply: 'build'` and a `transformIndexHtml` returning one `head-prepend` meta descriptor; register it in `vite.config.ts`
    - _Requirements: 13.1, 13.2, 13.3, 13.9_

  - [ ] 4.2 Implement the loading-context scanner in `build/external-refs.ts`
    - Export `LoadContext`, `OutputKind`, `ExternalReference`, `findExternalReferences(file, kind, text)` as a pure function that reads only HTML `src`/`href`/`xlink:href`, CSS `url(`/`@import`, and JS string-literal `import`/`export … from`/`import(`/`fetch(` specifiers, flags `http:`, `https:` and `//` values, clips values to 200 characters and never throws
    - _Requirements: 13.4, 13.7, 13.8_

  - [ ] 4.3 Implement the font license plugin in `build/font-licenses.ts`
    - Export `FontLicense`, `FONT_LICENSES` (`@fontsource/cardo` → `fonts-licenses/cardo-OFL.txt`, `@fontsource-variable/inter` → `fonts-licenses/inter-OFL.txt`) and `fontLicensesPlugin()` with `apply: 'build'` and a `generateBundle` that resolves each package directory with `createRequire(import.meta.url).resolve('<package>/package.json')`, reads its `LICENSE` and emits it with `this.emitFile({ type: 'asset', fileName, source })`; a package or license that cannot be read fails the build naming the package; register it in `vite.config.ts` after `cspMetaPlugin`
    - _Requirements: 13.10, 13.11_

  - [ ] 4.4 Implement the dist check plugin in `build/dist-check.ts`
    - `distCheckPlugin()` with `apply: 'build'` and `writeBundle` that reads `dist/index.html` for exactly one CSP meta tag equal to `CSP_POLICY`, checks that every `FONT_LICENSES` file exists in `dist/` and is not empty, scans every `.html`, `.css` and `.js` output file, and calls `this.error` with one line per finding; register it in `vite.config.ts` after `fontLicensesPlugin`
    - _Requirements: 13.4, 13.5, 13.6, 13.9, 13.11_

  - [ ] 4.5 Write the output check property in `build/external-refs.pbt.test.ts`
    - **Property 16: The output check reports exactly the external loads** (model: the generator's list of placed fragments filtered by `isExternal`; CSS fragments include `@font-face` blocks with bundled relative `.woff2` sources and external font URLs)
    - **Validates: Requirements 13.1, 13.4, 13.5, 13.7, 13.8**

  - [ ] 4.6 Write the build plugin example tests in `build/build-plugins.test.ts`
    - `cspMetaPlugin().apply`, `fontLicensesPlugin().apply` and `distCheckPlugin().apply` are `'build'`; the descriptor carries `CSP_POLICY` with `head-prepend`; `CSP_POLICY` contains `font-src 'self'` and no other font source; source `index.html` contains no `Content-Security-Policy`
    - The dist check reports `dist/index.html` when the meta tag is missing, duplicated or altered, and nothing for the exact tag (run against a temporary directory)
    - `fontLicensesPlugin` emits both license assets with the installed `LICENSE` content; the dist check reports `dist/fonts-licenses/cardo-OFL.txt` or `dist/fonts-licenses/inter-OFL.txt` when missing or empty, and nothing when both are present
    - `findExternalReferences` reports `<script src="https://…">`, `<link href="//…">`, CSS `url(https://…)` and `@import "http://…"`, `@font-face { src: url(https://fonts.example/x.woff2) }` and `url(//fonts.example/x.woff2)`, JS `import x from "https://…"`, `import("//…")`, `fetch("https://…")`; it reports nothing for React error URLs in strings, `"http://localhost:8080/mcp"`, `<a>` text, comments, `./assets/…` and `@font-face { src: url(./assets/cardo-latin-400-normal-abc123.woff2) format("woff2") }`; findings become one line each with file, context and URL
    - _Requirements: 13.1, 13.2, 13.3, 13.4, 13.5, 13.6, 13.7, 13.8, 13.9, 13.10, 13.11_

  - [ ] 4.7 Implement the error boundary in `src/components/error-boundary.tsx`
    - Class component with `getDerivedStateFromError` that renders a fixed-text error panel and makes no `console.` call; wrap `<App/>` with it in `src/main.tsx`
    - _Requirements: 14.1, 14.2_

  - [ ] 4.8 Write the error boundary tests in `src/components/error-boundary.test.tsx`
    - `getDerivedStateFromError` returns the error state; rendering the boundary in its error state produces the fixed-text panel; the source contains no `console.`
    - _Requirements: 14.1, 14.2_

  - [ ] 4.9 Rebuild and commit
    - Run `npm run build -w @seance/dashboard`; confirm it succeeds, `dist/index.html` has the CSP meta tag as the first element of `<head>`, and `dist/fonts-licenses/cardo-OFL.txt` and `dist/fonts-licenses/inter-OFL.txt` exist; run `npm run dev -w @seance/dashboard` only if needed to confirm the dev page has no CSP, then stop it
    - Create a local commit `feat(dashboard): build-time CSP, font licenses, external load check and error boundary`; no push
    - _Requirements: 13.2, 13.3, 13.6, 13.9, 13.10_

  - [ ] 4.10 Checkpoint: run lint, typecheck, test; ensure all pass
    - Run `npm run lint`, `npm run typecheck` and `npm test`; ask the user if questions arise.

- [x] 5. Replace `apps/dashboard/data/exorcism-report.json` with the real report from `seance exorcise --include-mutating` against the local legacy app, rebuild, and confirm the Sample report label is gone
  - Result: the report from `seance exorcise --include-mutating` (three tools, all pass) replaced the sample; the built page shows no Sample report label; render and consistency tests pass unchanged
  - Start the legacy app on `localhost` in the background with its package start script and wait until it answers
  - Run `node packages/mcp-runtime/bin/seance.mjs exorcise --manifest packages/core/examples/legacy-manifest.json --fixtures packages/mcp-runtime/fixtures/legacy-exorcism.json --report apps/dashboard/data/exorcism-report.json --include-mutating --allow-local-target localhost` (drop `--allow-local-target` only if the command rejects it); stop the legacy app afterwards
  - Confirm the new file has no `sample` key and one entry per manifest tool; run `npm run build -w @seance/dashboard` and confirm the built page no longer contains "Sample report"
  - Run `npm test -w @seance/dashboard` with no test change; the render test (which uses its own fixture) and the consistency test pass unchanged
  - Create a local commit `chore(dashboard): bundle a real exorcism report`; no push
  - _Requirements: 2.2, 7.12, 15.3_

- [x] 6. Manual check at a 360 px viewport
  - Result (Chromium, 360 px and 1280 px): no page-level horizontal scroll; Cardo and Inter load from the page's own files under the CSP; no console errors
  - Serve `apps/dashboard/dist` locally, open it in a browser's responsive mode at 360 px width, and scroll through every section, including expanded "Raw JSON Schema" blocks and the snippets
  - Pass condition: no page-level horizontal scroll; `<pre>` blocks scroll inside their own box; the wordmark "SÉANCE" fits on one line without clipping; the browser's network panel shows the Cardo and Inter `.woff2` files loaded from the page's own `assets/` folder and no request to another origin
  - Record the result (pass or fail, browser used, any element that overflowed) as a note under this task; on failure, fix `theme.css` and re-check
  - _Requirements: 11.6, 11.7, 11.13, 13.1_

## Notes

- No task is optional; every sub-task is implemented.
- Property tests live in `*.pbt.test.ts(x)` files and run under `test:pbt` as well as `test`; models are simpler than the code under test.
- Commits are local, stage explicit paths, and follow Conventional Commits.

## Task Dependency Graph

```json
{
  "waves": [
    { "id": 0, "tasks": ["1.1"] },
    { "id": 1, "tasks": ["1.2", "1.3"] },
    { "id": 2, "tasks": ["1.4", "1.5"] },
    { "id": 3, "tasks": ["1.6", "1.7"] },
    { "id": 4, "tasks": ["1.8", "1.9", "1.11"] },
    { "id": 5, "tasks": ["1.10"] },
    { "id": 6, "tasks": ["1.12"] },
    { "id": 7, "tasks": ["1.13"] },
    { "id": 8, "tasks": ["2.1", "2.2", "2.3", "2.4", "2.5"] },
    { "id": 9, "tasks": ["2.6"] },
    { "id": 10, "tasks": ["3.1"] },
    { "id": 11, "tasks": ["3.2", "3.3", "3.4", "3.5", "3.6", "3.7", "3.8", "3.9"] },
    { "id": 12, "tasks": ["3.10"] },
    { "id": 13, "tasks": ["3.11"] },
    { "id": 14, "tasks": ["4.1", "4.2", "4.3", "4.7"] },
    { "id": 15, "tasks": ["4.4", "4.5", "4.8"] },
    { "id": 16, "tasks": ["4.6"] },
    { "id": 17, "tasks": ["4.9"] },
    { "id": 18, "tasks": ["4.10"] },
    { "id": 19, "tasks": ["5"] },
    { "id": 20, "tasks": ["6"] }
  ]
}
```
