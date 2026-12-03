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
│   ├── cli.ts                   # seance serve / seance exorcise
│   ├── config.ts                # limits and timeouts, environment, flags
│   ├── errors.ts                # RuntimeError, stable codes
│   ├── target-policy.ts         # resolve and classify the target host (Req 2)
│   ├── catalog.ts               # manifest tools -> MCP tool descriptors (Req 3)
│   ├── input-validator.ts       # length pre-check, then JSON Schema validation (Req 4)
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
│       ├── run.ts               # MCP client over stdio, report (Req 13)
│       ├── fixtures.ts          # fixture loading and unique tokens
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

`runSteps(tool, input, driver)` is a pure function over `PageDriver`: it substitutes paths with `substitutePath`, skips `fill`/`select` for omitted optional inputs, converts extracted text to the declared output types, and builds the output object. Playwright errors are mapped to codes in `playwright-driver.ts` (timeout to `STEP_TIMEOUT`, strict-mode violation or missing element to `TARGET_NOT_FOUND`, aborted request to `NAVIGATION_FAILED`). Target resolution lives only in the driver:

| Strategy | Playwright call |
|---|---|
| `role` | `page.getByRole(role, { name, exact })` |
| `label` | `page.getByLabel(value, { exact })` |
| `text` | `page.getByText(value, { exact })` |
| `css` | `page.locator(value)` |

A locator that resolves to more than one element fails with `TARGET_NOT_FOUND` (Playwright's strict mode), so the runtime never guesses between candidates.

### Browser lifecycle

One Chromium process is launched lazily on the first Call and reused. Each Call creates a new `BrowserContext` with downloads disabled, no permissions, `serviceWorkers: 'block'` and a route handler on the context that continues a request only when its URL has the Target origin and an `http:`/`https:` scheme, and aborts it otherwise (this also covers redirects, which are new requests). The context is closed in a `finally` block. A `disconnected` event on the browser clears the reference, so the next Call launches a new one.

**Why one browser and a new context per Call:** a measured run of 20 navigations on one reused page grew memory by about 70 MB per navigation on a 1.5 GB container, while a new context per navigation, closed afterwards, stayed flat (about 190 MB current, 300 MB peak with two browsers). Context-per-Call also gives the cookie isolation that Requirement 6 demands. A single reused browser keeps start-up cost to the first Call.

### Concurrency

`call-gate.ts` holds a counting semaphore (default 2) and a FIFO queue (default length 8). A full queue rejects immediately with `BUSY`. The Call time budget starts when the Call arrives, so queue time counts (Requirement 7.5). The gate releases its slot in `finally`.

### Validation

`input-validator.ts` runs in two stages: (1) a hand-written pre-check that walks the declared properties and rejects any string longer than the global cap or the schema's `maxLength`, and any undeclared key; (2) JSON Schema validation (draft 2020-12) of the input. Stage 1 exists because a `pattern` is evaluated by the JavaScript backtracking engine, and evaluation order inside a validator is not guaranteed; checking lengths first bounds the cost of any pattern. The same validator class validates `outputSchema`.

**Validator choice (decision needed).** Zod cannot consume the manifest's runtime JSON Schemas directly. Ajv 8 (the version `@seance/core` already uses in tests, and a dependency of the MCP SDK) fits. Using it at run time adds `ajv` as a direct runtime dependency, which needs approval. The validator is behind a two-method interface (`compile(schema)` returning `validate(value)`), so it can be swapped.

### Results

Success returns `{ content: [{ type: 'text', text: JSON.stringify(output) }], structuredContent: output }`. Failure returns `{ isError: true, content: [{ type: 'text', text: JSON.stringify({ tool, stepIndex, action, code, message }) }] }`. `message` is built from fixed templates per code (Requirement 8.6). An unknown tool name or malformed request is a protocol-level error from the SDK, not a Call result.

### Target host policy

`target-policy.ts` resolves the host with `dns.lookup({ all: true })` and classifies each address (loopback, RFC 1918, unique-local, link-local, unspecified, IPv4-mapped IPv6). A host passes when it is public, or named by `--allow-local-target <host>`, or its origin is in `SEANCE_ALLOWED_TARGETS`. The check runs once at startup. Per-request origin enforcement is done by the route guard, which compares the URL origin with the Target origin as parsed from the manifest.

### Transports

- **stdio:** `StdioServerTransport`. Stdout is protocol only; the logger writes to stderr.
- **Streamable HTTP:** stateless mode. Each `POST /mcp` creates a `Server` and a `StreamableHTTPServerTransport` with no session id generator, handles the request, and closes both. State is not needed because Calls are independent and the browser is a process-level singleton. `GET` and `DELETE` on `/mcp` answer 405. The body limit is 64 KiB, the listener binds to `127.0.0.1` by default, and `GET /health` returns `{ "status": "ok" }`.

### Exorcism

`exorcism/run.ts` spawns the runtime in stdio mode, connects with the SDK `Client` and `StdioClientTransport`, and for each Tool loads its fixture, replaces the unique token (`{{unique}}`) with a fresh numeric string, calls the Tool and validates `structuredContent` against `outputSchema`. Fixtures are required because a pattern such as `^\d{2}/\d{2}/\d{4}$` cannot be satisfied by deriving a value from the schema. Mutating Tools run only with `--include-mutating`. The report is written with `canonicalJson` from `@seance/core`.

## Data Models

```typescript
interface RuntimeConfig {
  maxConcurrentCalls: number;   // default 2
  maxQueueLength: number;       // default 8
  stepTimeoutMs: number;        // default 10_000, max 30_000
  callTimeoutMs: number;        // default 60_000, max 120_000
  maxStringLength: number;      // global input cap, default 1_000
  maxExtractedStringLength: number; // default 2_000
  maxRows: number;              // default 1_000
  maxResultBytes: number;       // default 256 KiB
}

type RuntimeErrorCode =
  | 'INPUT_INVALID' | 'STEP_TIMEOUT' | 'TARGET_NOT_FOUND' | 'NAVIGATION_FAILED'
  | 'HTTP_ERROR' | 'EXTRACT_MISMATCH' | 'OUTPUT_INVALID' | 'BUSY';

type StartupErrorCode = 'MANIFEST_UNREADABLE' | 'TARGET_NOT_ALLOWED' | 'USAGE';

interface ExorcismEntry { tool: string; result: 'pass' | 'fail'; durationMs: number; errorCode?: string }
```

## Error Handling

- Startup errors print their code and issues to stderr and exit non-zero (Requirements 1, 2, 12).
- Call errors are `RuntimeError`s caught in one place in `server.ts` and turned into `isError` results. Unexpected exceptions become a generic `NAVIGATION_FAILED` or `OUTPUT_INVALID` per origin of failure, never a stack trace.
- A read-only Call that fails with `STEP_TIMEOUT` is retried once with a new context, inside the same time budget.

## Correctness Properties

Property-based tests use fast-check. Fast properties use a fake `PageDriver` and pure modules (many runs). Slow properties use Chromium and the legacy app on a random port (25 runs at most, state reset between runs).

1. **Catalog fidelity.** For any generated manifest, `tools/list` returns one entry per Tool in order, each `inputSchema` deep-equal to `toMcpInputSchema(tool)` and `readOnlyHint` equal to `!mutating`. **Validates: Requirements 3.1, 3.2, 3.3, 3.4, 3.5, 3.6**
2. **Rejection before browser.** For any argument object that fails the input schema (wrong type, missing required, extra key, oversized string), the Call returns `INPUT_INVALID` and a spy launcher records zero launches and zero gate acquisitions. **Validates: Requirements 4.2, 4.3, 4.4**
3. **Length before pattern.** For any string longer than the cap and any pattern, validation rejects without evaluating the pattern (a pattern spy is never invoked). **Validates: Requirements 4.5**
4. **Rejected values are not echoed.** For any rejected argument, no error message contains the offending value. **Validates: Requirements 4.6, 8.6**
5. **Origin invariance.** For any string input substituted into any path template of a generated manifest, the URL the driver receives has the Target origin, or substitution fails with a typed error. **Validates: Requirements 2.6, 5.2, 9.4**
6. **Step order and skipping.** With a fake driver, the recorded driver calls equal the expected sequence derived from the steps and the supplied optional inputs: manifest order, with `fill` and `select` omitted exactly for omitted optional inputs. **Validates: Requirements 5.1, 5.5, 5.6**
7. **Status mapping.** For any navigation status, the Executor fails with `HTTP_ERROR` exactly when the status is 400 or above. **Validates: Requirements 5.3**
8. **Output typing.** For any table cell text and declared output type, conversion either yields a value of that type or fails with `EXTRACT_MISMATCH`, and a result that passes the Executor always validates against `outputSchema`. **Validates: Requirements 5.15, 5.16, 5.17, 8.1**
9. **Request guard.** For any request URL, the route guard continues it only if its scheme is `http:` or `https:` and its origin equals the Target origin. **Validates: Requirements 6.4**
10. **Host classification.** For any IP address, the target policy refuses it exactly when it is loopback, private, link-local or unspecified and the host is not allowed. **Validates: Requirements 2.2, 2.3, 2.4**
11. **Concurrency bound.** For any number of simultaneous Calls with a fake executor of random latency, at most 2 run at once, the queue never exceeds its limit, excess Calls get `BUSY`, and every slot is released. **Validates: Requirements 7.1, 7.2, 7.3, 7.4**
12. **Context hygiene.** For any sequence of Calls, including failing ones, the number of contexts closed equals the number opened. **Validates: Requirements 6.2, 6.7**
13. **Bounded output.** For any extracted data above a cap, the result is `OUTPUT_INVALID`, never a truncated success. **Validates: Requirements 9.2**
14. **Log privacy.** For any Call, no log line contains an argument value or extracted text. **Validates: Requirements 11.1, 11.2**
15. **Create then search (integration).** For any valid generated input, `create_record` followed by `search_records` on the same document number returns that record, and a second `create_record` with that number returns `isError: true`. **Validates: Requirements 5, 8.7, 13.3**
16. **Report determinism.** For any set of Exorcism entries, the report serializes identically regardless of insertion order and contains no input values. **Validates: Requirements 13.5, 13.6**

## Testing Strategy

- **Fast suite** (`npm run test -w @seance/mcp-runtime`): examples plus properties 1 to 14 and 16, no browser.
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
6. **Chromium sandbox as non-root.** Measured runs used `--no-sandbox` as root; check the sandbox under `pwuser`, and document any flag that stays disabled.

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
