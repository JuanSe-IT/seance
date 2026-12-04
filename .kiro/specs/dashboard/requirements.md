# Requirements Document

## Introduction

The Dashboard (`@seance/dashboard`) is a single static web page that presents one resurrected legacy app. A visitor learns which app was scanned, which MCP tools it now offers, whether those tools passed their exorcism tests, and how to connect an AI agent to them.

The Dashboard bundles two JSON files at build time: a Spirit Manifest and an Exorcism Report. It has no backend of its own. Its output is a folder of static files that another process serves.

### Out of scope

The Dashboard does not edit manifests, run or stream a live scan, run exorcism tests, keep a history of scans or reports, manage accounts or logins, or draw charts.

## Glossary

- **Dashboard**: the `@seance/dashboard` package in `apps/dashboard`: its build configuration, its build-time checks and the Built Page it produces.
- **Built Page**: the static output of the production build in `apps/dashboard/dist`, with `index.html` as its entry file.
- **Development Page**: the page served by the Vite development server (`npm run dev`) for local development; it is never deployed.
- **Spirit Manifest**: the typed contract describing a legacy app's tools, as defined by `@seance/core`; the Dashboard reads its copy from `apps/dashboard/data/manifest.json`.
- **Canonical Manifest Text**: a Spirit Manifest serialized as JSON with sorted object keys, as written by `@seance/core`.
- **Reference Manifest**: the file `packages/core/examples/legacy-manifest.json`.
- **Tool**: one entry of the Spirit Manifest's `tools` array, with a name, a description, a `mutating` flag, an input schema and an output schema.
- **Mutating Tool**: a Tool whose `mutating` field is `true`.
- **Exorcism Report**: the JSON file of exorcism test results the Dashboard reads from `apps/dashboard/data/exorcism-report.json`, such as a report written by `seance exorcise` or a Sample Report.
- **Runtime Report Format**: the format `seance exorcise` writes: a JSON object with the single key `entries`, entries sorted by tool name, `errorCode` present only on entries whose `result` is `fail`, and no `sample` key.
- **Report Entry**: one result in the Exorcism Report, with the fields `tool` (non-empty string), `result` (`pass`, `fail` or `skipped`), `durationMs` (finite number greater than or equal to 0) and optional `errorCode` (string).
- **Sample Report**: an Exorcism Report whose top level is a JSON object with the key `sample` set to the boolean `true`.
- **Data File**: the Spirit Manifest file or the Exorcism Report file.
- **Error Panel**: a block of the page with `role="alert"` that names a Data File, its error code and a fixed explanation.
- **Error Code**: one of `MISSING`, `TOO_LARGE`, `INVALID_JSON`, `INVALID_SHAPE`.
- **Shape Guard**: the check of the fields of the Spirit Manifest that the Dashboard displays: `manifestVersion` equal to `"1"`; string `generatedAt`, `target.name` and `target.baseUrl`; a non-empty `tools` array; per Tool a string `name`, string `description`, boolean `mutating`, and input and output schemas whose `properties` map names to objects with a string `type`, with `required` (when present) an array of strings.
- **Warning**: a line in the exorcism section describing a Report Entry that was not counted.
- **MCP Endpoint**: the Streamable HTTP URL that an MCP client uses to reach the Séance runtime.
- **MCP URL Setting**: the build-time environment variable `VITE_MCP_URL`.
- **Page Origin**: the value of `window.location.origin` in the browser; it is `"null"` or another opaque value when the page is opened from disk.
- **Example URL**: the fixed MCP Endpoint `http://localhost:8080/mcp`, used when no other MCP Endpoint is available.
- **Serve Command**: the fixed text `seance serve --manifest <file> --http 8080`.
- **Client Snippet**: a JSON configuration text for an MCP client, either the HTTP snippet or the stdio snippet.
- **Content Security Policy**: the policy string `default-src 'self'; style-src 'self'; script-src 'self'; font-src 'self'; img-src 'self' data:; connect-src 'none'; object-src 'none'; base-uri 'none'`.
- **Bundled Font**: one of the two font families shipped inside the Built Page as `.woff2` files: Cardo (weight 400) and Inter (variable, weights 100 to 900).
- **Font License File**: the SIL Open Font License 1.1 text of a Bundled Font, shipped in the Built Page as `fonts-licenses/cardo-OFL.txt` or `fonts-licenses/inter-OFL.txt`.
- **Accent Color**: the single accent of the theme, the gold `#d9a441`, used for kickers, links, the focus outline, the "mutating" badge and card borders.
- **Status Colors**: the green `#8fc7a8`, used only for the `pass` status, and the rust `#d0705a`, used only for the `fail` status and error states.
- **Text Tokens**: the theme's text colors `--text`, `--text-2`, `--text-dim`, `--text-muted`, `--gold`, `--ok` and `--bad`.
- **Card Background**: the solid color `--bg-mid` (`#120d18`) behind cards and panels, against which text contrast is measured.
- **Wordmark**: the page title "Séance" in the hero, displayed in upper case.
- **Loading Context**: a place in a built file that makes the browser load a resource: an HTML `src`, `href` or `xlink:href` attribute; a CSS `url(...)` or `@import`; a JS string-literal specifier of `import`, `export … from`, `import(...)` or `fetch(...)`.
- **External Reference**: a value in a Loading Context that starts, after trimming and ignoring case, with `http:`, `https:` or `//`.
- **Display Limits**: the length caps applied to displayed text: 64 characters for tool names, 1000 for descriptions, 200 for other text, 64 for error codes, 1 MiB per Data File and 200 Report Entries.

## Requirements

### Requirement 1: Bundled data files

**User Story:** As a visitor, I want the page to show the scanned app's data without any request at view time, so that the page works from any static host or from disk.

#### Acceptance Criteria

1. WHEN the Dashboard is built, THE Dashboard SHALL embed the text of `apps/dashboard/data/manifest.json` in the Built Page.
2. WHEN the Dashboard is built, THE Dashboard SHALL embed the text of `apps/dashboard/data/exorcism-report.json` in the Built Page.
3. IF a Data File is absent at build time, THEN THE Dashboard SHALL complete the build and treat that Data File as `MISSING` at run time.
4. WHEN the embedded Spirit Manifest text is Canonical Manifest Text that passes the Shape Guard, THE Dashboard SHALL load a manifest value deep-equal to the serialized manifest.
5. IF a Data File is larger than 1 MiB, THEN THE Dashboard SHALL treat that Data File as `TOO_LARGE`.
6. IF a Data File is not valid JSON, THEN THE Dashboard SHALL treat that Data File as `INVALID_JSON`.
7. IF the Spirit Manifest is valid JSON that fails the Shape Guard, THEN THE Dashboard SHALL treat the Spirit Manifest as `INVALID_SHAPE`.
8. WHEN the Dashboard reads any Data File text, THE Dashboard SHALL produce either a loaded value or one Error Code without raising an exception.

### Requirement 2: Exorcism Report formats

**User Story:** As a maintainer, I want the page to accept the report formats the runtime writes, so that a real report can replace the sample without code changes.

#### Acceptance Criteria

1. WHEN the Exorcism Report top level is a JSON array, THE Dashboard SHALL read each element of the array as a candidate Report Entry.
2. WHEN the Exorcism Report top level is a JSON object with an `entries` array, including a report in the Runtime Report Format, THE Dashboard SHALL read each element of `entries` as a candidate Report Entry.
3. IF the Exorcism Report top level is neither an array nor an object with an `entries` array, THEN THE Dashboard SHALL treat the Exorcism Report as `INVALID_SHAPE`.
4. THE Dashboard SHALL ignore every top-level key of the Exorcism Report other than `entries` and `sample`.
5. THE Dashboard SHALL ignore every key of a Report Entry other than `tool`, `result`, `durationMs` and `errorCode`.
6. WHEN the Exorcism Report top level is an object whose `sample` value is the boolean `true`, THE Dashboard SHALL treat the Exorcism Report as a Sample Report.
7. IF the Exorcism Report top level is an array, or an object whose `sample` key is absent or holds any value other than the boolean `true`, THEN THE Dashboard SHALL treat the Exorcism Report as not a Sample Report.
8. IF a candidate Report Entry violates a Report Entry field rule, THEN THE Dashboard SHALL skip that entry and add a Warning naming the entry's position and the first violated rule.
9. IF the Exorcism Report holds more than 200 candidate Report Entries, THEN THE Dashboard SHALL read the first 200 and add one Warning stating how many entries were not read.

### Requirement 3: Error states

**User Story:** As a visitor, I want a readable message when a data file is missing or broken, so that I see what to fix instead of a blank page.

#### Acceptance Criteria

1. IF the Spirit Manifest is `MISSING`, THEN THE Dashboard SHALL display an Error Panel titled "Manifest not found" that names `data/manifest.json`.
2. IF the Spirit Manifest is `TOO_LARGE`, `INVALID_JSON` or `INVALID_SHAPE`, THEN THE Dashboard SHALL display an Error Panel naming `data/manifest.json` and the Error Code.
3. WHILE the Spirit Manifest Error Panel is displayed, THE Dashboard SHALL display the hero and the connect section.
4. WHILE the Spirit Manifest Error Panel is displayed, THE Dashboard SHALL omit the target, tools and exorcism sections.
5. IF the Exorcism Report has an Error Code, THEN THE Dashboard SHALL display, inside the exorcism section, an Error Panel naming `data/exorcism-report.json`, the Error Code and the command `seance exorcise`.
6. WHILE the Exorcism Report Error Panel is displayed and the Spirit Manifest is loaded, THE Dashboard SHALL display the hero, target, tools and connect sections.
7. THE Dashboard SHALL compose every Error Panel message from a fixed text per Error Code that contains no text from the Data File.
8. THE Dashboard SHALL mark every Error Panel with `role="alert"`.

### Requirement 4: Hero

**User Story:** As a visitor, I want to see at once what Séance is and reach the legacy app, so that I understand the demo in seconds.

#### Acceptance Criteria

1. THE Dashboard SHALL display the title "Séance" and the tagline "Legacy web apps with no API become verified MCP tools".
2. THE Dashboard SHALL display a link labelled "Try the legacy app" with the target `/records/search`.
3. THE Dashboard SHALL display a link with the target `/records/create`.

### Requirement 5: Resurrected app summary

**User Story:** As a visitor, I want a summary of the scanned app, so that I know what was resurrected and when.

#### Acceptance Criteria

1. WHILE the Spirit Manifest is loaded, THE Dashboard SHALL display the Spirit Manifest's `target.name`.
2. WHILE the Spirit Manifest is loaded, THE Dashboard SHALL display the Spirit Manifest's `target.baseUrl` as text that is not a link.
3. WHILE the Spirit Manifest is loaded, THE Dashboard SHALL display the number of Tools in the Spirit Manifest.
4. WHILE the Spirit Manifest is loaded, THE Dashboard SHALL display `generatedAt` formatted as `YYYY-MM-DD HH:mm UTC` inside a `<time>` element whose `datetime` attribute holds the original `generatedAt` value.

### Requirement 6: Tool cards

**User Story:** As an agent developer, I want each discovered tool described with its inputs and outputs, so that I know what an agent can call and what it gets back.

#### Acceptance Criteria

1. WHILE the Spirit Manifest is loaded, THE Dashboard SHALL display exactly one tool card per Tool, in Spirit Manifest order.
2. THE Dashboard SHALL display each Tool name in a monospace font, clipped to the tool-name Display Limit.
3. THE Dashboard SHALL display each Tool description, clipped to the description Display Limit.
4. THE Dashboard SHALL display a "mutating" badge on a tool card exactly when the Tool is a Mutating Tool.
5. THE Dashboard SHALL display one input row per key of the Tool's input schema `properties`, showing the key name and its type.
6. THE Dashboard SHALL mark an input row as required exactly when its name appears in the input schema's `required` list.
7. WHERE a Tool's input schema has an `anyOf` list, THE Dashboard SHALL display the note "At least one of: " followed by the names required by the `anyOf` alternatives, separated by commas.
8. THE Dashboard SHALL display one output row per key of the Tool's output schema `properties`, showing the key name, its type and whether the name appears in the output schema's `required` list.
9. WHEN a schema property has type `array`, THE Dashboard SHALL display its type as "list of {" followed by the item property names separated by commas and "}".
10. THE Dashboard SHALL include, per tool card, one closed native `<details>` element with the summary "Raw JSON Schema" whose `<pre>` content is the Tool's input and output schemas as pretty-printed JSON, present in the initial page markup.
11. THE Dashboard SHALL use the `<details>` element only for raw schemas, so that the page holds exactly one `<details>` element per Tool.

### Requirement 7: Exorcism results

**User Story:** As a reviewer, I want to see which tools passed their exorcism tests, so that I can trust the generated MCP server.

#### Acceptance Criteria

1. WHILE the Spirit Manifest and the Exorcism Report are loaded, THE Dashboard SHALL display exactly one result row per Tool, in Spirit Manifest order.
2. WHEN a Tool has a Report Entry, THE Dashboard SHALL display the entry's result as the word `PASS`, `FAIL` or `SKIPPED`, the entry's duration, and the entry's error code when present, for any result value.
3. IF a Tool has no Report Entry, THEN THE Dashboard SHALL display the status `NOT RUN` for that Tool.
4. IF a Report Entry names a tool that is not in the Spirit Manifest, THEN THE Dashboard SHALL add one Warning containing the clipped tool name and exclude the entry from all counts.
5. IF more than one Report Entry names the same Tool, THEN THE Dashboard SHALL use the first entry for that Tool and add one Warning for each later entry.
6. THE Dashboard SHALL display every Warning in the exorcism section.
7. THE Dashboard SHALL display the number of rows with each status `pass`, `fail`, `skipped` and `not-run`, with the four numbers summing to the number of Tools.
8. IF at least one row has status `fail`, THEN THE Dashboard SHALL display the overall badge `FAIL`.
9. WHEN every row has status `pass`, THE Dashboard SHALL display the overall badge `PASS`.
10. WHEN no row has status `fail` and at least one row has a status other than `pass`, THE Dashboard SHALL display the overall badge `PARTIAL`.
11. WHILE the Exorcism Report is a Sample Report, THE Dashboard SHALL display the label "Sample report" in the exorcism section.
12. WHILE the Exorcism Report is not a Sample Report, THE Dashboard SHALL omit the "Sample report" label.
13. THE Dashboard SHALL display the mark `✓` before the word `PASS` and the mark `✗` before the word `FAIL`, in result rows and in the overall badge, with the mark hidden from assistive technology so that the status word alone is announced.

### Requirement 8: Connect your agent

**User Story:** As an agent developer, I want ready-to-paste MCP client configuration, so that I can connect my agent to the resurrected app.

#### Acceptance Criteria

1. THE Dashboard SHALL display an HTTP Client Snippet whose `mcpServers.seance.url` value is the MCP Endpoint.
2. THE Dashboard SHALL display a stdio Client Snippet whose `mcpServers.seance` entry runs `node` with the arguments `packages/mcp-runtime/bin/seance.mjs`, `serve`, `--manifest`, `packages/core/examples/legacy-manifest.json`, `--allow-local-target` and `localhost`.
3. THE Dashboard SHALL produce each Client Snippet as text that parses as JSON.
4. THE Dashboard SHALL display, next to each Client Snippet, a hint sentence stating where to paste it; the stdio hint states that the command runs from the repository root with the legacy app running on `localhost`.
5. WHERE the MCP URL Setting, after trimming, is an `http:` or `https:` URL, THE Dashboard SHALL use the trimmed MCP URL Setting as the MCP Endpoint.
6. WHEN the MCP URL Setting is unset, empty or not an `http:` or `https:` URL, and the Page Origin is an `http:` or `https:` origin, THE Dashboard SHALL use the Page Origin followed by `/mcp` as the MCP Endpoint.
7. WHEN the MCP URL Setting is unset, empty or not an `http:` or `https:` URL, and the Page Origin is `"null"` or another opaque value, THE Dashboard SHALL use the Example URL `http://localhost:8080/mcp` as the MCP Endpoint.
8. WHILE the MCP Endpoint is the Example URL, THE Dashboard SHALL display the label "Example URL" next to the HTTP Client Snippet.
9. WHILE the MCP Endpoint is the Example URL, THE Dashboard SHALL display the Serve Command `seance serve --manifest <file> --http 8080` next to the HTTP Client Snippet.
10. WHILE the MCP Endpoint is not the Example URL, THE Dashboard SHALL omit the "Example URL" label and the Serve Command.
11. IF the MCP URL Setting is set to a non-empty value that is not an `http:` or `https:` URL, THEN THE Dashboard SHALL fail the build with a message naming `VITE_MCP_URL`.

### Requirement 9: Copy snippets

**User Story:** As an agent developer, I want to copy a snippet with one click, and still copy it when the browser blocks clipboard access, so that connecting never dead-ends.

#### Acceptance Criteria

1. THE Dashboard SHALL display a "Copy" button for each Client Snippet.
2. THE Dashboard SHALL display the full text of each Client Snippet in a focusable `<pre>` element or a read-only `<textarea>` present in the initial page markup.
3. WHEN the visitor activates a "Copy" button and the clipboard write succeeds, THE Dashboard SHALL announce "Copied" in a polite live region.
4. IF the clipboard is unavailable or the clipboard write fails, THEN THE Dashboard SHALL select the Client Snippet text.
5. IF the clipboard is unavailable or the clipboard write fails, THEN THE Dashboard SHALL announce "Copy blocked. Text selected, press Ctrl+C (Cmd+C on Mac)." in a polite live region.
6. IF the text selection also fails, THEN THE Dashboard SHALL complete the copy action without an unhandled error and keep the Client Snippet text visible and selectable.

### Requirement 10: Data rendered as text

**User Story:** As a security reviewer, I want every value from the data files shown as plain text, so that a hostile file cannot inject markup or links.

#### Acceptance Criteria

1. THE Dashboard SHALL insert every string derived from a Data File into the page as escaped text content or an escaped attribute value.
2. THE Dashboard SHALL render page content without `dangerouslySetInnerHTML`, `innerHTML` or `insertAdjacentHTML`.
3. WHEN a displayed string is longer than its Display Limit, THE Dashboard SHALL display the first characters up to one less than the limit followed by `…`, without splitting a surrogate pair.
4. WHEN a displayed string is within its Display Limit, THE Dashboard SHALL display the string unchanged.

### Requirement 11: Theme and accessibility

**User Story:** As a visitor using a keyboard, screen reader, small screen or reduced-motion setting, I want the page to stay readable and operable, so that everyone can follow the demo.

#### Acceptance Criteria

1. THE Dashboard SHALL use a dark background, warm neutral text colors and exactly one Accent Color, the gold `#d9a441`.
2. THE Dashboard SHALL display tool names, field names, error codes and JSON in the system monospace font stack `ui-monospace, "Cascadia Mono", "DejaVu Sans Mono", Menlo, Consolas, monospace`.
3. THE Dashboard SHALL give every Text Token a WCAG contrast ratio of at least 4.5:1 against the Card Background.
4. THE Dashboard SHALL convey each status by a word and a badge style in addition to color.
5. WHEN a link, button, `<summary>` or focusable `<pre>` receives keyboard focus, THE Dashboard SHALL display a 2 px outline in the accent color.
6. WHILE the viewport is 360 px wide, THE Dashboard SHALL display all content without page-level horizontal scrolling.
7. WHILE the viewport is narrower than 640 px, THE Dashboard SHALL display the sections in a single column.
8. WHILE the visitor's system requests reduced motion, THE Dashboard SHALL disable all animations and transitions.
9. THE Dashboard SHALL structure the page with a `<header>`, a `<main>` containing one `<section aria-labelledby>` per section, and a `<footer>` containing the MIT license line.
10. THE Dashboard SHALL order headings from `h1` to `h2` to `h3` without skipping a level.
11. THE Dashboard SHALL use the Status Colors only for the `pass` and `fail` statuses and error states, and only next to the status word or error text, so that color is never the only signal.
12. THE Dashboard SHALL use no pure white (`#ffffff`) text color and no pure black (`#000000`) card or panel background.
13. THE Dashboard SHALL display the Wordmark in upper case in Cardo 400 at a size that fits within a 360 px viewport without wrapping or clipping.
14. THE Dashboard SHALL display section and card titles in Cardo 400 and body text, kickers, the tagline and badges in Inter.
15. THE Dashboard SHALL draw the background vignette behind all page content, so that it never lies between text and the Card Background.
16. THE Dashboard SHALL display no animation, and SHALL limit transitions to the glow and border of cards on hover and focus, lasting between 150 ms and 250 ms.
17. THE Dashboard SHALL display no third-party logo or clip-art and SHALL use no font family other than the two Bundled Fonts and the system monospace stack.

### Requirement 12: Static build and packaging

**User Story:** As an operator, I want the dashboard to be a folder of static files with a minimal dependency footprint, so that any process can serve it in the single container.

#### Acceptance Criteria

1. WHEN `npm run build -w @seance/dashboard` runs, THE Dashboard SHALL write the Built Page to `apps/dashboard/dist`.
2. THE Dashboard SHALL reference every asset of the Built Page with a path relative to the base `./`.
3. THE Dashboard SHALL ship only static files in `apps/dashboard/dist`, with no server code.
4. THE Dashboard SHALL import from `@seance/core` only with type-only imports outside test files.
5. THE Dashboard SHALL limit its runtime dependencies to `react` and `react-dom`.
6. THE Dashboard SHALL read and parse the Data Files only in the entry module `src/main.tsx`, and render the page as a function of the parsed results without effects, `fetch` calls, dynamic imports or timers.
7. THE Dashboard SHALL keep each Display Limit equal to the corresponding limit exported by `@seance/core`.
8. THE Dashboard SHALL declare the Bundled Font packages as development dependencies, so that the font files are part of the Built Page and the runtime dependencies stay limited to `react` and `react-dom`.

### Requirement 13: No external resources and Content Security Policy

**User Story:** As a security reviewer, I want the built page to load nothing from other origins and to carry a strict policy, so that the page cannot leak visits or run foreign code.

#### Acceptance Criteria

1. THE Dashboard SHALL load fonts only from the Bundled Font files of the Built Page and the system font stacks, and SHALL reference no external font, font service, script, stylesheet, image or tracker.
2. WHEN the Dashboard is built, THE Dashboard SHALL insert exactly one `<meta http-equiv="Content-Security-Policy">` tag whose content is the Content Security Policy, as the first element of the Built Page's `<head>`.
3. THE Dashboard SHALL serve the Development Page without a Content Security Policy meta tag.
4. WHEN the build has written its output, THE Dashboard SHALL scan the Loading Contexts of every `.html`, `.css` and `.js` file of the Built Page for External References.
5. IF the scan finds an External Reference, THEN THE Dashboard SHALL fail the build with one line per finding naming the file, the Loading Context and the URL.
6. IF `dist/index.html` does not contain exactly one Content Security Policy meta tag equal to the Content Security Policy, THEN THE Dashboard SHALL fail the build with a message naming `dist/index.html`.
7. THE Dashboard SHALL report no finding for a URL that appears outside a Loading Context, including string literals, text content, comments and other attributes.
8. THE Dashboard SHALL report no finding for relative, root-relative, `data:` and fragment values in a Loading Context.
9. WHILE the Development Page is served, THE Dashboard SHALL skip the Content Security Policy insertion and the output scan.
10. WHEN the Dashboard is built, THE Dashboard SHALL write one Font License File per Bundled Font to `dist/fonts-licenses/`, copied from the font's package.
11. IF a Font License File is missing or empty in the Built Page, THEN THE Dashboard SHALL fail the build with a message naming the missing file.
12. THE Dashboard SHALL declare every `@font-face` source as a relative URL to a bundled `.woff2` file with `font-display: swap`.

### Requirement 14: Error boundary

**User Story:** As a visitor, I want a message instead of a blank page if the page breaks, so that I know something went wrong.

#### Acceptance Criteria

1. IF a component raises an exception while the page renders in the browser, THEN THE Dashboard SHALL display an error panel with fixed text.
2. IF a component raises an exception while the page renders in the browser, THEN THE Dashboard SHALL log neither the exception message nor any Data File content.

### Requirement 15: Bundled data consistency

**User Story:** As a maintainer, I want the bundled data checked against the reference manifest, so that the page never shows stale or mismatched tools.

#### Acceptance Criteria

1. THE Dashboard SHALL ship a `data/manifest.json` deep-equal to the Reference Manifest.
2. THE Dashboard SHALL ship a `data/manifest.json` that passes `parseManifest` from `@seance/core`.
3. THE Dashboard SHALL ship a `data/exorcism-report.json` in which every Report Entry names a Tool of `data/manifest.json`.
4. IF `exorcism-report.json` is a Sample Report, THEN THE Dashboard SHALL display the "Sample report" label.
