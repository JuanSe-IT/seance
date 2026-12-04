# Requirements: manifest-schema ("Spirit Manifest" v1)

## Overview
The Spirit Manifest is the typed, versioned contract between the scanner (producer) and the MCP runtime (consumer). It describes the tools of a legacy web application: the browser steps that run each flow and the JSON Schema of each tool's input and output. These requirements cover the `manifest` module of `@seance/core`. Rationale and detailed rules are in `design.md`; each requirement names the design section it comes from.

The module is pure: no I/O, no browser, no network.

## Glossary and notation
- **Module**: the `manifest` module of `@seance/core`.
- **Manifest**: a Spirit Manifest document (`manifest.json`).
- Acceptance criteria use EARS notation: `THE <system> SHALL <response>` (always), `WHEN <trigger>, THE <system> SHALL <response>` (event), `WHERE <feature or configuration>, ...` (optional feature), `IF <unwanted condition>, THEN THE <system> SHALL <response>` (unwanted behavior).

## Requirements

### REQ-1: Manifest structure and versioning
*Design: Manifest Shape, Field rules, Versioning.*
- REQ-1.1: THE Module SHALL require a manifest to have `manifestVersion` (the literal `"1"`), `generatedAt`, `scanner`, `target` and `tools`.
- REQ-1.2: THE Module SHALL require `generatedAt` to be a real UTC instant in the form `YYYY-MM-DDTHH:mm:ss.sssZ`, and SHALL NOT read a clock.
- REQ-1.3: THE Module SHALL require `scanner.version` to be semver, and `target.baseUrl` to be an absolute `http:` or `https:` URL with no user-info, query, fragment or trailing slash.
- REQ-1.4: THE Module SHALL require `tools` to have between 1 and 50 entries.
- REQ-1.5: IF a manifest has a `manifestVersion` other than `"1"`, THEN THE Module SHALL reject it with `MANIFEST_UNSUPPORTED_VERSION` and SHALL NOT attempt a best-effort read.
- REQ-1.6: IF a manifest contains an unknown key at any depth, THEN THE Module SHALL reject it.

### REQ-2: Tool definition and naming
*Design: Manifest Shape, Field rules.*
- REQ-2.1: THE Module SHALL require a tool to have `name`, `description`, `mutating`, `inputSchema`, `outputSchema` and `steps`.
- REQ-2.2: THE Module SHALL require `name` to match `^[a-z][a-z0-9]*(_[a-z0-9]+)*$` with at most 64 characters, and IF a name is used by more than one tool, THEN THE Module SHALL reject the manifest with `DUPLICATE_TOOL_NAME`.
- REQ-2.3: THE Module SHALL require `description` to have 1 to 1000 characters, and SHALL reject control characters in free text.
- REQ-2.4: THE Module SHALL require a tool to have between 1 and 50 steps.

### REQ-3: JSON Schema subset for inputs and outputs
*Design: JSON Schema Subset.*
- REQ-3.1: THE Module SHALL require a scalar property to be one of `string`, `integer`, `number`, `boolean`, always with a `description`.
- REQ-3.2: THE Module SHALL allow only the keywords per type listed in the design table, SHALL restrict `format` to `email`, `uri`, `date` or `date-time`, and SHALL require numeric keywords to be safe integers.
- REQ-3.3: THE Module SHALL require `pattern` to have at most 200 characters, to compile as a Unicode regular expression, to come with a `maxLength` of at most 200, and to contain no construct that can make matching slow (a repeated group that contains a quantifier or an alternation, a backreference, or more than two long-range quantifiers: `*`, `+`, `{n,}`, or `{n,m}` with m above 10), `enum` to have 1 to 100 distinct values of the property's type, and bounds to be consistent (`minLength <= maxLength`, `minimum <= maximum`).
- REQ-3.4: THE Module SHALL require an input schema to be a flat object with at most 30 properties, `additionalProperties: false`, an optional `required` list and an optional `anyOf` list of `{ required }` alternatives, and IF `required` or `anyOf` references an undeclared property, THEN THE Module SHALL reject it with `REQUIRED_NOT_DECLARED`.
- REQ-3.5: THE Module SHALL require an output schema to be an object whose properties are scalars or lists of flat objects of scalars, with `additionalProperties: false` and a `required` list.

### REQ-4: Targets and steps
*Design: Targets, Steps.*
- REQ-4.1: THE Module SHALL define a target as a discriminated union on `strategy`: `role` (role from the fixed list, optional `name`, optional `exact`), `label`, `text` (each with `value` and optional `exact`) or `css` (`value`), with values of at most 200 characters.
- REQ-4.2: THE Module SHALL define a step as a discriminated union on `action` with exactly these actions: `goto`, `fill`, `select`, `click`, `waitForUrl`, `waitForVisible`, `extractFields`, `extractTable`, each with the fields in the design.
- REQ-4.3: THE Module SHALL define `extractFields.fields[]` as `{ label, into }`, and `extractTable` with `into`, `columns[]` of `{ header, into }`, and `onMissing` of `"fail"` (default) or `"empty"`.

### REQ-5: Path templates and origin safety
*Design: Path templates.*
- REQ-5.1: THE Module SHALL require `goto.path` and `waitForUrl.path` to start with a single `/`, and SHALL allow a query string.
- REQ-5.2: IF a path contains a scheme, a leading `//`, a backslash, a `..` segment, whitespace, a control character, or any character outside letters, digits and `/ ? & = % . _ ~ - { }`, THEN THE Module SHALL reject it.
- REQ-5.3: IF a `{placeholder}` does not name a declared, required input property, THEN THE Module SHALL reject the manifest with `UNKNOWN_PLACEHOLDER`.
- REQ-5.4: THE Module SHALL provide a template substitution helper that applies `encodeURIComponent` to each value, so that a value can never add a path segment, a query parameter or a host.
- REQ-5.5: IF a value is missing, is empty, or would make a path segment `.` or `..`, THEN THE helper SHALL reject it with a typed error and a stable code, because browsers resolve those segments and would leave the intended path.

### REQ-6: Cross-field validation and error reporting
*Design: Cross-field Rules, Public API.*
- REQ-6.1: THE Module SHALL enforce the rules `DUPLICATE_TOOL_NAME`, `UNKNOWN_PARAM`, `UNKNOWN_PLACEHOLDER`, `UNKNOWN_OUTPUT`, `OUTPUT_NOT_PRODUCED`, `OUTPUT_PRODUCED_TWICE`, `TYPE_MISMATCH`, `REQUIRED_NOT_DECLARED`, `MUTATING_WITHOUT_STEPS` and `STEP_ORDER` as defined in the design.
- REQ-6.2: WHEN `parseManifest(json)` finds a problem, THE Module SHALL throw `ManifestError` with a stable `code`; `validateManifest(value)` SHALL NOT throw and SHALL return the issues; both SHALL use one validation routine.
- REQ-6.3: THE Module SHALL give every issue a `path` (JSON-pointer style), a stable `code` and a message, and SHALL use the code `SCHEMA` for structural failures.
- REQ-6.4: THE Module SHALL report all issues of the failing stage, not only the first, and SHALL validate in two stages: structure first, then cross-field rules only when the structure is valid, because those rules need well-formed data.

### REQ-7: Canonical serialization
*Design: Canonical Serialization.*
- REQ-7.1: WHEN `serializeManifest` runs, THE Module SHALL sort object keys by Unicode code point at every depth, keep array order, use two-space indentation and `\n` line endings, and end with exactly one newline.
- REQ-7.2: THE Module SHALL produce serialization that is independent of key insertion order.
- REQ-7.3: THE Module SHALL guarantee that `parseManifest(serializeManifest(m))` equals `m`, and that serializing the parsed result gives identical text (fixed point).

### REQ-8: Derived schemas
*Design: Public API, Dependencies, Verification Notes.*
- REQ-8.1: WHEN `toMcpInputSchema(tool)` is called, THE Module SHALL return a deep copy of the tool's input schema.
- REQ-8.2: WHEN `spiritManifestJsonSchema()` is called, THE Module SHALL return the manifest's JSON Schema (draft 2020-12), emitted from the Zod schema with `z.toJSONSchema()`, and SHALL NOT use `zod-to-json-schema`.
- REQ-8.3: THE Module SHALL commit the emitted schema at `packages/core/schema/spirit-manifest.schema.json`, and a test SHALL fail if it differs from a fresh emission.
- REQ-8.4: THE Module SHALL list, in the package documentation, the rules that the emitted JSON Schema cannot express.

### REQ-9: Limits and hostile input
*Design: Field rules, Known Limits.*
- REQ-9.1: IF JSON text is over 1 MiB, THEN THE Module SHALL reject it with `MANIFEST_TOO_LARGE` before `JSON.parse`; IF text is not JSON, THEN THE Module SHALL reject it with `MANIFEST_INVALID_JSON`.
- REQ-9.2: THE Module SHALL cap the length of every free-text field and SHALL reject control characters in it.
- REQ-9.3: THE Module SHALL treat manifest content as data, SHALL NOT evaluate it, and SHALL NOT build a URL that leaves `target.baseUrl`.

### REQ-10: Reference manifest
*Design: Reference Manifest.*
- REQ-10.1: THE Module SHALL ship `packages/core/examples/legacy-manifest.json`, which describes the three flows of "Registro Civil 1999" (create, search, change status as one two-step tool).
- REQ-10.2: THE reference manifest SHALL parse, SHALL be stored in canonical form, and SHALL pass every rule in REQ-6.

### NFR-1: Quality and conventions
- NFR-1.1: THE Module SHALL use TypeScript strict, ESM only and Zod 4 as the single schema source; `ajv` SHALL be a test-only dev dependency; all dependencies SHALL be pinned.
- NFR-1.2: THE Module SHALL export public types and functions from `packages/core/src/index.ts`, keep files under about 300 lines, and keep tests next to the code (`*.test.ts`, `*.pbt.test.ts`).
- NFR-1.3: THE Module SHALL pass `npm run typecheck`, `npm run test` and `npm run build` for `@seance/core`.

## Correctness properties
The twelve properties in `design.md` (Correctness Properties) are implemented as property-based tests and traced in `tasks.md`.

## Traceability
| Area | Requirements | Design sections |
|---|---|---|
| Structure, versioning | REQ-1 | Manifest Shape, Versioning |
| Tools | REQ-2 | Manifest Shape |
| Schema subset | REQ-3 | JSON Schema Subset |
| Targets, steps | REQ-4 | Targets, Steps |
| Paths | REQ-5 | Path templates |
| Validation | REQ-6 | Cross-field Rules, Public API |
| Serialization | REQ-7 | Canonical Serialization |
| Derived schemas | REQ-8 | Public API, Dependencies |
| Limits | REQ-9 | Field rules, Known Limits |
| Reference | REQ-10 | Reference Manifest |
