# Implementation Plan: scanner ("summon")

Each task names the requirements it implements and the correctness properties it tests (see `design.md`). A task is done when its checks pass; a failing property is fixed in the code, never weakened.

- [ ] 1. Package setup
  - Add `playwright` (the runtime's pinned version) to `@seance/core` dependencies; one install, lockfile committed (pending: the dependency resolves through the workspace today; the declaration waits for the shared install)
  - Add the subpath entry point `@seance/core/scanner`; keep `@seance/core` free of Node and browser imports
  - Export `checkPathTemplate` from the manifest module
  - Scripts: `test` (fast, excludes integration), `test:integration`, `summon`
  - _Requirements: 16.1, 16.3_

- [x] 2. Pure foundations
  - [x] 2.1 `errors.ts`, `types.ts` (options, limits with bounds, events, warnings), `text.ts` (normalization, words, camel case, CSS escaping, redaction)
    - _Requirements: 4.6, 7.3, 14.2, 14.3_
  - [x] 2.2 `address.ts`: IPv4 and IPv6 parsing and classification, mapped and NAT64 forms
    - **Property 1: Address classification**; examples for `169.254.169.254`, `::ffff:127.0.0.1`, `64:ff9b::a9fe:a9fe`, `0x7f.1`
    - _Requirements: 1.3_
  - [x] 2.3 `target-policy.ts`: Start URL validation, resolution through an injected resolver, allow list, pinning
    - **Property 2: Target policy decides before any request**, **Property 3: Deterministic pin**
    - _Requirements: 1.1 to 1.7_
  - [x] 2.4 `vocabulary.ts`, `links.ts`
    - **Property 5: Links**
    - _Requirements: 3.2, 3.3, 5.2_
  - [x] 2.5 `probe-values.ts`
    - **Property 6: Probe values**
    - _Requirements: 5.3 to 5.5_

- [x] 3. Compile phase (pure)
  - [x] 3.1 `observation.ts` data model
  - [x] 3.2 `compile/naming.ts`: tool names, property names, mutating guess
    - **Property 9: Names**
    - _Requirements: 8.1, 9.4, 9.5, 11, 12_
  - [x] 3.3 `compile/input-schema.ts`
    - **Property 7: Input schema inference**
    - _Requirements: 8.2 to 8.6_
  - [x] 3.4 `compile/templates.ts`
    - **Property 8: Templates round-trip**
    - _Requirements: 10.1 to 10.3_
  - [x] 3.5 `compile/tool.ts`, `compile/compile.ts`, with an Observation generator for tests
    - **Property 10: Every compiled manifest is valid**, **Property 11: Page text cannot change the structure**, **Property 12: Compilation is deterministic and independent of the Probe ID**, **Property 13: No Probe value leaks**
    - _Requirements: 6, 9, 10.4 to 10.6, 13_

- [x] 4. Egress proxy
  - `egress-proxy.ts`: loopback listener, Target-only forwarding to the Pinned address, CONNECT tunnels, hop-by-hop header removal, response and transfer limits, blocked-host log
  - **Property 4: The proxy only reaches the Target** (real sockets, no browser)
  - _Requirements: 2.1 to 2.7_

- [x] 5. Observe phase (browser)
  - [x] 5.1 `browser.ts`, `locators.ts` (`toLocator`, verified candidates)
    - _Requirements: 2.8, 7_
  - [x] 5.2 `snapshot.ts`
    - _Requirements: 4_
  - [x] 5.3 `submit.ts`, `crawler.ts`
    - _Requirements: 3, 5, 6.4_
  - [x] 5.4 `scan.ts`: orchestration, events, abort, cleanup in `finally`
    - _Requirements: 13, 14_

- [x] 6. Integration tests (slow suite)
  - Legacy application child process on a free port with reset enabled; fixture servers for edge cases
  - Reference check against `examples/legacy-manifest.json`, with the expected differences asserted
  - **Property 14: Scan determinism against the real application**, **Property 15: Scan then execute**, **Property 16: Redirects cannot leave the origin**
  - Edge cases: duplicate labels, unsupported required field, destructive link and form, hostile page text, start page not reachable, target not allowed
  - _Requirements: 2, 3, 6, 7, 10, 13_

- [x] 7. Command line
  - `cli.ts` and the `summon` script; argument parsing, exit codes, output to file or standard output
  - _Requirements: 15_

- [x] 8. Documentation and quality gates
  - Package README section for the scanner: usage, security model, limits
  - `typecheck`, `test`, `test:integration`, `build` pass for `@seance/core`; `npm audit --omit=dev`
  - _Requirements: 16_
