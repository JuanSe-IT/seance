# Design Document

## Overview

`@seance/mcp-runtime` loads a validated Spirit Manifest and serves it as an MCP server. Tools are data, so the server uses the MCP SDK's low-level `Server` API with `tools/list` and `tools/call` handlers instead of registering static Zod tools. Every Call runs in a fresh Chromium context, confined to the Target origin, and returns validated structured output.

The runtime is split so the risky parts are testable without a browser:

- **Request handling** (validation, queueing, result shaping) knows nothing about Playwright.
- **Step running** maps steps to calls on a small `PageDriver` interface, which a fake implements in tests.
- **The Playwright driver** is the only module that imports `playwright`.

## Architecture

```mermaid
flowchart LR
  Client[MCP client] -->|stdio or /mcp| Server[server.ts: tools/list, tools/call]
  Server --> Validate[input-validator.ts]
  Validate --> Gate[call-gate.ts: 2 slots + bounded queue]
  Gate --> Executor[PlaywrightExecutor]
  Executor --> Runner[step-runner.ts]
  Runner --> Driver[PageDriver]
  Driver --> PW[playwright-driver.ts: browser, context, route guard]
  PW --> App[Legacy app]
  Executor --> Out[output-validator.ts]
  Out --> Server
```

## Module Layout

```
packages/mcp-runtime/
├── src/
│   ├── index.ts                 # public entry point
│   ├── cli.ts                   # seance serve / seance exorcise, flags, signals (Req 12)
│   ├── config.ts                # limits and timeouts, environment, flags (Req 6.6, 12.6)
│   ├── errors.ts                # RuntimeError, StartupError, stable codes
│   ├── manifest-loader.ts       # read file, parseManifest, error reporting (Req 1)
│   ├── target-policy.ts         # resolve and classify the target host (Req 2)
│   ├── catalog.ts               # manifest tools -> MCP tool descriptors (Req 3)
│   ├── input-validator.ts       # length pre-check, schema validation, path substitution (Req 4)
│   ├── output-validator.ts      # output schema, size and row caps (Req 8, 9)
│   ├── call-gate.ts             # concurrency slots, bounded queue, time budget (Req 7)
│   ├── executor.ts              # Executor interface, PlaywrightExecutor
│   ├── step-runner.ts           # step -> PageDriver calls, error mapping (Req 5)
│   ├── page-driver.ts           # PageDriver interface and value types
│   ├── playwright-driver.ts     # browser lifecycle, context, route guard (Req 6)
│   ├── server.ts                # low-level MCP Server wiring (Req 3, 4, 8)
│   ├── transports/stdio.ts
│   ├── transports/http.ts       # Streamable HTTP, /mcp and /health (Req 10)
│   ├── logger.ts                # stderr-only structured log (Req 11)
│   └── exorcism/
│       ├── run.ts               # MCP client over stdio, skipping, report (Req 13)
│       ├── fixtures.ts          # fixture loading, load errors, unique tokens
│       └── report.ts
├── fixtures/legacy-exorcism.json
├── package.json                 # @seance/mcp-runtime, bin: seance
└── tsconfig.json
```

Tests sit next to the code (`*.test.ts`, `*.pbt.test.ts`). Integration tests that need Chromium use `*.integration.test.ts`. Each file stays under 300 lines.

## Components and Interfaces

```typescript
/** One tool call, after validation. `input` has passed the tool's input schema. */
export interface Executor {
  execute(tool: Tool, input: Record<string, unknown>, signal: AbortSignal): Promise<Record<string, unknown>>;
}

/** The only surface the step runner may use. Playwright and the fake both implement it. */
export interface PageDriver {
  goto(url: string): Promise<{ status: number }>;
  fill(target: Target, value: string): Promise<void>;
  select(target: Target, value: string): Promise<void>;
  click(target: Target): Promise<void>;
  waitForUrl(pathAndQuery: string): Promise<void>;
  waitForVisible(target: Target): Promise<void>;
  readFields(target: Target): Promise<Array<{ label: string; text: string }>>;
  readTable(target: Target): Promise<{ headers: string[]; rows: string[][] } | null>;
}

export class RuntimeError extends Error {
  readonly code: RuntimeErrorCode;   // stable
  readonly stepIndex?: number;
  readonly action?: Step['action'];
}
```

`runSteps(tool, input, driver)` is a pure function over `PageDriver`. It receives the path templates already substituted by the validator (see Validation), skips `fill`/`select` for omitted optional inputs, converts extracted text to the declared output types, and builds the output object. It stops at the first failing step and attaches `stepIndex` and `action` to the error.

**Text handling.** Every string read from a page is trimmed and whitespace-collapsed before any conversion (5.20). Field labels and table headers are compared after the same normalization plus removal of one trailing colon, and the comparison is exact and case-sensitive (5.15, 5.16). A missing label, header or column, or a cell that fails strict conversion to its declared type, fails with `EXTRACT_MISMATCH` (5.17). An absent table with `onMissing: "empty"` yields an empty list (5.18).

**Navigation status.** `goto` returns the response status. A `click` that starts a main-frame navigation also reports its status, so `click` is covered by the same rule: status 400 or above fails with `HTTP_ERROR` (5.3).

**Error mapping.** Playwright errors are mapped to codes in `playwright-driver.ts`, and the mapping depends on the step kind and the cause:

| Step kind | Cause | Code |
|---|---|---|
| `fill`, `select`, `click`, `extractFields`, `extractTable` | no match within the step timeout, or more than one match | `TARGET_NOT_FOUND` |
| `waitForUrl`, `waitForVisible` | condition not met within the step timeout | `STEP_TIMEOUT` |
| any step | timeout for a reason other than a missing target | `STEP_TIMEOUT` |
| `goto`, `click` | request aborted, network failure, redirect off the Target origin | `NAVIGATION_FAILED` |
| `goto`, `click` | main-frame status 400 or above | `HTTP_ERROR` |
| any step | browser process exited or crashed | `NAVIGATION_FAILED` |

The set of codes stays closed at the eight listed in Data Models; no ninth code is introduced for crashes or unexpected exceptions. Target resolution lives only in the driver:

| Strategy | Playwright call |
|---|---|
| `role` | `page.getByRole(role, { name, exact })` |
| `label` | `page.getByLabel(value, { exact })` |
| `text` | `page.getByText(value, { exact })` |
| `css` | `page.locator(value)` |

A locator that resolves to more than one element fails with `TARGET_NOT_FOUND` (Playwright's strict mode), so the runtime never guesses between candidates.

### Browser lifecycle

One Chromium process is launched at startup by a probe (open and close one context) and reused; if the probe fails, startup stops with `BROWSER_UNAVAILABLE` (6.10), so a container whose browser cannot run goes unhealthy instead of serving tools that always fail. A launch failure is logged once as `{"event":"browser_launch_failed","cause":"..."}`, where the cause is a fixed hint (sandbox unavailable, browser not installed) or the first line of the error with URLs removed (6.11). Each Call creates a new `BrowserContext` with downloads disabled, no permissions, `serviceWorkers: 'block'` and a route handler on the context that continues a request only when its URL has the Target origin and an `http:`/`https:` scheme, and aborts it otherwise (this also covers redirects, which are new requests). The context is closed in a `finally` block. A `disconnected` event on the browser clears the reference, so the next Call launches a new one. A Call running when the browser disconnects fails with `NAVIGATION_FAILED` (6.8). Pages cannot open new windows, and the context denies downloads and permission prompts (6.5). On shutdown the runtime closes every open context and then the browser (6.9).

**Retry.** When a read-only Call fails with `STEP_TIMEOUT` and the Call budget has time left, the Executor wrapper runs the whole Call once more in a new context. The retry shares the original Call budget and never applies to a mutating Tool, because repeating a mutation could duplicate it (5.19).

**Why one browser and a new context per Call:** a measured run of 20 navigations on one reused page grew memory by about 70 MB per navigation on a 1.5 GB container, while a new context per navigation, closed afterwards, stayed flat (about 190 MB current, 300 MB peak with two browsers). Context-per-Call also gives the cookie isolation that Requirement 6 demands. A single reused browser keeps start-up cost to the first Call.

### Concurrency

`call-gate.ts` holds a counting semaphore (default 2) and a FIFO queue (default length 8). A full queue rejects immediately with `BUSY`. The Call time budget starts when the Call arrives, so queue time counts (Requirement 7.5). If the budget elapses while a Call waits, the gate removes it from the queue and returns `STEP_TIMEOUT` without launching a browser or opening a context (7.6). The gate releases its slot in `finally`, so finished, failed and timed-out Calls all free their slot (7.4).

### Validation

`input-validator.ts` runs in three stages, all before a browser or a concurrency slot is acquired: (1) a hand-written pre-check that walks the declared properties and rejects any string longer than the global cap or the schema's `maxLength`, and any undeclared key; (2) JSON Schema validation (draft 2020-12) of the input, including `required`, `anyOf`, types, `enum`, `format`, bounds and `pattern`; (3) substitution of every path template of the Tool with `substitutePath`. A `PathSubstitutionError` from stage 3 becomes `INPUT_INVALID` (4.8). Omitted arguments are validated as an empty object (4.7). The validator returns the substituted paths together with the validated input, so the step runner never substitutes values itself.

Stage 1 exists because a `pattern` is evaluated by the JavaScript backtracking engine, and evaluation order inside a validator is not guaranteed; checking lengths first bounds the cost of any pattern. Failure messages list each failing property by name and rule and never contain the rejected value (4.3, 4.6). The same validator class validates `outputSchema`.

**Validator choice (decision needed).** Zod cannot consume the manifest's runtime JSON Schemas directly. Ajv 8 (the version `@seance/core` already uses in tests, and a dependency of the MCP SDK) fits. Using it at run time adds `ajv` as a direct runtime dependency, which needs approval. The validator is behind a two-method interface (`compile(schema)` returning `validate(value)`), so it can be swapped.

### Results

Success returns `{ content: [{ type: 'text', text: JSON.stringify(output) }], structuredContent: output }`. Output is validated against `outputSchema` first, and exceeding the string, row or size caps yields `OUTPUT_INVALID` instead of truncated data (8.1, 8.3, 9.2).

Failure returns `{ isError: true, content: [{ type: 'text', text: JSON.stringify(body) }] }`, with two body shapes:

- **Step failure:** `{ tool, stepIndex, action, code, message }` (8.4).
- **Non-step failure** (`INPUT_INVALID`, `BUSY`, `OUTPUT_INVALID`, and `STEP_TIMEOUT` while queued or at the Call budget): `{ tool, code, message }`, with no `stepIndex` or `action` unless a step was running (8.8).

`message` is built from fixed templates per code, using only the tool name, step index, action and code (8.6). A legacy-side rejection, such as a duplicate document number, surfaces as a failed step and never as a success (8.7). The catch-all in `server.ts` maps any unexpected exception to a code from the closed list, with the non-step body shape and no stack trace or exception text (8.9). An unknown tool name or malformed request is a protocol-level error from the SDK, not a Call result (4.1).

### Target host policy

`target-policy.ts` accepts only `http:` and `https:` Targets (2.5), resolves the host with `dns.lookup({ all: true })` and classifies each address as public, loopback, private (RFC 1918 and unique-local), link-local (including `169.254.169.254`) or unspecified. An IPv4-mapped IPv6 address (`::ffff:a.b.c.d`) is first reduced to its embedded IPv4 address and classified as that address (2.1). A host passes when every address is public, or the host is named by `--allow-local-target <host>`, or its origin is in `SEANCE_ALLOWED_TARGETS` (2.2 to 2.4). A hostname that does not resolve refuses to start with `TARGET_NOT_ALLOWED` (2.7).

The check runs once at startup, after the manifest is validated and before any transport or browser opens (1.5, 2.8). Per-request origin enforcement afterwards is done by the route guard, which compares the URL origin with the Target origin as parsed from the manifest. Because the policy is not re-evaluated per request, the guard is the control that covers every later request (2.8).

### Startup

`manifest-loader.ts` reads the file and calls `parseManifest` once; the manifest is never reloaded (1.1, 1.4). A `ManifestError` prints its code and each issue's path and message to stderr; an unreadable file prints `MANIFEST_UNREADABLE` (1.2, 1.3). Each startup failure exits non-zero with a stable code and never opens a transport or browser. Startup errors contain no argument values, extracted values or page text (11.4).

### Command line and shutdown

`cli.ts` parses `serve` and `exorcise` with these options: `--manifest <file>`, `--http <port>`, `--host <interface>`, `--allow-local-target <host>`, `--include-mutating` (exorcise only), `--fixtures <file>` (exorcise only), `--max-concurrent <n>`, `--max-queue <n>`, `--step-timeout <ms>` and `--call-timeout <ms>` (12.1 to 12.3, 12.6). A missing, unknown or invalid argument, or a timeout above its maximum (30 s per step, 120 s per Call), prints a usage message to stderr with the code `USAGE` and exits non-zero (6.6, 12.4). On SIGINT or SIGTERM the runtime stops accepting requests, closes the open contexts and the browser, and exits with status 0 (6.9, 12.5).

### Transports

- **stdio:** `StdioServerTransport`. Stdout is protocol only; the logger writes to stderr.
- **Streamable HTTP:** stateless mode. Each `POST /mcp` creates a `Server` and a `StreamableHTTPServerTransport` with no session id generator, handles the request, and closes both (10.9). State is not needed because Calls are independent and the browser is a process-level singleton. Responses to other requests:

| Request | Answer |
|---|---|
| `/mcp` with a method other than `POST` (`GET`, `DELETE`, others) | 405 with a JSON-RPC error body (10.5) |
| `POST /mcp` with a body above 64 KiB | 413 with a JSON-RPC error body, body not parsed or processed (10.6) |
| `GET /health` when ready | 200 `{ "status": "ok" }`, no tool inputs and no manifest content (10.8) |
| any other path | 404 (10.10) |

The size check counts bytes while reading and stops reading once the limit is passed, so an oversized body is never buffered in full. The listener binds to `127.0.0.1` unless the operator names another interface (10.7).

### Exorcism

`exorcism/run.ts` loads and parses the Fixture file first. If the file cannot be read or is not valid JSON, it prints a Startup error with the code `FIXTURE_UNREADABLE` or `FIXTURE_INVALID_JSON` and exits non-zero before any Tool is called (13.10). It then spawns the runtime in stdio mode and connects with the SDK `Client` and `StdioClientTransport` (13.1). For each Tool it:

1. Records `skipped` and moves on when the Tool is mutating and `--include-mutating` was not passed (13.8).
2. Otherwise loads the fixture, and records `fail` with `FIXTURE_MISSING` when the Tool has no entry (13.2).
3. Replaces the unique token (`{{unique}}`) with a fresh numeric string (13.4), calls the Tool, and checks that the result is not an error and that `structuredContent` is valid against `outputSchema` (13.3).

Fixtures are required because a pattern such as `^\d{2}/\d{2}/\d{4}$` cannot be satisfied by deriving a value from the schema. Every Tool runs even after a failure, and the exit status is non-zero if any Tool failed (13.7). The child process and client connection are closed in a `finally` block whether Tools passed or failed (13.9). The report `exorcism-report.json` has one entry per Tool with the tool name, `pass`, `fail` or `skipped`, the duration in milliseconds and the error code if any. It is written with `canonicalJson` from `@seance/core` and contains no inputs or extracted values (13.5, 13.6).

## Data Models

```typescript
interface RuntimeConfig {
  maxConcurrentCalls: number;   // default 2
  maxQueueLength: number;       // default 8
  stepTimeoutMs: number;        // default 10_000, max 30_000
  callTimeoutMs: number;        // default 45_000, max 120_000
  maxStringLength: number;      // global input cap, default 1_000
  maxExtractedStringLength: number; // default 2_000
  maxRows: number;              // default 1_000
  maxResultBytes: number;       // default 256 KiB
}

type RuntimeErrorCode =
  | 'INPUT_INVALID' | 'STEP_TIMEOUT' | 'TARGET_NOT_FOUND' | 'NAVIGATION_FAILED'
  | 'HTTP_ERROR' | 'EXTRACT_MISMATCH' | 'OUTPUT_INVALID' | 'BUSY';

/** Startup errors print to stderr and exit non-zero. Manifest parse errors keep their own `ManifestError` codes. */
type StartupErrorCode =
  | 'MANIFEST_UNREADABLE' | 'TARGET_NOT_ALLOWED' | 'USAGE'
  | 'FIXTURE_UNREADABLE' | 'FIXTURE_INVALID_JSON' | 'BROWSER_UNAVAILABLE';

/** `FIXTURE_MISSING` appears only in an Exorcism entry, not as a Call error code. */
interface ExorcismEntry {
  tool: string;
  result: 'pass' | 'fail' | 'skipped';
  durationMs: number;
  errorCode?: string;
}

/** Body of a Failed Call result. `stepIndex` and `action` are present only when a step was running. */
interface FailedCallBody {
  tool: string;
  stepIndex?: number;
  action?: Step['action'];
  code: RuntimeErrorCode;
  message: string;
}
```

## Error Handling

- Startup errors print their code and issues to stderr and exit non-zero (Requirements 1, 2, 12, 13.10). Usage errors use `USAGE`.
- Call errors are `RuntimeError`s caught in one place in `server.ts` and turned into `isError` results. Unexpected exceptions become `NAVIGATION_FAILED` when they occur while running steps and `OUTPUT_INVALID` when they occur while shaping the result, never a stack trace and never a code outside the closed list of eight (8.5, 8.9).
- A read-only Call that fails with `STEP_TIMEOUT` is retried once with a new context, inside the same time budget. A mutating Call is never retried (5.19).
- A browser crash fails the running Call with `NAVIGATION_FAILED`, and the next Call launches a new browser (6.8).
- A Call whose budget elapses, whether queued or running, returns `STEP_TIMEOUT` and closes its context (6.7, 7.6).

## Correctness Properties

*A property is a characteristic or behavior that should hold true across all valid executions of a system. Properties bridge human-readable requirements and machine-verifiable guarantees.*

The tests below use fast-check. Fast properties use a fake `PageDriver` and pure modules (many runs). Slow properties use Chromium and the legacy app on a random port (25 runs at most, state reset between runs).

### Property 1: Catalog fidelity

For any generated manifest, `tools/list` returns one entry per Tool in order, each `inputSchema` deep-equal to `toMcpInputSchema(tool)` and `readOnlyHint` equal to `!mutating`.

**Validates: Requirements 3.1, 3.2, 3.3, 3.4, 3.5, 3.6**

### Property 2: Rejection before browser

For any argument object that fails the input schema (wrong type, missing required, extra key, oversized string), the Call returns `INPUT_INVALID` and a spy launcher records zero launches and zero gate acquisitions.

**Validates: Requirements 4.2, 4.3, 4.4**

### Property 3: Length before pattern

For any string longer than the cap and any pattern, validation rejects without evaluating the pattern (a pattern spy is never invoked).

**Validates: Requirements 4.5**

### Property 4: Rejected values are not echoed

For any rejected argument, no error message contains the offending value.

**Validates: Requirements 4.6, 8.6**

### Property 5: Origin invariance

For any string input substituted into any path template of a generated manifest, the URL the driver receives has the Target origin, or substitution fails with a typed error.

**Validates: Requirements 2.6, 5.2, 9.4**

### Property 6: Step order and skipping

With a fake driver, the recorded driver calls equal the expected sequence derived from the steps and the supplied optional inputs: manifest order, with `fill` and `select` omitted exactly for omitted optional inputs.

**Validates: Requirements 5.1, 5.5, 5.6**

### Property 7: Status mapping

For any navigation status, the Executor fails with `HTTP_ERROR` exactly when the status is 400 or above.

**Validates: Requirements 5.3**

### Property 8: Output typing

For any table cell text and declared output type, conversion either yields a value of that type or fails with `EXTRACT_MISMATCH`, and a result that passes the Executor always validates against `outputSchema`.

**Validates: Requirements 5.15, 5.16, 5.17, 8.1**

### Property 9: Request guard

For any request URL, the route guard continues it only if its scheme is `http:` or `https:` and its origin equals the Target origin.

**Validates: Requirements 6.4**

### Property 10: Host classification

For any IPv4 or IPv6 address, including IPv4-mapped IPv6 forms, the target policy classifies it the same as its embedded IPv4 address where one exists, and refuses it exactly when it is loopback, private, link-local or unspecified and the host is not allowed.

**Validates: Requirements 2.1, 2.2, 2.3, 2.4**

### Property 11: Concurrency bound

For any number of simultaneous Calls with a fake executor of random latency, at most 2 run at once, the queue never exceeds its limit, excess Calls get `BUSY`, and every slot is released.

**Validates: Requirements 7.1, 7.2, 7.3, 7.4**

### Property 12: Context hygiene

For any sequence of Calls, including failing ones, the number of contexts closed equals the number opened.

**Validates: Requirements 6.2, 6.7**

### Property 13: Bounded output

For any extracted data above a cap, the result is `OUTPUT_INVALID`, never a truncated success.

**Validates: Requirements 9.2**

### Property 14: Log privacy

For any Call, no log line contains an argument value or extracted text.

**Validates: Requirements 11.1, 11.2**

### Property 15: Create then search (integration)

For any valid generated input, `create_record` followed by `search_records` on the same document number returns that record, and a second `create_record` with that number returns `isError: true`.

**Validates: Requirements 5, 8.7, 13.3**

### Property 16: Report determinism

For any set of Exorcism entries, with results `pass`, `fail` or `skipped`, the report serializes identically regardless of insertion order and contains no input values.

**Validates: Requirements 13.5, 13.6**

### Property 17: Substitution failure before browser

For any Tool with path templates and any valid-looking input for which `substitutePath` throws `PathSubstitutionError`, the Call returns `INPUT_INVALID`, and a spy launcher and spy gate record zero launches and zero slot acquisitions.

**Validates: Requirements 4.8**

### Property 18: Queue timeout without browser

For any Call budget and any queue position, a Call that waits in the gate past its budget returns `STEP_TIMEOUT`, is removed from the queue, and the executor is never invoked for it (no launch, no context). The remaining queued Calls keep their arrival order.

**Validates: Requirements 7.5, 7.6**

### Property 19: Error body shape

For any failure that is not caused by a step (`INPUT_INVALID`, `BUSY`, `OUTPUT_INVALID`, `STEP_TIMEOUT` while queued), the body has exactly the keys `tool`, `code` and `message`; for any step failure it has exactly `tool`, `stepIndex`, `action`, `code` and `message`; in both cases `code` is one of the eight listed codes and the body contains no stack trace text.

**Validates: Requirements 8.4, 8.5, 8.8, 8.9**

### Property 20: Missing target versus timeout

For any step kind and any failure cause injected by a fake driver, a missing or ambiguous target on `fill`, `select`, `click`, `extractFields` or `extractTable` yields `TARGET_NOT_FOUND`, a timed-out `waitForUrl` or `waitForVisible` yields `STEP_TIMEOUT`, and any other timeout yields `STEP_TIMEOUT`, and no step after the failing one runs.

**Validates: Requirements 5.1, 5.12, 5.13, 5.14**

### Property 21: HTTP body size limit

For any request body size, `POST /mcp` answers 413 with a JSON-RPC error body and never invokes the request handler when the size exceeds 64 KiB, and processes the request normally when it does not.

**Validates: Requirements 10.6**

### Property 22: Retry only for read-only Calls

For any Tool and any sequence of fake step outcomes, a Call that fails once with `STEP_TIMEOUT` is run again exactly once when the Tool is read-only and the budget has time left, and is never run again when the Tool is mutating.

**Validates: Requirements 5.19**

### Property 23: Text normalization

For any label or header with added leading, trailing or repeated whitespace and one trailing colon, matching succeeds against the declared name; for any label that differs in case or text, matching fails with `EXTRACT_MISMATCH`.

**Validates: Requirements 5.15, 5.16, 5.17, 5.20**


## Testing Strategy

- **Fast suite** (`npm run test -w @seance/mcp-runtime`): examples plus properties 1 to 14 and 16 to 23, no browser. Each property is one fast-check test, tagged `Feature: mcp-runtime, Property <n>`, with at least 100 runs. Queue and retry properties use fake timers and a fake executor; the HTTP size property uses an in-process server with a spy handler.
- **Example tests** cover criteria that do not vary with input: 405 for non-`POST` on `/mcp` and 404 for other paths (10.5, 10.10), `/health` (10.8), unresolvable host (2.7), browser crash then recovery (6.8), `USAGE` exit (12.4), SIGINT and SIGTERM shutdown (12.5), CLI limits above maximum (12.6), unreadable or invalid fixture file (13.10), and `skipped` entries without `--include-mutating` (13.8).
- **Slow suite** (`*.integration.test.ts`, `npm run test:pbt`): property 15 and one example test per tool, Chromium and the legacy app on a random port, `/__reset` between runs.
- **Never mirror the implementation:** the expected driver call sequence in property 6 is built from the manifest steps by a simple list comprehension, not by reusing `runSteps`.
- **Transport tests:** one stdio test and one HTTP test with the SDK client, checking `tools/list`, one success and one `isError` result.

## Verification Notes and Open Questions

These are checked in the first implementation task and recorded here with the result.

1. **`outputSchema` and `structuredContent` support.** Confirm that the pinned SDK (the latest 1.x release, 1.32.2 at the time of writing, whose `zod` peer range includes Zod 4) accepts a plain JSON Schema `outputSchema` in `tools/list`, returns `structuredContent` from the low-level handler, and that its client validates it.
2. **Stateless Streamable HTTP.** Confirm a transport without a session id generator serves independent `POST /mcp` requests, and what it answers to `GET`.
3. **Zod 4 compatibility.** The SDK declares `zod ^3.25 || ^4.0`; confirm with the Zod version pinned by `@seance/core`.
4. **Runtime JSON Schema validator.** Ajv as a direct dependency (approval needed) versus a validator the SDK already exposes.
5. **Browser reuse versus one browser per Call.** Reuse with a context per Call is the design; measure on a 2 GB host before the public deploy.
6. **Chromium sandbox as non-root.** Checked in the hardened container (Playwright 1.58.0-noble image, user `pwuser`, `--cap-drop ALL`, `no-new-privileges`, read-only filesystem): under Docker's default seccomp profile the sandbox cannot create its user namespace, even as a non-root user, so Chromium does not start. Two configurations work: Playwright's seccomp profile (Docker's default plus `clone`, `setns` and `unshare`), which keeps the sandbox on, or `SEANCE_CHROMIUM_SANDBOX=0`. The sandbox is what stops a compromised renderer from opening its own network connections around the origin proxy, so the seccomp profile is preferred; the package README records the trade-off.

## Dependencies

- `@modelcontextprotocol/sdk` 1.x, pinned: server, transports, client for the Exorcism.
- `playwright`, pinned: Chromium only. The Docker image tag must equal this version.
- `@seance/core` (workspace): `parseManifest`, `toMcpInputSchema`, `substitutePath`, `canonicalJson`, types.
- `ajv` 8.x, pinned: runtime validation, pending approval (see open question 4).
- Dev: `vitest`, `fast-check`, `@fast-check/vitest`, `tsx`, `typescript`, as in the other packages.

## Decision Log

- **Low-level `Server` over `McpServer`:** tools come from data at startup, and the high-level API registers tools with Zod schemas, which the manifest does not provide.
- **Stateless HTTP:** no session state exists to keep.
- **No SSE transport and no language model at run time:** repository rules.
- **Origin proxy in addition to the route handler (`origin-proxy.ts`, `request-guard.ts`):** a Playwright route handler is called only for the first URL of a redirect chain, so a same-origin URL that answers 302 to another host passes it (verified with Playwright 1.58: the browser followed the redirect and the other host received the request). The browser is therefore launched with a proxy on the loopback interface (`bypass: '<-loopback>'`, so local targets use it too) that forwards only requests for the Target origin, connects only to the addresses checked at startup, caps each response at 5 MiB and closes the connection for anything else. The route handler stays as a second layer with the same rule. Requirement 6.4 is met for every hop.
- **Browser lifecycle in `browser-host.ts`:** context creation, confinement settings and crash recovery are split from `playwright-driver.ts`, which keeps only the step operations. Both import `playwright`; no other module does.
- **Report top level:** `exorcism-report.json` is `{ "entries": [ ... ] }`, entries sorted by tool name. It carries no target name and no timestamp: the manifest has the target, and a timestamp would break Property 16.
- **Queue timeout test on real timers:** Property 18 uses budgets of 5 to 30 ms on real timers instead of fake timers, because the gate races several timers and promises and fake timers would test the timer stub more than the gate.
- **Call budget default 45 s (not 60 s):** the hosted `/mcp` sits behind a CDN whose origin read timeout is 60 s. The budget includes queue time, so at 60 s a slow or queued call reached the client as a CDN 504 instead of the runtime's own `STEP_TIMEOUT` or `BUSY`. At 45 s the runtime always answers first, with 15 s to spare. The maximum stays 120 s for local use.
- **Unsafe patterns are refused by the manifest contract, not re-checked here:** `parseManifest` rejects patterns with super-linear backtracking (nested quantifiers, backreferences, more than two long-range quantifiers) and requires a `maxLength` of at most 200 next to every pattern. The runtime loads every manifest through `parseManifest`, so such a manifest never starts (1.6); measured with Ajv before the rule, `^(a+)+$` took 803 ms on 26 characters and doubled per character. The runtime keeps its own length check before matching (4.5) as a second bound.
- **Browser probe at startup:** launching at startup costs about one second and the memory the first call would use anyway, and turns a browser that cannot run (for example, the sandbox under a default seccomp profile) into a startup failure with a cause, instead of every call failing with `NAVIGATION_FAILED`.
- **HTTP `Origin` check:** `POST /mcp` with a browser `Origin` header not listed in `SEANCE_ALLOWED_ORIGINS` gets 403, which protects a loopback-bound server from DNS rebinding and cross-site requests. Requests without `Origin` (MCP clients) pass.
