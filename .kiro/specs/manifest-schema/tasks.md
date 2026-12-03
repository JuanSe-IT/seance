# Tasks: manifest-schema ("Spirit Manifest" v1)

Each task lists its requirements and, where relevant, the correctness properties from `design.md` it implements. A task is done when its checks pass; failing properties are fixed in the code, never weakened.

## Phase 1: Usable contract

#### TASK-001: Package scaffold and Zod check
**Requirements:** NFR-1, REQ-8.2
- [ ] Create `packages/core` with `package.json` (`@seance/core`, `type: module`, `engines` node 24), `tsconfig.json`, `tsconfig.build.json`
- [ ] Add pinned dependencies: `zod` (4.x). Dev: `ajv` (8.x), `fast-check`, `@fast-check/vitest`, `vitest`, `typescript`
- [ ] Scripts: `test`, `test:pbt`, `typecheck`, `build`, `schema` (emits the JSON Schema), `lint` (placeholder, as in the legacy package)
- [ ] Probe `z.toJSONSchema()` on a sample with strict objects, a discriminated union and a refinement, and record in the package README which constructs are not expressed
- [ ] Run `npm audit --omit=dev` and note the result

**Acceptance:** `npm install` succeeds from the root; `npm run typecheck -w @seance/core` passes.

#### TASK-002: Errors, limits and primitives
**Requirements:** REQ-1.2, REQ-1.3, REQ-2.3, REQ-5, REQ-6.2, REQ-6.3, REQ-9.2
- [ ] `errors.ts`: `ManifestError`, `ManifestIssue`, code unions
- [ ] `limits.ts`: all caps in one place
- [ ] `primitives.ts`: UTC instant, semver, base URL, safe text, snake_case name
- [ ] `paths.ts`: path-template schema, `extractPlaceholders`, `substitutePath` (REQ-5.4)
- [ ] Example tests for each primitive, including the hostile path cases

**Acceptance:** tests pass; path rejection cases from REQ-5.2 are covered.

#### TASK-003: JSON Schema subset, targets and steps
**Requirements:** REQ-3, REQ-4
- [ ] `json-schema-subset.ts`: scalar property union, `InputSchema`, `OutputSchema` with their consistency checks
- [ ] `target.ts`, `steps.ts`: strict discriminated unions as defined in the design
- [ ] Example tests: one accepted and one rejected case per keyword, per step action and per target strategy

**Acceptance:** tests pass; unknown keys are rejected at every level (REQ-1.6).

#### TASK-004: Tool, manifest and cross-field rules
**Requirements:** REQ-1, REQ-2, REQ-6.1, REQ-6.4
- [ ] `schema.ts`: `ToolSchema`, `SpiritManifestSchema`, inferred types
- [ ] `rules.ts`: the ten cross-field rules, each with its stable issue code and a `path`
- [ ] Example tests: one failing manifest per rule, asserting the exact code and path; one test that several problems are all reported

**Acceptance:** every code in REQ-6.1 is produced by at least one test.

#### TASK-005: Parse, validate, limits and version
**Requirements:** REQ-1.5, REQ-6.2, REQ-9.1
- [ ] `parse.ts`: `parseManifest`, `validateManifest` sharing one routine; size check before `JSON.parse`; version check before structure
- [ ] Example tests for `MANIFEST_TOO_LARGE`, `MANIFEST_INVALID_JSON`, `MANIFEST_UNSUPPORTED_VERSION`, `MANIFEST_INVALID`

**Acceptance:** error codes are stable and never derived from message text.

#### TASK-006: Canonical serialization
**Requirements:** REQ-7
- [ ] `serialize.ts`: `serializeManifest` with sorted keys, preserved arrays, two-space indent, one trailing newline
- [ ] Example tests: key order independence, array order preserved, trailing newline, fixed point

**Acceptance:** tests pass.

#### TASK-007: Reference manifest and entry point
**Requirements:** REQ-10, NFR-1.2
- [ ] `examples/legacy-manifest.json` in canonical form (from the design)
- [ ] `src/index.ts` exporting the public API and types
- [ ] Test: the example parses, is byte-identical to its own canonical serialization, and its tools satisfy the closure rules

**Acceptance:** `npm run test -w @seance/core` passes. This is the first usable checkpoint: parse, validate, serialize and the reference manifest.

## Phase 2: Derived schemas

#### TASK-008: MCP input schema and emitted JSON Schema
**Requirements:** REQ-8
- [ ] `mcp.ts`: `toMcpInputSchema` (deep copy)
- [ ] `json-schema.ts`: `spiritManifestJsonSchema()` via `z.toJSONSchema()`
- [ ] `scripts/emit-schema.ts` and the `schema` script write `schema/spirit-manifest.schema.json`; commit the file
- [ ] Test: committed file equals a fresh emission (drift check)
- [ ] Package README section listing rules the emitted schema cannot express (REQ-8.4)

**Acceptance:** tests pass; the artifact is committed.

## Phase 3: Property-based tests

#### TASK-009: Generators and structural properties
**Requirements:** REQ-1, REQ-2, REQ-7; **Properties:** 1, 2, 3, 10
- [ ] `test/arbitraries.ts`: composes valid manifests from valid parts (model simpler than the validator)
- [ ] Property 1: generated manifests are valid
- [ ] Property 2: round trip
- [ ] Property 3: fixed point and key-order independence
- [ ] Property 10: wrong version and unknown keys are rejected

**Acceptance:** `npm run test:pbt -w @seance/core` passes with at least 100 runs each.

#### TASK-010: Validation properties
**Requirements:** REQ-2, REQ-5, REQ-6, REQ-9; **Properties:** 5, 6, 7, 8, 9
- [ ] Mutation helpers that break exactly one rule in a valid manifest
- [ ] Property 5: closure mutations are rejected with the matching code
- [ ] Property 6: names (duplicates, non-snake_case)
- [ ] Property 7: hostile paths
- [ ] Property 8: inert substitution
- [ ] Property 9: bounds

**Acceptance:** all pass; any failing property is recorded and fixed in the code.

#### TASK-011: Schema properties with an independent validator
**Requirements:** REQ-3, REQ-8; **Properties:** 4, 11, 12
- [ ] Property 4: input schemas compile under Ajv (2020-12), accept generated values, reject extra and missing-required properties
- [ ] Property 11: generated manifests validate against the emitted schema; unknown keys fail
- [ ] Property 12: the reference manifest passes every check

**Acceptance:** all pass; Ajv appears only in dev dependencies and test files.

## Phase 4: Quality gates

#### TASK-012: Gates and commits
**Requirements:** NFR-1
- [ ] `npm run typecheck`, `npm run test`, `npm run build` pass for `@seance/core`
- [ ] No Playwright or network import anywhere in the module
- [ ] One commit per phase, staging explicit paths and reading `git diff --cached` first

**Acceptance:** all gates green; commits follow Conventional Commits.

## Definition of Done
- [ ] All tasks complete and all 12 properties implemented
- [ ] Reference manifest and emitted JSON Schema committed
- [ ] `npm run typecheck`, `npm run test`, `npm run build` pass for `@seance/core`
- [ ] Committed to local git

## Traceability
| Task | Requirements | Properties |
|---|---|---|
| 001 | NFR-1, REQ-8.2 | |
| 002 | REQ-1.2, 1.3, 2.3, 5, 6.2, 6.3, 9.2 | |
| 003 | REQ-3, REQ-4 | |
| 004 | REQ-1, REQ-2, REQ-6.1, 6.4 | |
| 005 | REQ-1.5, REQ-6.2, REQ-9.1 | |
| 006 | REQ-7 | |
| 007 | REQ-10, NFR-1.2 | 12 (partly) |
| 008 | REQ-8 | |
| 009 | REQ-1, 2, 7 | 1, 2, 3, 10 |
| 010 | REQ-2, 5, 6, 9 | 5, 6, 7, 8, 9 |
| 011 | REQ-3, REQ-8 | 4, 11, 12 |
| 012 | NFR-1 | |
