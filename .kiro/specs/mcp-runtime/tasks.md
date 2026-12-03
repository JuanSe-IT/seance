# Implementation Plan

Each task lists the requirements it covers. A task is done when its checks pass. A failing property is a finding: fix the code, and never weaken the property.

- [ ] 1. Scaffold the package and verify the SDK
  - Create `packages/mcp-runtime` (`@seance/mcp-runtime`, ESM, Node 24, `bin: seance`), `tsconfig.json`, scripts `test`, `test:pbt`, `typecheck`, `build`, `lint`
  - Add pinned dependencies `@modelcontextprotocol/sdk` (1.x) and `playwright`, then run `npm audit --omit=dev` (announce the install lock first)
  - Write a throwaway probe that confirms `outputSchema`, `structuredContent` and stateless Streamable HTTP with the pinned SDK and Zod 4, and record the results in the design's verification notes
  - _Requirements: 3.3, 8.2, 10.3_

- [ ] 2. Errors, configuration and logging
  - [ ] 2.1 Implement `errors.ts` (`RuntimeError`, stable codes), `config.ts` (limits with upper bounds) and `logger.ts` (stderr only, tool name, duration, outcome, code)
    - _Requirements: 6.6, 8.5, 11.1, 11.3_
  - [ ] 2.2 Write tests for the log format, including a property that no argument value reaches a log line
    - **Property 14: Log privacy**
    - _Requirements: 11.1, 11.2_

- [ ] 3. Validation
  - [ ] 3.1 Implement `input-validator.ts` (length and undeclared-key pre-check, then JSON Schema validation) and `output-validator.ts` (schema, row, string and size caps)
    - Ask for approval of `ajv` as a runtime dependency before adding it
    - _Requirements: 4.2, 4.3, 4.4, 4.5, 4.6, 8.1, 8.3, 9.2_
  - [ ] 3.2 Write property tests for rejection, length-before-pattern, no value echo and bounded output
    - **Property 2: Rejection before browser** (validator part)
    - **Property 3: Length before pattern**
    - **Property 4: Rejected values are not echoed**
    - **Property 13: Bounded output**
    - _Requirements: 4.2, 4.3, 4.4, 4.5, 4.6, 9.2_

- [ ] 4. Catalog
  - [ ] 4.1 Implement `catalog.ts` mapping each manifest tool to an MCP descriptor with `toMcpInputSchema` and annotations
    - _Requirements: 3.1, 3.2, 3.3, 3.4, 3.5, 3.6, 3.7_
  - [ ] 4.2 Write a property test over generated manifests, and an example test on the reference manifest
    - **Property 1: Catalog fidelity**
    - _Requirements: 3.1, 3.2, 3.4, 3.5, 3.6_

- [ ] 5. Step runner against a fake page
  - [ ] 5.1 Define `PageDriver` and implement `step-runner.ts`: path substitution, optional skipping, status check, text-to-type conversion, extraction into the output object, error mapping with step index and action
    - _Requirements: 5.1, 5.2, 5.3, 5.5, 5.6, 5.8, 5.9, 5.15, 5.16, 5.17, 5.18, 9.3, 9.4_
  - [ ] 5.2 Write a fake `PageDriver` and example tests for each action and each failure code
    - _Requirements: 5.3, 5.12, 5.13, 5.14, 5.17_
  - [ ] 5.3 Write property tests for step order and skipping, status mapping, output typing and origin invariance
    - **Property 5: Origin invariance**
    - **Property 6: Step order and skipping**
    - **Property 7: Status mapping**
    - **Property 8: Output typing**
    - _Requirements: 2.6, 5.1, 5.2, 5.3, 5.5, 5.6, 5.15, 5.16, 5.17, 8.1, 9.4_

- [ ] 6. Concurrency gate
  - [ ] 6.1 Implement `call-gate.ts`: semaphore, bounded FIFO queue, time budget that includes queue time, release in `finally`
    - _Requirements: 7.1, 7.2, 7.3, 7.4, 7.5_
  - [ ] 6.2 Write the property test with a fake executor of random latency
    - **Property 11: Concurrency bound**
    - _Requirements: 7.1, 7.2, 7.3, 7.4_

- [ ] 7. Request handling
  - [ ] 7.1 Implement `server.ts` with the low-level `Server`: `tools/list`, `tools/call` (validate, gate, execute, validate output, shape result), one place that turns errors into `isError` results, one retry for read-only `STEP_TIMEOUT`
    - _Requirements: 3.1, 4.1, 4.2, 4.3, 5.19, 8.1, 8.2, 8.3, 8.4, 8.5, 8.6, 8.7_
  - [ ] 7.2 Write tests with a fake executor and a spy launcher
    - **Property 2: Rejection before browser** (end to end through the handler)
    - _Requirements: 4.2, 4.3_

- [ ] 8. Target policy
  - [ ] 8.1 Implement `target-policy.ts` (resolve, classify, flag and environment allowance) and wire it into startup
    - _Requirements: 2.1, 2.2, 2.3, 2.4, 2.5_
  - [ ] 8.2 Write the classification property test and example tests for `169.254.169.254`, IPv4-mapped IPv6 and an allowed local host
    - **Property 10: Host classification**
    - _Requirements: 2.2, 2.3, 2.4_

- [ ] 9. Playwright driver
  - [ ] 9.1 Implement `playwright-driver.ts`: lazy shared browser, context per Call closed in `finally`, route guard, blocked downloads, permissions and service workers, per-step timeout, error mapping, crash recovery, shutdown
    - Resolve the Chromium sandbox question and document any disabled flag
    - _Requirements: 5.4, 5.7, 5.10, 5.11, 5.12, 5.13, 5.14, 6.1, 6.2, 6.3, 6.4, 6.5, 6.6, 6.7, 6.8, 6.9_
  - [ ] 9.2 Write the route-guard property test and a context-hygiene test with a stubbed browser
    - **Property 9: Request guard**
    - **Property 12: Context hygiene**
    - _Requirements: 6.2, 6.4, 6.7_
  - [ ] 9.3 Write integration tests against the legacy app on a random port: one per tool of the reference manifest, a redirect-off-origin case and a timeout case
    - _Requirements: 5, 6.4, 8.4_

- [ ] 10. Transports and CLI
  - [ ] 10.1 Implement `transports/stdio.ts`, `transports/http.ts` (stateless, `/mcp`, `/health`, body limit, loopback bind) and `cli.ts` (`serve`, `exorcise`, usage errors)
    - _Requirements: 1.1, 1.2, 1.3, 1.4, 10.1, 10.2, 10.3, 10.4, 10.5, 10.6, 10.7, 10.8, 12.1, 12.2, 12.3, 12.4_
  - [ ] 10.2 Write one stdio and one HTTP test with the SDK client (list, success, error)
    - _Requirements: 10.1, 10.3, 10.5_

- [ ] 11. Integration properties
  - Write the create-then-search property and the duplicate-create case against the real legacy app (25 runs at most, `/__reset` between runs)
    - **Property 15: Create then search**
    - _Requirements: 5, 8.7_

- [ ] 12. Exorcism
  - [ ] 12.1 Implement `exorcism/` (fixtures with unique token, MCP client over stdio, report with `canonicalJson`, `--include-mutating`) and `fixtures/legacy-exorcism.json`
    - _Requirements: 13.1, 13.2, 13.3, 13.4, 13.5, 13.6, 13.7, 13.8_
  - [ ] 12.2 Write the report determinism property and run the Exorcism against the legacy app
    - **Property 16: Report determinism**
    - _Requirements: 13.5, 13.6_

- [ ] 13. Kiro connection
  - [ ] 13.1 Add `.kiro/settings/mcp.json` registering the stdio server on `packages/core/examples/legacy-manifest.json` with relative paths, `autoApprove` for read-only tools only; verify relative paths in Kiro and fall back to `npm run -w @seance/mcp-runtime` if needed
    - _Requirements: 14.1, 14.2, 14.4, 14.5_
  - [ ] 13.2 Add the custom agent `.kiro/agents/medium.md` limited to the runtime's tools, no shell and no file writes
    - _Requirements: 14.3, 14.4_
  - [ ] 13.3 Call `search_records` from Kiro chat against the running legacy app and confirm the result
    - _Requirements: 14.1, 14.2_

- [ ] 14. Final checkpoint
  - Run `npm run lint`, `npm run typecheck`, `npm test` and `npm run test:pbt` for the package and the root, run `npm audit`, and confirm Docker image tag equals the pinned `playwright` version
  - _Requirements: all_
