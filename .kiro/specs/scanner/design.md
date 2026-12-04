# Design Document: scanner ("summon")

## Overview

The scanner opens a legacy web application in Chromium, finds its forms, submits each one once with synthetic values, reads the page it lands on, and compiles what it saw into a Spirit Manifest. It works in two phases with a hard boundary between them:

1. **Observe** (browser): crawl, snapshot pages, choose verified locators, submit forms. The result is an `Observation`, plain data with no browser handles.
2. **Compile** (pure): turn the `Observation` into tools, schemas, steps and names, then serialize with `serializeManifest` and validate with `parseManifest`.

Every rule that decides what the manifest says lives in the compile phase, where it is a pure function that property-based tests can check thousands of times without a browser. The observe phase only records facts and verifies locators against the live page.

```mermaid
flowchart LR
  Opts[ScanOptions] --> Policy[target-policy: validate, resolve, pin]
  Policy --> Proxy[egress-proxy: loopback, pinned address]
  Proxy --> Browser[Chromium: JS off, all traffic via proxy]
  Browser --> Crawl[crawler: visit pages, submit forms]
  Crawl --> Obs[(Observation)]
  Obs --> Compile[compile: pure]
  Compile --> Core["serializeManifest + parseManifest (@seance/core)"]
  Core --> Result[ScanResult]
```

## Design Decisions

| Question | Decision | Why |
|---|---|---|
| How does the scanner learn what a form returns? | It submits the form once with synthetic values (`submitForms: true`, no default). | The output schema and the result address exist only after a submission. Making the caller choose keeps the data change visible. |
| How are two forms recognized as one two-step flow? | A Submission that lands on a page whose only form has no fillable fields (hidden fields and a submit button) has reached a Confirmation page; the scanner clicks through up to three of them. | The structure is visible on the page, so no heuristics about wording are needed. |
| How is the confirmation step represented? | `click` (submit), `waitForUrl` (the confirmation page's template), `click` (the confirmation button), then the final wait and extract, all in one tool. | Matches the manifest contract; the agent calls one tool for one task. |
| What if labels are duplicated? | Each candidate locator is counted on the live page; only a candidate that matches exactly one element is used, trying a substring match before an exact one, and an id or name selector last. | The runtime fails on more than one match, so uniqueness must be proven, not assumed. |
| How is the crawl bounded? | Page, depth, submission, time, page-size and transfer limits, plus a filter for destructive links. | A scan always ends, and never clicks "delete" or "logout" through a GET link. |
| What if no name can be derived? | A fallback built from a verb and the path words; the scan never fails for naming. | Names must exist and be deterministic; an agent can still read the description. |
| How is egress controlled? | A local HTTP proxy pinned to one resolved address checks every request, including each redirect hop. | Playwright route handlers do not see redirect hops, and Chromium resolves names itself; a proxy covers both. |
| Does page JavaScript run? | No. The browser context disables JavaScript. | Legacy server-rendered pages work without it, page scripts cannot act during a scan, and results do not depend on timing. |
| Where does the scanner live? | `@seance/core/scanner`, a second entry point of the package. | The main entry point stays pure, so the dashboard can bundle manifest validation without Node or Playwright. |
| What type do extracted values have? | Always `string`. | A column that looks numeric for one record may not for the next; strings never fail conversion. |

## Architecture

### Module layout

```
packages/core/src/scanner/
├── index.ts               # public API of @seance/core/scanner
├── types.ts               # ScanOptions, ScanResult, ScanEvent, ScanWarning, limits
├── errors.ts              # ScanError and codes
├── text.ts                # normalize, words, camelCase, CSS escaping, redaction
├── address.ts             # IPv4/IPv6 parsing and classification            (pure)
├── target-policy.ts       # Start URL validation, resolution, pinning       (pure, resolver injected)
├── vocabulary.ts          # verbs, read verbs, destructive and stop words   (pure)
├── links.ts               # which links to follow                           (pure)
├── probe-values.ts        # synthetic values per field                      (pure)
├── observation.ts         # Observation data model                          (types)
├── compile/
│   ├── naming.ts          # tool and property names, mutating guess         (pure)
│   ├── input-schema.ts    # field -> scalar property                        (pure)
│   ├── templates.ts       # concrete address -> path template               (pure)
│   ├── tool.ts            # one form + submission -> one tool               (pure)
│   └── compile.ts         # Observation -> manifest + warnings              (pure)
├── egress-proxy.ts        # loopback proxy, pinned address, byte limits     (node:http, node:net)
├── browser.ts             # Chromium launch and context options             (playwright)
├── locators.ts            # toLocator, verified candidate choice            (playwright)
├── snapshot.ts            # in-page DOM reading                             (playwright)
├── submit.ts              # one Submission with confirmations               (playwright)
├── crawler.ts             # visit queue, submission queue, limits           (playwright)
├── scan.ts                # scan(): policy -> proxy -> browser -> crawl -> compile
└── cli.ts                 # summon command
```
Only `browser.ts`, `locators.ts`, `snapshot.ts`, `observe.ts`, `submit.ts`, `crawler.ts` and `scan.ts` import Playwright. `cli-args.ts` (argument parsing) is pure and tested without a browser. Tests sit next to the code; tests that start Chromium are named `*.integration.test.ts`.

### Public API

```typescript
export interface ScanOptions {
  startUrl: string;
  policy: { allowedOrigins: readonly string[]; allowPublicHosts?: boolean };
  submitForms: boolean;                 // required: submitting changes data in the target
  generatedAt?: string;                 // canonical UTC instant; otherwise clock()
  clock?: () => Date;
  probeId?: string;                     // 6 to 12 letters; random by default
  targetName?: string;
  limits?: Partial<ScanLimits>;
  onProgress?: (event: ScanEvent) => void;
  signal?: AbortSignal;
  resolveHost?: (host: string) => Promise<string[]>;   // defaults to dns.lookup(host, { all: true })
  chromiumSandbox?: boolean;            // default true
}

export interface ScanResult {
  manifest: SpiritManifest;
  json: string;                         // serializeManifest(manifest)
  warnings: ScanWarning[];
  stats: { pages: number; forms: number; submissions: number; tools: number };
}

export interface Scanner { scan(options: ScanOptions): Promise<ScanResult> }
export const scanner: Scanner;
export function scan(options: ScanOptions): Promise<ScanResult>;
export function toLocator(page: Page, target: Target): Locator;
export function classifyAddress(address: string): AddressClass;
```

`toLocator` and `classifyAddress` are exported so the runtime can resolve targets and classify hosts exactly as the scanner does.

### Limits

| Limit | Default | Bound |
|---|---|---|
| `maxPages` | 30 | 1 to 200 |
| `maxDepth` | 4 | 0 to 10 |
| `maxSubmissions` | 20 | 0 to 100 |
| `maxConfirmations` | 3 | 0 to 5 |
| `actionTimeoutMs` | 10 000 | 1 000 to 60 000 |
| `scanTimeoutMs` | 120 000 | 5 000 to 600 000 |
| `maxPageBytes` | 2 MiB | |
| `maxResponseBytes` | 5 MiB | |
| `maxTransferBytes` | 50 MiB | |

Options outside their bounds fail with `OPTIONS_INVALID` before anything starts.

## Security

### Target policy (`target-policy.ts`)

1. Parse the Start URL with the WHATWG URL parser, which also normalizes numeric IPv4 forms (`0x7f.1`, `2130706433`). Reject a non-`http:`/`https:` scheme or user-info with `TARGET_INVALID`.
2. Resolve the host with the injected resolver (an IP literal resolves to itself). No addresses, or a resolver error, is `TARGET_NOT_ALLOWED`.
3. Classify each address (`address.ts`):

| Class | IPv4 | IPv6 |
|---|---|---|
| unspecified | `0.0.0.0/8` | `::` |
| loopback | `127.0.0.0/8` | `::1` |
| private | `10/8`, `172.16/12`, `192.168/16`, `100.64/10` | `fc00::/7` |
| link-local | `169.254/16` | `fe80::/10` |
| reserved | `192.0.0/24`, `192.0.2/24`, `198.18/15`, `198.51.100/24`, `203.0.113/24`, `224/4`, `240/4` | `ff00::/8`, `2001:db8::/32`, `100::/64`, `::/96` (IPv4-compatible), `2002::/16` (6to4), `2001::/32` (Teredo) |
| public | everything else | everything else |

   `::ffff:a.b.c.d` (IPv4-mapped) and `64:ff9b::a.b.c.d` (NAT64) are classified as their embedded IPv4 address.
4. Accept if the origin is on `allowedOrigins` (compared after URL normalization), or if `allowPublicHosts` is set and every address is public. Otherwise `TARGET_NOT_ALLOWED`.
5. Pin one address: IPv4 before IPv6, then ascending, so the choice does not depend on resolver order.

### Egress proxy (`egress-proxy.ts`)

Chromium starts with `--proxy-server=http://127.0.0.1:<port>` and `--proxy-bypass-list=<-loopback>`; the second flag removes Chromium's built-in exception for loopback, so requests to `localhost` also pass through the proxy.

- **Plain HTTP:** the request line carries an absolute URL. The proxy forwards it only if the scheme is `http:` and the host and port equal the Target origin's, to the Pinned address, with the original `Host` header and without hop-by-hop headers.
- **HTTPS:** Chromium sends `CONNECT host:port`. The proxy opens a TCP tunnel to the Pinned address only if `host:port` is the Target's; TLS stays end to end between Chromium and the server, so the certificate is still checked against the host name.
- **Everything else** (another host or port, an IP literal, upgrade requests) gets `403` and no upstream connection. The refused host is recorded for the `REQUEST_BLOCKED` warning.
- **Redirects** are new requests from Chromium, so every hop is checked by the same rule. A redirect to `http://169.254.169.254/` never leaves the machine.
- **DNS rebinding:** the proxy never resolves names; it only connects to the Pinned address chosen at the start.
- **Size:** each response is cut at `maxResponseBytes`; all traffic of the Scan is cut at `maxTransferBytes` (`TRANSFER_LIMIT`).
- The proxy listens on `127.0.0.1` with an OS-assigned port and closes every socket when the Scan ends.

### Browser context (`browser.ts`)

Each page visit and each Submission uses a new context, closed in `finally`: `javaScriptEnabled: false`, `serviceWorkers: 'block'`, `acceptDownloads: false`, no permissions, locale `en-US`, time zone `UTC`, fixed viewport. A context route aborts image, font and media requests and any request that is not same-origin `http(s)` (defense in depth; the proxy is the control). One Chromium process serves the whole Scan; launch flags also disable background networking and component updates, so the browser makes no traffic of its own. The Chromium sandbox stays on by default; `chromiumSandbox: false` exists for containers that cannot provide it.

### Untrusted page content

Page text reaches the manifest only through these paths, each bounded:
- **Locator values** (label, role name, text): normalized text, at most 200 characters; Playwright treats them as text to match, never as a selector.
- **CSS selectors:** built only from ids, classes and `name` attributes, escaped with a CSS identifier/string escaper, and from table nesting. Never from free text.
- **Names:** reduced to `[a-z0-9]` words before use.
- **Descriptions:** fixed templates with quoted, normalized, length-capped text.

Scripts do not run (JavaScript is off), and the scanner never evaluates page text. Probe values and page text other than tool names never appear in progress events or warnings; paths are redacted (every path segment or query value containing the Probe ID becomes `{probe}`).

## Observe Phase

### Snapshot (`snapshot.ts`)

One `page.evaluate` call reads the DOM and returns plain data:
- `title`, headings (`h1`–`h6`, in document order), links (`a[href]` absolute URL and text).
- Forms: method, and for each `input`, `select` and `textarea` in document order: name, tag, type, label (`labels[0]`, then `aria-label`, then `placeholder`), `required`, the attributes listed in Requirement 4.3, options with value, text and `selected`, and `id`/`name` for CSS candidates. Hidden inputs are counted. The submit button is the first `input[type=submit]`, `button[type=submit]` or `button` without a type, with its text and id. The nearest heading before the form is recorded.
- Content tables: tables with no nested table and no form control. A table with a `thead` or a first row of `th` cells is a row table (headers, number of body rows); a table whose rows all have exactly two cells is a field table (labels from the first cell, without a trailing colon). Id, classes and nesting depth are recorded for CSS candidates.

All text is normalized (whitespace collapsed, trimmed, control characters removed, capped at 200 characters) inside the page function.

### Locators (`locators.ts`)

`toLocator(page, target)` maps `role` to `getByRole(role, { name, exact })`, `label` to `getByLabel(value, { exact })`, `text` to `getByText(value, { exact })` and `css` to `locator(value)`. Candidates per element kind, in order, each accepted only if `count()` is exactly 1:

| Element | Candidates |
|---|---|
| Field | label (substring), label (exact), role `textbox`/`combobox` with the label as name, `#id`, `[name="..."]` |
| Submit button | role `button` with its text (substring, then exact), `#id` |
| Heading | role `heading` with its text (substring, then exact) |
| Table | role `table`, `#id`, `table.<class>` per class, nesting (`table table`) |

A field or button with no unique candidate makes the form unaddressable (`UNADDRESSABLE_ELEMENT`); a heading or table without one is ignored.

### Submission (`submit.ts`)

1. Open the form page in a new context; it must load with status below 400.
2. Fill the chosen fields with `fill`, or `selectOption({ value })` for selects, through their verified targets.
3. Click the submit target and wait for the next document's `load` event, recording the last main-frame navigation response (after redirects) as the status.
4. Snapshot the new page. If it is a Confirmation page and the limit allows, record its address, choose its button's target, click it and repeat from step 3.
5. Record the Result page: address, status, whether the address changed from the previous step, its headings with verified targets, and its first content table with a verified target.

A Submission fails if a step times out, the status is 400 or above, or the Result page shows the same form again. The first attempt fills required fields and fields with reused values; after a failure, a second attempt fills every field (Requirement 5.6).

### Probe values (`probe-values.ts`)

| Field | Value |
|---|---|
| Name seen earlier in the Scan | the earlier value |
| `select` | first non-empty option not preselected and not used by another field of the Submission; else the first non-empty option |
| `email` | `seance.<probeId>@example.org` |
| `url` | `https://example.org/<probeId>` |
| `number` | `min` if set, else 1, capped at `max` |
| `date` | `min` if set, else `2000-01-01` |
| date mask in label or placeholder | 1 January 2000 in that mask |
| text-like | `Seance<ProbeId><letters>`, unique per field, letters only |

A text value is padded or shortened to meet `minlength` and `maxlength`. With a `pattern`, the scanner tries the token, its lower-case form, `12345` and `A1` and keeps the first that matches; if none does, the form is skipped with `UNFILLABLE_FIELD`. Letters-only tokens pass name fields that reject digits, and their uniqueness lets the compile phase recognize them in addresses.

### Crawl (`crawler.ts`)

The crawler alternates two queues, always emptying the visit queue before the next Submission:
- **Visits** (FIFO): the Start URL at depth 0; same-origin links of each page at depth + 1 (Requirement 3); the GET-loaded landing page of each Submission.
- **Submissions:** discovered forms not yet submitted, forms that change data first (judged by the pure naming rule), each group in discovery order.

Forms with the same signature (method, field names, submit text) are deduplicated: the first one found is kept, because breadth-first order makes it the one closest to the Start URL and its address the most stable (Requirement 6.4). The crawler checks the abort signal and the time limit between operations; every operation has its own timeout.

## Compile Phase

`compile(observation, { generatedAt, targetName })` is pure. For each form in discovery order:

1. **Eligibility:** submitted successfully, has fillable fields, a submit target, a Result page with a content table, and no required unsupported field. Otherwise a warning and no tool.
2. **Form address:** template the form page's address against the pool of earlier Probe values (Requirement 10.1). Each attributed value becomes a required input copied from its source field. A dynamic address skips the tool.
3. **Inputs:** one property per filled-capable field (Requirement 8), names unique, plus the address inputs.
4. **Steps:** `goto` the form template; `fill`/`select` per field; `click` submit; per navigation, `waitForUrl` with a template of the new address when it changed and is not dynamic, or `waitForVisible` on the Result page's distinguishing heading; `click` each confirmation button with its wait; finally `extractFields` or `extractTable`.
5. **Outputs:** from the Result table (Requirement 9).
6. **Name, description, mutating** (Requirements 11 and 12).
7. **Leak guard:** if the tool's JSON contains the Probe ID, drop it with `PROBE_VALUE_LEAK`.

### Address templates (`templates.ts`)

For an address and a map from values to input names (only values that belong to exactly one required input):
- Each path segment is percent-decoded and replaced by `{name}` when it equals a value.
- Each query value is replaced the same way; keys and order are kept.
- The address is **dynamic** if any remaining segment or query value contains the Probe ID, is all digits, is a UUID, or is a hexadecimal string of 8 or more characters, or if the result fails `checkPathTemplate`.

The defining property: `substitutePath(template, values)` reproduces the original address.

### Names (`naming.ts`)

Text is reduced to ASCII words (diacritics removed, lower case, split on non-alphanumerics). The tool name comes from the first candidate text (submit text, then the nearest heading before the form) whose first word is a known verb and that keeps at least two words after removing stop words; at most five words. Otherwise: the first known verb found, or `submit` (changes data) or `query` (reads), followed by the non-placeholder path words. Names are cut to 64 characters at a word boundary and made unique with `_2`, `_3`.

Property names: the field `name` if it matches `^[A-Za-z][A-Za-z0-9]*$`, otherwise the label in camel case, otherwise `field<n>`. Output names reuse the input name whose label equals the output label anywhere in the Scan. The vocabulary (`vocabulary.ts`) includes English and Spanish verbs, because the target market's legacy systems are often in Spanish.

### Mutating

`false` if the form uses GET or the tool name starts with a read verb (`search`, `find`, `list`, `view`, `get`, `lookup`, `query`, `check`, `buscar`, `consultar`, `listar`, `ver`); `true` otherwise. The guess is visible in the manifest and can be corrected in the dashboard editor.

## Data Models

```typescript
type AddressClass = 'public' | 'loopback' | 'private' | 'link-local' | 'unspecified' | 'reserved';

type ScanErrorCode =
  | 'OPTIONS_INVALID' | 'TARGET_INVALID' | 'TARGET_NOT_ALLOWED' | 'TARGET_UNREACHABLE'
  | 'BROWSER_FAILED' | 'SCAN_ABORTED' | 'NO_TOOLS_FOUND';

type ScanWarningCode =
  | 'REQUEST_BLOCKED' | 'TRANSFER_LIMIT' | 'PAGE_LIMIT' | 'DEPTH_LIMIT' | 'PAGE_SKIPPED'
  | 'TIME_LIMIT' | 'SUBMISSION_LIMIT' | 'FORMS_NOT_SUBMITTED' | 'DESTRUCTIVE_FORM_SKIPPED'
  | 'DUPLICATE_FORM' | 'UNSUPPORTED_FIELD' | 'UNFILLABLE_FIELD' | 'PATTERN_DROPPED'
  | 'SUBMISSION_FAILED' | 'NO_RESULT' | 'UNADDRESSABLE_ELEMENT' | 'UNADDRESSABLE_FORM'
  | 'PROBE_VALUE_LEAK';

interface ScanWarning { code: ScanWarningCode; message: string; path?: string }

type ScanEvent =
  | { type: 'scan-started'; origin: string }
  | { type: 'page-visited'; path: string; status: number; depth: number }
  | { type: 'form-found'; path: string; fields: number }
  | { type: 'form-submitted'; path: string; status: number; confirmations: number }
  | { type: 'tool-emitted'; name: string; mutating: boolean }
  | { type: 'warning'; warning: ScanWarning }
  | { type: 'scan-finished'; tools: number; pages: number; submissions: number; warnings: number };
```
The `Observation` types (`observation.ts`) hold forms (fields with label, kind, attributes, options and verified target), Submissions (values used, step addresses and statuses, confirmation targets, Result page heading and table) and the pool of Probe values with their source fields.

## Correctness Properties

Each property is one fast-check test tagged `Feature: scanner, Property <n>`.

### Property 1: Address classification
For any IPv4 address, its IPv4-mapped and NAT64 IPv6 forms get the same class; every address in a listed range gets that range's class; the class is `public` exactly when the address is in no listed range. **Validates: Requirement 1.3**

### Property 2: Target policy decides before any request
For any Start URL, allow list and resolver answer, the policy accepts exactly when the origin is allowed, or public hosts are allowed and every address is public; a rejected Scan never launches a browser or opens a proxy. **Validates: Requirements 1.1, 1.2, 1.4 to 1.6**

### Property 3: Deterministic pin
For any non-empty list of addresses, every permutation yields the same Pinned address, and an IPv4 address is chosen whenever one exists. **Validates: Requirement 1.7**

### Property 4: The proxy only reaches the Target
For any host and port other than the Target's, the proxy answers 403 (or refuses the tunnel) and opens no upstream connection; for the Target it forwards to the Pinned address. **Validates: Requirements 2.2, 2.3**

### Property 5: Links
For any link URL and text, a followed link has the Target origin, an `http(s)` scheme and no fragment, and contains no destructive word. **Validates: Requirements 3.2, 3.3**

### Property 6: Probe values
For any field description, Probe ID and pool, the value is deterministic; a text value contains the Probe ID; a produced value meets the field's `enum`, length, `pattern` and numeric bounds; a name seen earlier gets the earlier value. **Validates: Requirements 5.3 to 5.5**

### Property 7: Input schema inference
For any field description, the inferred property passes `@seance/core`'s scalar property schema, and a select yields an `enum` of its distinct non-empty option values. **Validates: Requirement 8**

### Property 8: Templates round-trip
For any address and value map, the template is either dynamic or satisfies `substitutePath(template, values) === address`, and it uses only placeholders of required inputs. **Validates: Requirements 10.1 to 10.3**

### Property 9: Names
For any texts, tool names match `snake_case`, start with a verb, fit 64 characters and are unique; property names match `^[A-Za-z][A-Za-z0-9]*$` and are unique within a tool. **Validates: Requirements 8.1, 9.4, 11.1 to 11.3**

### Property 10: Every compiled manifest is valid
For any generated Observation, `compile` either yields a manifest that passes `parseManifest` (so tool names are unique and every reference resolves) or fails with `NO_TOOLS_FOUND`. **Validates: Requirements 6, 13.3, 13.5**

### Property 11: Page text cannot change the structure
For any Observation, replacing every page text (labels, headings, button and table texts, title) with arbitrary strings, including markup and instruction-like text, leaves the number of tools, their step actions, their paths with placeholder names masked, and their extract kinds unchanged, and the manifest stays valid. Placeholder and property names may change: a field without a `name` attribute is named after its label (Requirement 8.1). **Validates: Requirements 4.6, 7.3, 11.5**

### Property 12: Compilation is deterministic and independent of the Probe ID
For any Observation, compiling twice gives identical bytes, and compiling the same Observation with every Probe value rewritten for another Probe ID gives identical bytes. **Validates: Requirement 13.4**

### Property 13: No Probe value leaks
For any Observation, the compiled manifest, the warnings and the progress events never contain the Probe ID; a tool that would contain it is dropped with `PROBE_VALUE_LEAK`. **Validates: Requirements 5.10, 10.6, 14.2**

### Property 14: Scan determinism against the real application (slow)
Two Scans of the running legacy application with different Probe IDs and the same `generatedAt` produce byte-identical manifests. **Validates: Requirement 13.4**

### Property 15: Scan then execute (slow)
For generated valid inputs, running the scanned `create_record` tool and then `search_records` with the created document number against the real application returns the created record. **Validates: Requirements 6, 7, 9, 10**

### Property 16: Redirects cannot leave the origin (slow)
For a Target that redirects to another local origin, that origin receives no request and the Scan records `REQUEST_BLOCKED`. **Validates: Requirements 2.2, 2.4, 2.7**

## Testing Strategy

- **Fast suite** (`npm run test -w @seance/core`): examples and Properties 1 to 13. Pure modules are tested directly; the proxy is tested with real sockets and no browser.
- **Slow suite** (`npm run test:integration -w @seance/core`): starts the legacy application as a child process on a free port with `SEANCE_ENABLE_RESET=1`, and fixture servers for edge cases (duplicate labels, unsupported fields, destructive links, hostile text, redirects). Properties 14 to 16 use few runs. A minimal test-only step runner executes scanned tools for Property 15; it is a harness, not the runtime.
- **Reference check:** the scanned manifest of the legacy application has the same tool names, `mutating` flags, step actions, paths, params and output kinds as `examples/legacy-manifest.json`. Expected differences are asserted explicitly: no `anyOf`, no constraints the HTML does not carry, more fields in some outputs, and different but verified locators.

## Known Limits

- Pages that need JavaScript to render forms or results are not supported.
- Checkbox, radio, file and password fields are not supported; a form that requires one is skipped.
- A Submission leaves its synthetic record in the target. Scan a resettable instance (the demo application supports `/__reset`).
- The `mutating` flag is a guess from the form method and the tool name.
- Server-generated identifiers in addresses (numbers, UUIDs) make a form page unaddressable or drop a wait step.
- A search that finds nothing teaches no columns; the scanner relies on finding the record it created, through reused values.
- All extracted values are strings.
- A Target behind several addresses is scanned through one of them.
- HTTPS targets need a certificate that Chromium trusts.
- Response size is enforced by the proxy; for HTTPS the cap applies per tunnel, not per response.

## Dependencies

- `playwright` (pinned to the version the runtime and the container image use), a dependency of `@seance/core`, imported only by the scanner's browser modules.
- `@seance/core` manifest module (same package): `parseManifest`, `serializeManifest`, `checkPathTemplate`, `substitutePath`, schemas for Property 7.
- Node built-ins: `node:http`, `node:net`, `node:dns`, `node:crypto`.

## Findings During Implementation

- **Content tables in layout tables.** On the demo application the role `table` matches both the layout table and the content table on every page, so a role locator is never unique there. The table candidates therefore include nesting and class selectors (`table table`, `table.results-table`), and the reference manifest uses them.
- **Destructive forms are judged by everything the page says about them.** A legacy form can post to `/records/5/delete` behind a "Send" button, or carry a hidden `op=delete`. `isDestructiveForm` (observe.ts) reads the heading, the submit text, the `action` address (percent-decoded), the field names (camelCase and snake_case split into words) and the names and values of hidden fields. Select option texts are not read, since a status list may name a "Deleted" state without the form deleting anything. The same check, plus the page headings, runs on every Confirmation page before its button is clicked; a destructive confirmation ends the Submission as failed. Words match whole words, so the list carries noun forms too ("deletion", "eliminacion").
- **Page patterns are untrusted.** A `pattern` attribute copied from a page is a regular expression written by someone else. It passes the same static safety check as manifest patterns (no repeated risky groups, no backreferences, at most two variable quantifiers) and always comes with a `maxLength`; otherwise the pattern is dropped, the field keeps its other constraints (including the page's `maxLength`), and the scan reports a `PATTERN_DROPPED` warning naming the input property, without quoting the pattern. The tool stays in the manifest, so an unsafe page pattern never makes the manifest invalid.
- **Control characters in page text.** A label made only of a control character produced an invalid description. Every text is normalized again where it enters a description or a label, not only in the snapshot.
