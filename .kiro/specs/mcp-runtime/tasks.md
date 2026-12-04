# Implementation Plan: MCP Runtime

## Overview

The runtime is built from the inside out. Pure modules come first (errors, validation, catalog, step runner, call gate) and are tested without a browser. Request handling, startup policy and the Playwright driver follow, then the transports and command line, the Exorcism and the Kiro registration. Each task builds on the previous ones and ends wired into the package entry point or the command line, so no module is left orphaned.

A failing property is a finding: fix the code, and never weaken the property. Tests that need Chromium are named `*.integration.test.ts` and run in the slow suite.

## Tasks

- [x] 1. Scaffold the package and verify the SDK
  - [x] 1.1 Create `packages/mcp-runtime` (`@seance/mcp-runtime`, ESM, Node 24, `bin: seance`)
    - Add `tsconfig.json`, scripts `test`, `test:pbt`, `typecheck`, `build`, `lint`, and an `src/index.ts` entry point
    - _Requirements: 12.1_
  - [x] 1.2 Add pinned dependencies `@modelcontextprotocol/sdk` (1.x), `playwright` and `ajv` (8.x), and run `npm audit --omit=dev`
    - Announce the install lock before installing, and commit the lockfile
    - Record in the package README that `ajv` is a direct runtime dependency because Zod cannot consume the manifest's runtime JSON Schemas, and that the validator sits behind a two-method interface so it can be swapped
    - _Requirements: 4.2, 8.1_
  - [x] 1.3 Write a throwaway probe that confirms `outputSchema`, `structuredContent` and stateless Streamable HTTP (including the answer to `GET`) with the pinned SDK and Zod 4
    - Record the results as a short "Verification notes" section in the package README, then delete the probe
    - _Requirements: 3.3, 8.2, 10.3, 10.9_

- [x] 2. Errors, configuration and logging
  - [x] 2.1 Implement `errors.ts` (`RuntimeError`, `StartupError`, stable codes), `config.ts` (defaults and upper bounds for timeouts, concurrency, queue and size caps) and `logger.ts` (stderr only: tool name, duration, outcome, code)
    - _Requirements: 6.6, 8.5, 11.1, 11.3, 11.4_
  - [x] 2.2 Write a property test that no argument value or extracted text reaches a log line
    - **Property 14: Log privacy**
    - **Validates: Requirements 11.1, 11.2**

- [x] 3. Validation
  - [x] 3.1 Implement `input-validator.ts` behind a `compile(schema)` / `validate(value)` interface backed by `ajv`
    - Stage 1: pre-check of string lengths against the global cap and `maxLength`, and of undeclared keys, before any `pattern` runs
    - Stage 2: JSON Schema validation (`required`, `anyOf`, types, `enum`, `format`, bounds, `pattern`)
    - Stage 3: substitution of every path template with `substitutePath`, mapping `PathSubstitutionError` to `INPUT_INVALID`, and returning the substituted paths with the validated input
    - Treat omitted arguments as an empty object, list failing properties by name and rule, and never include the rejected value
    - _Requirements: 4.2, 4.3, 4.4, 4.5, 4.6, 4.7, 4.8_
  - [x] 3.2 Implement `output-validator.ts` (output schema, string length, row count and total size caps) returning `OUTPUT_INVALID` instead of truncating
    - _Requirements: 8.1, 8.3, 9.1, 9.2_
  - [x] 3.3 Write property tests for the validators
    - **Property 2: Rejection before browser** (validator part)
    - **Property 3: Length before pattern**
    - **Property 4: Rejected values are not echoed**
    - **Property 13: Bounded output**
    - **Validates: Requirements 4.2, 4.3, 4.4, 4.5, 4.6, 9.2**

- [x] 4. Catalog
  - [x] 4.1 Implement `catalog.ts` mapping each manifest tool to an MCP descriptor with `toMcpInputSchema`, the unchanged `outputSchema` and annotations (`readOnlyHint` from `mutating`, `destructiveHint` and `openWorldHint` false)
    - Expose only manifest tools, with the same list for the life of the process
    - _Requirements: 3.1, 3.2, 3.3, 3.4, 3.5, 3.6, 3.7, 3.8_
  - [x] 4.2 Write a property test over generated manifests and an example test on the reference manifest
    - **Property 1: Catalog fidelity**
    - **Validates: Requirements 3.1, 3.2, 3.4, 3.5, 3.6**

- [x] 5. Step runner against a fake page
  - [x] 5.1 Define `PageDriver` in `page-driver.ts` and implement `step-runner.ts`
    - Run steps in order and stop at the first failure, attaching `stepIndex` and `action` to the error
    - Skip `fill` and `select` for omitted optional inputs
    - Apply the navigation status rule (400 or above is `HTTP_ERROR`) to `goto` and `click`
    - Normalize all text read from a page (trim, collapse whitespace, remove one trailing colon for labels and headers), match exactly and case-sensitively, convert with strict parsing, and yield an empty list for an absent table with `onMissing: "empty"`
    - Use only the substituted paths produced by the validator, and take selectors and hosts only from the manifest
    - _Requirements: 5.1, 5.2, 5.3, 5.5, 5.6, 5.8, 5.9, 5.15, 5.16, 5.17, 5.18, 5.20, 9.3, 9.4_
  - [x] 5.2 Write a fake `PageDriver` that can inject each failure cause, and example tests for each action and each failure code
    - _Requirements: 5.3, 5.12, 5.13, 5.14, 5.17, 5.18_
  - [x] 5.3 Write property tests for step order and skipping, status mapping, output typing and origin invariance
    - **Property 5: Origin invariance**
    - **Property 6: Step order and skipping**
    - **Property 7: Status mapping**
    - **Property 8: Output typing**
    - **Validates: Requirements 2.6, 5.1, 5.2, 5.3, 5.5, 5.6, 5.15, 5.16, 5.17, 8.1, 9.4**
  - [x] 5.4 Write a property test that separates a missing or ambiguous target from a timeout, and that no step after a failing step runs
    - **Property 20: Missing target versus timeout**
    - **Validates: Requirements 5.1, 5.12, 5.13, 5.14**
  - [x] 5.5 Write a property test for text normalization of labels and headers
    - **Property 23: Text normalization**
    - **Validates: Requirements 5.15, 5.16, 5.17, 5.20**

- [x] 6. Concurrency gate
  - [x] 6.1 Implement `call-gate.ts`: counting semaphore (default 2), bounded FIFO queue (default 8), immediate `BUSY` when the queue is full, a Call budget that starts on arrival and includes queue time, removal of an expired queued Call with `STEP_TIMEOUT` before any browser or context is opened, and slot release in `finally`
    - _Requirements: 7.1, 7.2, 7.3, 7.4, 7.5, 7.6_
  - [x] 6.2 Write the property test with a fake executor of random latency
    - **Property 11: Concurrency bound**
    - **Validates: Requirements 7.1, 7.2, 7.3, 7.4**
  - [x] 6.3 Write the queue timeout property test with fake timers
    - **Property 18: Queue timeout without browser**
    - **Validates: Requirements 7.5, 7.6**

- [x] 7. Checkpoint - Pure modules
  - Ensure all tests pass, ask the user if questions arise.

- [x] 8. Request handling
  - [x] 8.1 Implement `executor.ts`: the `Executor` interface, `PlaywrightExecutor` over an injected driver factory, and the wrapper that retries a read-only Call once in a new context after `STEP_TIMEOUT` while the Call budget has time left, and never retries a mutating Tool
    - _Requirements: 5.1, 5.19_
  - [x] 8.2 Implement `server.ts` with the low-level `Server`
    - `tools/list` from the catalog, and `tools/call` that validates, passes the gate, executes, validates the output and shapes the result as `structuredContent` plus a JSON text block
    - One catch-all that turns errors into `isError` results: step failures carry `tool`, `stepIndex`, `action`, `code`, `message`; non-step failures (`INPUT_INVALID`, `BUSY`, `OUTPUT_INVALID`, `STEP_TIMEOUT` while queued or at the Call budget) carry only `tool`, `code`, `message`
    - Build messages from fixed templates, map unexpected exceptions to a code from the closed list of eight with no stack trace, report a legacy-side rejection as a failed Call, and return a protocol error for an unknown tool name
    - _Requirements: 3.1, 4.1, 4.2, 4.3, 8.1, 8.2, 8.3, 8.4, 8.5, 8.6, 8.7, 8.8, 8.9_
  - [x] 8.3 Write handler tests with a fake executor and spy launcher and gate
    - **Property 2: Rejection before browser** (end to end through the handler)
    - **Property 17: Substitution failure before browser**
    - **Validates: Requirements 4.2, 4.3, 4.4, 4.8**
  - [x] 8.4 Write a property test for the two error body shapes
    - **Property 19: Error body shape**
    - **Validates: Requirements 8.4, 8.5, 8.8, 8.9**
  - [x] 8.5 Write a property test for retry of read-only Calls only, using fake timers and fake step outcomes
    - **Property 22: Retry only for read-only Calls**
    - **Validates: Requirements 5.19**

- [x] 9. Manifest loading and target policy
  - [x] 9.1 Implement `manifest-loader.ts`: read the file once, call `parseManifest`, print the error code and each issue's path and message to standard error for a `ManifestError`, and use `MANIFEST_UNREADABLE` for an unreadable file
    - _Requirements: 1.1, 1.2, 1.3, 1.4_
  - [x] 9.2 Implement `target-policy.ts`
    - Accept only `http:` and `https:`, resolve with `dns.lookup({ all: true })`, classify each address as public, loopback, private, link-local or unspecified, and reduce IPv4-mapped IPv6 addresses to their embedded IPv4 address first
    - Refuse with `TARGET_NOT_ALLOWED` for a non-public address that is not allowed and for a host that does not resolve
    - Honor `--allow-local-target <host>` and `SEANCE_ALLOWED_TARGETS`
    - _Requirements: 2.1, 2.2, 2.3, 2.4, 2.5, 2.7, 2.8_
  - [x] 9.3 Write example tests for the loader: each `ManifestError` code, unreadable file, and a single read
    - _Requirements: 1.2, 1.3, 1.4_
  - [x] 9.4 Write the classification property test and example tests for `169.254.169.254`, IPv4-mapped IPv6, an unresolvable host and an allowed local host
    - **Property 10: Host classification**
    - **Validates: Requirements 2.1, 2.2, 2.3, 2.4, 2.7**

- [x] 10. Playwright driver
  - [x] 10.1 Implement `playwright-driver.ts`, the only module that imports `playwright`
    - Lazy shared Chromium, a new context per Call closed in `finally`, a context route guard that continues only `http:` and `https:` requests on the Target origin, downloads, permissions, new windows and service workers denied
    - Target resolution by `getByRole`, `getByLabel`, `getByText` or `locator` with strict mode, auto-waiting only, and the error mapping table of the design
    - Per-step and per-Call timeouts, `disconnected` handling with a new browser for the next Call, and shutdown that closes every context and then the browser
    - Resolve the Chromium sandbox question under the non-root user and document any disabled flag and its reason in the package README
    - _Requirements: 5.4, 5.7, 5.10, 5.11, 5.12, 5.13, 5.14, 6.1, 6.2, 6.3, 6.4, 6.5, 6.6, 6.7, 6.8, 6.9_
  - [x] 10.2 Write the route-guard property test and the context-hygiene property test with a stubbed browser
    - **Property 9: Request guard**
    - **Property 12: Context hygiene**
    - **Validates: Requirements 6.2, 6.4, 6.7**
  - [x] 10.3 Write an example test for a browser crash followed by recovery on the next Call, with a stubbed browser
    - _Requirements: 6.8_
  - [x] 10.4 Write integration tests against the legacy app on a random port: one per tool of the reference manifest, a redirect-off-origin case and a timeout case
    - _Requirements: 5.4, 5.7, 6.4, 8.4_

- [ ] 11. Transports and command line
  - [x] 11.1 Implement `transports/stdio.ts` and `transports/http.ts`
    - HTTP is stateless: each `POST /mcp` creates a `Server` and a transport with no session id, handles the request and closes both
    - Answer 405 with a JSON-RPC error body for other methods on `/mcp`, 413 for bodies above 64 KiB (counting bytes while reading, never buffering the full body), 404 for other paths, and `GET /health` with `{ "status": "ok" }` and no manifest content
    - Bind to `127.0.0.1` unless the operator names another interface, and never implement the HTTP+SSE transport
    - _Requirements: 10.1, 10.2, 10.3, 10.4, 10.5, 10.6, 10.7, 10.8, 10.9, 10.10_
  - [x] 11.2 Implement `cli.ts` with `serve` and `exorcise`
    - Options: `--manifest`, `--http`, `--host`, `--allow-local-target`, `--include-mutating`, `--fixtures`, `--max-concurrent`, `--max-queue`, `--step-timeout`, `--call-timeout`; a missing, unknown or invalid argument, or a timeout above its maximum, prints a usage message with the code `USAGE` and exits non-zero
    - Startup order: validate arguments, load the manifest, apply the target host policy, then open the transport and browser
    - On SIGINT or SIGTERM stop accepting requests, close contexts and the browser, and exit with status 0
    - Export the public API from `src/index.ts`
    - _Requirements: 1.1, 1.5, 2.8, 6.6, 6.9, 12.1, 12.2, 12.3, 12.4, 12.5, 12.6_
  - [x] 11.3 Write the HTTP body size property test with an in-process server and a spy handler
    - **Property 21: HTTP body size limit**
    - **Validates: Requirements 10.6**
  - [ ] 11.4 Write example tests for the transports and command line
    - 405 for non-`POST` on `/mcp` and 404 for other paths, `/health`, loopback bind
    - `USAGE` exit for missing, unknown and invalid arguments, and for limits above their maximum
    - Startup ordering: an invalid manifest or a refused target opens no transport and launches no browser
    - SIGINT and SIGTERM shutdown with exit status 0
    - _Requirements: 1.5, 6.6, 10.5, 10.7, 10.8, 10.10, 12.4, 12.5, 12.6_
  - [x] 11.5 Write one stdio test and one HTTP test with the SDK client that check `tools/list`, one success and one `isError` result
    - _Requirements: 10.1, 10.3, 10.5_

- [x] 12. Integration property
  - [x] 12.1 Write the create-then-search property and the duplicate-create case against the real legacy app (25 runs at most, `/__reset` between runs)
    - **Property 15: Create then search**
    - **Validates: Requirements 5.1, 8.7, 13.3**

- [x] 13. Exorcism
  - [x] 13.1 Implement `exorcism/fixtures.ts`: load and parse the Fixture file, fail with `FIXTURE_UNREADABLE` or `FIXTURE_INVALID_JSON` before any Tool is called, and replace the `{{unique}}` token with a fresh numeric string
    - _Requirements: 13.2, 13.4, 13.10_
  - [x] 13.2 Implement `exorcism/report.ts`: entries with tool name, `pass`, `fail` or `skipped`, duration and error code, written as `exorcism-report.json` with `canonicalJson`, and no inputs or extracted values
    - _Requirements: 13.5, 13.6_
  - [x] 13.3 Implement `exorcism/run.ts`: spawn the runtime over stdio and connect with the SDK `Client`, record `skipped` for mutating Tools unless `--include-mutating` is passed, record `FIXTURE_MISSING` for a Tool without a fixture, call each Tool, check that the result is not an error and that `structuredContent` validates against `outputSchema`, run every Tool even after a failure, exit non-zero if any failed, and close the child and the connection in `finally`
    - _Requirements: 13.1, 13.2, 13.3, 13.7, 13.8, 13.9_
  - [x] 13.4 Add `fixtures/legacy-exorcism.json` with one valid input per tool of the reference manifest, using the unique token for document numbers
    - _Requirements: 13.2, 13.4_
  - [x] 13.5 Write the report determinism property test over pass, fail and skipped entries
    - **Property 16: Report determinism**
    - **Validates: Requirements 13.5, 13.6**
  - [x] 13.6 Write example tests for an unreadable fixture file, an invalid JSON fixture file (no Tool is called), `FIXTURE_MISSING`, and `skipped` entries without `--include-mutating`
    - _Requirements: 13.2, 13.8, 13.10_
  - [x] 13.7 Write an integration test that runs the Exorcism with `--include-mutating` against the legacy app and checks the report and exit status
    - _Requirements: 13.1, 13.3, 13.5, 13.7, 13.9_

- [ ] 14. Kiro connection
  - [ ] 14.1 Add `.kiro/settings/mcp.json` registering the stdio server on `packages/core/examples/legacy-manifest.json` with relative paths only and no secrets, and `autoApprove` listing only read-only tool names
    - Fall back to an `npm run -w @seance/mcp-runtime` command if relative paths do not resolve in Kiro
    - _Requirements: 14.1, 14.2, 14.4, 14.5_
  - [ ] 14.2 Add the custom agent `.kiro/agents/medium.md` limited to the runtime's tools, with no shell and no file writes, and a name and description that state its function only
    - _Requirements: 14.3, 14.4_
  - [ ] 14.3 Write a test that reads the registration and the agent and checks relative paths, no secrets, `autoApprove` equal to the manifest's read-only tool names, and no shell or write capability
    - _Requirements: 14.1, 14.2, 14.3_

- [x] 16. Hardening before the public `/mcp`
  - [x] 16.1 Lower the default call budget to 45 seconds, below the CDN origin read timeout, and test the default
    - _Requirements: 6.6, 7.5_
  - [x] 16.2 Refuse at startup a manifest whose pattern can backtrack exponentially, with a test that `seance serve` exits with `MANIFEST_INVALID` for `^(a+)+$`
    - _Requirements: 1.2, 1.6, 4.5_
  - [x] 16.3 Probe the browser at startup, refuse to start with `BROWSER_UNAVAILABLE`, log a one-line cause without URLs or inputs, and document the sandbox trade-off in the package README
    - _Requirements: 6.1, 6.10, 6.11_

- [ ] 15. Final checkpoint - Ensure all tests pass
  - Run `npm run lint`, `npm run typecheck`, `npm test` and `npm run test:pbt` for the package and the root, run `npm audit`, and confirm the Docker image tag equals the pinned `playwright` version
  - Ensure all tests pass, ask the user if questions arise.
  - _Requirements: all_

## Notes

- Tasks marked with `*` are optional and can be skipped for a faster first version.
- Each property test lives in its own file (`*.pbt.test.ts`), so tasks in the same wave never write to the same file.
- Fast properties use a fake `PageDriver` and pure modules with at least 100 runs. Properties that need Chromium run at most 25 times with state reset between runs.
- The expected driver call sequence in Property 6 is built from the manifest steps by a simple list comprehension and never reuses `runSteps`.
- Each property test is tagged `Feature: mcp-runtime, Property <n>`.

## Task Dependency Graph

```json
{
  "waves": [
    { "id": 0, "tasks": ["1.1"] },
    { "id": 1, "tasks": ["1.2"] },
    { "id": 2, "tasks": ["1.3", "2.1"] },
    { "id": 3, "tasks": ["2.2", "3.1", "4.1", "5.1", "6.1"] },
    { "id": 4, "tasks": ["3.2", "4.2", "5.2", "6.2"] },
    { "id": 5, "tasks": ["3.3", "5.3", "5.4", "5.5", "6.3"] },
    { "id": 6, "tasks": ["7"] },
    { "id": 7, "tasks": ["8.1", "9.1", "9.2", "10.1", "13.1", "13.2", "13.4"] },
    { "id": 8, "tasks": ["8.2", "9.3", "9.4", "10.2", "10.3", "13.5"] },
    { "id": 9, "tasks": ["8.3", "8.4", "8.5", "10.4", "11.1"] },
    { "id": 10, "tasks": ["11.2", "11.3"] },
    { "id": 11, "tasks": ["11.4", "11.5", "12.1", "13.3", "14.1", "14.2"] },
    { "id": 12, "tasks": ["13.6", "13.7", "14.3"] },
    { "id": 13, "tasks": ["15"] }
  ]
}
```
