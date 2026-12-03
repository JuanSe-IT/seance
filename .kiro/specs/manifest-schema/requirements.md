# Requirements: manifest-schema ("Spirit Manifest" v1)

## Overview
The Spirit Manifest is the typed, versioned contract between the scanner (producer) and the MCP runtime (consumer). It describes the tools of a legacy web application: the browser steps that run each flow and the JSON Schema of each tool's input and output. These requirements cover the `manifest` module of `@seance/core`. Rationale and detailed rules are in `design.md`; each requirement names the design section it comes from.

The module is pure: no I/O, no browser, no network.

## Requirements

### REQ-1: Manifest structure and versioning
*Design: Manifest Shape, Field rules, Versioning.*
- REQ-1.1: A manifest has `manifestVersion` (the literal `"1"`), `generatedAt`, `scanner`, `target` and `tools`.
- REQ-1.2: `generatedAt` is a real UTC instant in the form `YYYY-MM-DDTHH:mm:ss.sssZ`. The module never reads a clock.
- REQ-1.3: `scanner.version` is semver. `target.baseUrl` is an absolute `http:` or `https:` URL with no user-info, query, fragment or trailing slash.
- REQ-1.4: `tools` has between 1 and 50 entries.
- REQ-1.5: Any `manifestVersion` other than `"1"` is rejected with `MANIFEST_UNSUPPORTED_VERSION`; no best-effort read.
- REQ-1.6: Unknown keys are rejected at every depth.

### REQ-2: Tool definition and naming
*Design: Manifest Shape, Field rules.*
- REQ-2.1: A tool has `name`, `description`, `mutating`, `inputSchema`, `outputSchema` and `steps`.
- REQ-2.2: `name` matches `^[a-z][a-z0-9]*(_[a-z0-9]+)*$`, has at most 64 characters, and is unique within the manifest (`DUPLICATE_TOOL_NAME`).
- REQ-2.3: `description` has 1 to 1000 characters. Free text contains no control characters.
- REQ-2.4: A tool has between 1 and 50 steps.

### REQ-3: JSON Schema subset for inputs and outputs
*Design: JSON Schema Subset.*
- REQ-3.1: A scalar property is one of `string`, `integer`, `number`, `boolean`, always with a `description`.
- REQ-3.2: Allowed keywords per type follow the table in the design. `format` is one of `email`, `uri`, `date`, `date-time`. Numeric keywords are safe integers.
- REQ-3.3: `pattern` has at most 200 characters and compiles as a Unicode regular expression. `enum` has 1 to 100 distinct values of the property's type. Bounds are consistent (`minLength <= maxLength`, `minimum <= maximum`).
- REQ-3.4: An input schema is a flat object with at most 30 properties, `additionalProperties: false`, an optional `required` list and an optional `anyOf` list of `{ required }` alternatives. `required` and `anyOf` reference declared properties only (`REQUIRED_NOT_DECLARED`).
- REQ-3.5: An output schema is an object whose properties are scalars or lists of flat objects of scalars, with `additionalProperties: false` and a `required` list.

### REQ-4: Targets and steps
*Design: Targets, Steps.*
- REQ-4.1: A target is a discriminated union on `strategy`: `role` (role from the fixed list, optional `name`, optional `exact`), `label`, `text` (each with `value` and optional `exact`) or `css` (`value`). Values have at most 200 characters.
- REQ-4.2: A step is a discriminated union on `action` with exactly these actions: `goto`, `fill`, `select`, `click`, `waitForUrl`, `waitForVisible`, `extractFields`, `extractTable`, each with the fields in the design.
- REQ-4.3: `extractFields.fields[]` is `{ label, into }`. `extractTable` has `into`, `columns[]` of `{ header, into }`, and `onMissing` of `"fail"` (default) or `"empty"`.

### REQ-5: Path templates and origin safety
*Design: Path templates.*
- REQ-5.1: `goto.path` and `waitForUrl.path` start with a single `/` and may contain a query string.
- REQ-5.2: A path is rejected if it contains a scheme, a leading `//`, a backslash, a `..` segment, whitespace or a control character, or any character outside letters, digits and `/ ? & = % . _ ~ - { }`.
- REQ-5.3: Every `{placeholder}` names a declared, required input property (`UNKNOWN_PLACEHOLDER`).
- REQ-5.4: The module provides a template substitution helper that applies `encodeURIComponent` to each value, so a value can never add a path segment, a query parameter or a host.
- REQ-5.5: The helper rejects, with a typed error and stable code, a missing value, an empty value, and any value that would make a path segment `.` or `..` (browsers resolve those segments, which would leave the intended path).

### REQ-6: Cross-field validation and error reporting
*Design: Cross-field Rules, Public API.*
- REQ-6.1: The rules `DUPLICATE_TOOL_NAME`, `UNKNOWN_PARAM`, `UNKNOWN_PLACEHOLDER`, `UNKNOWN_OUTPUT`, `OUTPUT_NOT_PRODUCED`, `OUTPUT_PRODUCED_TWICE`, `TYPE_MISMATCH`, `REQUIRED_NOT_DECLARED`, `MUTATING_WITHOUT_STEPS` and `STEP_ORDER` are enforced as defined in the design.
- REQ-6.2: `parseManifest(json)` throws `ManifestError` with a stable `code`; `validateManifest(value)` never throws and returns the issues. Both use one validation routine.
- REQ-6.3: Every issue has a `path` (JSON-pointer style), a stable `code` and a message. Structural failures use the code `SCHEMA`.
- REQ-6.4: All issues of the failing stage are reported, not only the first. Validation has two stages: structure first; cross-field rules run only when the structure is valid, because they need well-formed data.

### REQ-7: Canonical serialization
*Design: Canonical Serialization.*
- REQ-7.1: `serializeManifest` sorts object keys by Unicode code point at every depth, keeps array order, uses two-space indentation and `\n` line endings, and ends with exactly one newline.
- REQ-7.2: Serialization is independent of key insertion order.
- REQ-7.3: `parseManifest(serializeManifest(m))` equals `m`, and serializing the parsed result gives identical text (fixed point).

### REQ-8: Derived schemas
*Design: Public API, Dependencies, Verification Notes.*
- REQ-8.1: `toMcpInputSchema(tool)` returns a deep copy of the tool's input schema.
- REQ-8.2: `spiritManifestJsonSchema()` returns the manifest's JSON Schema (draft 2020-12), emitted from the Zod schema with `z.toJSONSchema()`. `zod-to-json-schema` is not used.
- REQ-8.3: The emitted schema is committed at `packages/core/schema/spirit-manifest.schema.json`, and a test fails if it differs from a fresh emission.
- REQ-8.4: Rules that the emitted JSON Schema cannot express are listed in the package documentation.

### REQ-9: Limits and hostile input
*Design: Field rules, Known Limits.*
- REQ-9.1: JSON text over 1 MiB is rejected with `MANIFEST_TOO_LARGE` before `JSON.parse`. Text that is not JSON is rejected with `MANIFEST_INVALID_JSON`.
- REQ-9.2: Every free-text field has a length cap and no control characters.
- REQ-9.3: Manifest content is data. The module never evaluates it, and it never builds a URL that leaves `target.baseUrl`.

### REQ-10: Reference manifest
*Design: Reference Manifest.*
- REQ-10.1: `packages/core/examples/legacy-manifest.json` describes the three flows of "Registro Civil 1999" (create, search, change status as one two-step tool).
- REQ-10.2: The file parses, is stored in canonical form, and passes every rule in REQ-6.

### NFR-1: Quality and conventions
- NFR-1.1: TypeScript strict, ESM only, Zod 4 as the single schema source. `ajv` is a test-only dev dependency. All dependencies are pinned.
- NFR-1.2: Public types and functions are exported from `packages/core/src/index.ts`. Files stay under about 300 lines. Tests sit next to the code (`*.test.ts`, `*.pbt.test.ts`).
- NFR-1.3: `npm run typecheck`, `npm run test` and `npm run build` pass for `@seance/core`.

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
