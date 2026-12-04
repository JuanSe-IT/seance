# Design: manifest-schema ("Spirit Manifest" v1)

## Purpose
The Spirit Manifest is a typed, versioned, auditable contract that describes the tools of a legacy web application: how to run each flow in a browser, and the JSON Schema of each tool's input and output. The scanner produces it and the MCP runtime consumes it. This design covers the `manifest` module of `@seance/core`: the schema, validation, canonical serialization and the helpers that derive MCP-facing schemas.

The module is pure. It performs no I/O and imports neither Playwright nor any network code.

## Design Principles
- **One source of truth.** A Zod 4 schema defines the manifest. TypeScript types are inferred from it, and the manifest's own JSON Schema is emitted from it with `z.toJSONSchema()` (draft 2020-12). `zod-to-json-schema` is not used.
- **Closed vocabulary.** The manifest is data the runtime acts on (URLs, locators, values to type). Everything is a strict object with a fixed set of keys and bounded sizes, so a reader knows exactly what can appear.
- **Deterministic.** The same manifest always serializes to the same bytes, regardless of key insertion order.
- **Verifiable without a browser.** Every rule in this design can be checked with pure functions and property-based tests.
- **Only what a scanner can fill deterministically.** A field earns its place if it can be derived from the page structure or authored by hand. Anything else is out of v1.

## Module Layout
```
packages/core/
├── src/
│   ├── index.ts                      # public entry point
│   └── manifest/
│       ├── index.ts                  # re-exports the manifest API
│       ├── errors.ts                 # ManifestError and issue codes
│       ├── json-schema-subset.ts     # Zod model of the JSON Schema subset (inputs, outputs)
│       ├── target.ts                 # Target locators
│       ├── steps.ts                  # Step union
│       ├── schema.ts                 # Tool, SpiritManifest and cross-field rules
│       ├── paths.ts                  # path templates and placeholder rules
│       ├── parse.ts                  # parseManifest, validateManifest
│       ├── serialize.ts              # canonical serialization
│       ├── mcp.ts                    # toMcpInputSchema
│       ├── json-schema.ts            # spiritManifestJsonSchema()
│       ├── *.test.ts                 # example tests, next to the code
│       └── *.pbt.test.ts             # property-based tests, next to the code
├── schema/
│   └── spirit-manifest.schema.json   # emitted JSON Schema, committed; a test fails on drift
├── examples/
│   └── legacy-manifest.json          # hand-written reference manifest for "Registro Civil 1999"
├── package.json                      # @seance/core
└── tsconfig.json
```
Each file stays well under 300 lines. Tests sit next to the code, following the repository convention.

## Public API
```typescript
export type SpiritManifest = z.infer<typeof SpiritManifestSchema>;
export type Tool = z.infer<typeof ToolSchema>;
export type Step = z.infer<typeof StepSchema>;
export type Target = z.infer<typeof TargetSchema>;

/** Parse JSON text. Throws ManifestError. */
export function parseManifest(json: string): SpiritManifest;

/** Validate an already-parsed value (for the dashboard editor). Never throws. */
export function validateManifest(value: unknown):
  | { ok: true; manifest: SpiritManifest }
  | { ok: false; issues: ManifestIssue[] };

/** Canonical, deterministic serialization. Input must be a valid manifest. */
export function serializeManifest(manifest: SpiritManifest): string;

/** The MCP-facing input schema of one tool (a deep copy, safe to mutate). */
export function toMcpInputSchema(tool: Tool): InputSchema;

/** The JSON Schema describing the manifest file itself (draft 2020-12). */
export function spiritManifestJsonSchema(): Record<string, unknown>;

export class ManifestError extends Error {
  readonly code: ManifestErrorCode;          // stable, never parsed from the message
  readonly issues: readonly ManifestIssue[]; // empty unless code is MANIFEST_INVALID
}
export interface ManifestIssue { path: string; code: ManifestIssueCode; message: string }
```

**Error codes (stable):**
- `MANIFEST_TOO_LARGE`: the JSON text exceeds 1 MiB. Checked before `JSON.parse`.
- `MANIFEST_INVALID_JSON`: the text is not JSON.
- `MANIFEST_UNSUPPORTED_VERSION`: `manifestVersion` is present but not `"1"`.
- `MANIFEST_INVALID`: the structure or a cross-field rule failed; `issues` lists every problem with a JSON-pointer-style `path`.

`validateManifest` and `parseManifest` share one validation routine, so the dashboard and the runtime can never disagree.

Validation has two stages. The first checks structure (strict objects, types, bounds, local refinements) with the Zod schema. The second applies the cross-field rules below, and runs only when the structure is valid, because those rules need well-formed data. A manifest that fails the first stage reports its structural issues only.

The module also exports `substitutePath(template, values)` (the safe placeholder substitution described under Path templates), `extractPlaceholders(template)` and `canonicalJson(value)` (the serializer used for any JSON-compatible value, such as the emitted JSON Schema artifact). Issue codes include `SCHEMA` for structural failures and `UNSUPPORTED_VERSION` for a wrong `manifestVersion`.

## Manifest Shape
```
SpiritManifest {
  manifestVersion: "1"
  generatedAt: string        // UTC instant, canonical form YYYY-MM-DDTHH:mm:ss.sssZ
  scanner: { name: string, version: string }   // version is semver
  target:  { name: string, baseUrl: string }
  tools: Tool[]              // 1 to 50
}
Tool {
  name: string               // snake_case, verb first, unique
  description: string        // 1 to 1000 characters
  mutating: boolean
  inputSchema: InputSchema
  outputSchema: OutputSchema
  steps: Step[]              // 1 to 50, executed in order
}
```

### Field rules
- `manifestVersion`: the literal `"1"`.
- `generatedAt`: a real calendar instant in UTC with millisecond precision and a `Z` suffix. It is injected by the producer, never read from a clock inside this module.
- `scanner.version`: semver (`MAJOR.MINOR.PATCH`, optional pre-release).
- `target.baseUrl`: an absolute `http:` or `https:` URL with no user-info, no query, no fragment and no trailing slash. This is the only place a host appears in the manifest; every other URL is a path relative to it (see Path templates). Whether a host is allowed to be scanned or executed is the concern of the scanner and the runtime, not of this module.
- `tool.name`: `^[a-z][a-z0-9]*(_[a-z0-9]+)*$`, at most 64 characters, unique within the manifest. Names are verb first by convention (`create_record`); the schema checks the shape, not the grammar.
- All free text (`description`, `target.name`, scanner name) is length-capped and must not contain control characters. Descriptions are data for the agent, not instructions for the runtime.

## JSON Schema Subset
Tool inputs and outputs are JSON Schema, but only a closed subset. Restricting the vocabulary keeps manifests auditable and lets the scanner and the runtime handle every construct exhaustively.

**Scalar property** (a discriminated union on `type`):

| `type` | Allowed keywords |
|---|---|
| `string` | `description` (required), `minLength`, `maxLength`, `pattern`, `format`, `enum` |
| `integer`, `number` | `description` (required), `minimum`, `maximum`, `enum` |
| `boolean` | `description` (required) |

- `format` is one of `email`, `uri`, `date`, `date-time`.
- Numeric keywords are safe integers, so serialization never has to format a float.
- `pattern` is at most 200 characters and must compile as a Unicode regular expression. A string property with a `pattern` must also declare `maxLength` (at most 200), and the pattern must not contain a repeated group whose body has a quantifier or an alternation (`(a+)+`, `(a|b)*`), a backreference, or more than two variable quantifiers (`?`, `*`, `+`, `{n,}`, or `{n,m}` with m > n; fixed counts `{n}` are not counted). Nested quantifiers make a backtracking engine take exponential time, and k variable quantifiers in a row multiply the ways a failing input can be split: about n^k steps for unbounded ones (three already reach millions of steps at 200 characters) and r^k for short ranges (`\w{0,10}` seven times followed by `!` takes about 3 seconds on 70 characters, ten times longer per extra quantifier). The check counts every variable quantifier toward one cap rather than limiting the product of repetition ranges: one number is simple to state and to audit, it covers bounded and unbounded ranges alike, and it keeps the reference manifest and the scanner's date masks valid (they use fixed counts and at most one `+`). The cost is that some legitimate patterns with three or more optional parts, such as `^\d{1,10}-\d{1,10}-\d{1,10}$`, are rejected; such a field can use fixed counts or rely on `maxLength` and the application's own checks; the runtime matches patterns against caller input, so a slow pattern would block it. The check is static (`pattern-safety.ts`).
- `enum` has 1 to 100 distinct values of the property's own type.
- Bounds must be consistent (`minLength <= maxLength`, `minimum <= maximum`).

**InputSchema** (flat: no nesting):
```
{ type: "object",
  properties: { [name]: ScalarProperty },   // 0 to 30 properties; names match ^[A-Za-z][A-Za-z0-9]*$
  required?: string[],                      // subset of properties, no duplicates
  anyOf?: { required: string[] }[],         // optional "at least one of" rule
  additionalProperties: false }
```
`anyOf` exists for rules such as "a search needs a document number or a name". A scanner cannot infer such a rule from the page, so it never emits `anyOf`; it is authored by hand or in the dashboard editor. It is optional and only ever references declared properties.

**OutputSchema** (flat objects of scalars and lists of flat objects):
```
{ type: "object",
  properties: { [name]: ScalarProperty | ListProperty },
  required: string[],                       // every property the steps always produce
  additionalProperties: false }
ListProperty = { type: "array", description: string,
                 items: { type: "object", properties: { [name]: ScalarProperty },
                          required: string[], additionalProperties: false } }
```
A table result is a `ListProperty`: the tool output is an array of typed rows.

## Targets
A target says where on the page to act. It is a discriminated union on `strategy`, ordered by preference (role, label and text before CSS), matching the repository's locator policy:

```
{ strategy: "role",  role: string, name?: string, exact?: boolean }
{ strategy: "label", value: string, exact?: boolean }
{ strategy: "text",  value: string, exact?: boolean }
{ strategy: "css",   value: string }
```
- `role` is an ARIA role from a fixed list (`button`, `link`, `textbox`, `combobox`, `checkbox`, `radio`, `table`, `heading`, `row`, `cell`).
- `exact` defaults to false (case-insensitive substring match). The scanner sets it to true when a label is a substring of another label on the same page.
- **Why a union and not a single `{ strategy, value }` shape:** a role locator needs both a role and an accessible name, which one `value` cannot carry without encoding two things in one string.
- **Fallback locators are not part of v1.** A fixed, single locator per target keeps the scanner simple and failures explicit. A later manifest version can add them.
- Values are length-capped (200) and must not contain control characters. A `css` selector is the last resort and is never produced when a role, label or text locator is unique.
- A target must match exactly one element, because the runtime fails on more than one match. Legacy pages often use a table for page layout, so the role `table` matches both the layout table and the content table on every page of the demo application; the reference manifest therefore addresses the content table with the CSS selector `table table`, which matches only the nested content table.

## Steps
A step is a discriminated union on `action`. v1 has eight actions.

| `action` | Fields | Meaning |
|---|---|---|
| `goto` | `path` | Navigate to the path template. Fails if the response status is 400 or above. |
| `fill` | `target`, `param` | Type the input value into a text field. |
| `select` | `target`, `param` | Choose the option whose `value` attribute equals the input value. |
| `click` | `target` | Click a button or link. Submitting a form is a click on its submit button. |
| `waitForUrl` | `path` | Wait until the page URL (path and query) equals the path template. |
| `waitForVisible` | `target` | Wait until the target is visible. |
| `extractFields` | `target`, `fields[]` | Read label/value rows from a two-column table into output properties. |
| `extractTable` | `target`, `into`, `columns[]`, `onMissing?` | Read a table with a header row into an output list. |

**Decisions on granularity**
- **`submit` is dropped.** A form submission is a click on the submit button, and the browser waits for the navigation. A separate `submit` would add a second way to say the same thing.
- **`waitFor` is split in two** (`waitForUrl`, `waitForVisible`), so every action has exactly one shape.
- **`extractText` is dropped; `extractFields` is added.** Legacy detail pages are tables of label/value rows with no identifiers. Locating "the cell next to this label" with role, label or text locators is not reliable, so one step reads the whole table by label.
- **Navigation failures are explicit.** Any navigation that answers with status 400 or above fails the step, so a server-side rejection (an error page) is never mistaken for success. A flow that ends on a known page also says so with `waitForUrl`.

**Semantics**
- `fill` and `select` with an optional input (not in `required`) are skipped when the caller omits it.
- Text read from a page is trimmed and whitespace-collapsed. `extractFields` matches row labels after removing a trailing colon, case-sensitively and exactly. A missing label fails the step.
- `extractFields.fields[]` is `{ label, into }`. `extractTable.columns[]` is `{ header, into }`, matched against the header cells the same way.
- Cell text is converted to the declared output type (`string` as is; `integer`, `number` and `boolean` by strict parsing). A value that does not convert fails the step.
- `extractTable` returns one row per body row. With `onMissing: "empty"` an absent table yields an empty list; the default `"fail"` fails the step.

### Path templates
`goto.path` and `waitForUrl.path` are templates with `{param}` placeholders.
- A path starts with a single `/`. It may contain a query string. It must not start with `//`, and must contain no scheme, backslash, `..` segment, whitespace or control characters.
- Allowed characters are letters, digits and `/ ? & = % . _ ~ - { }`.
- Every placeholder names a declared input property. At run time the value is substituted with `encodeURIComponent`, so an input can never add a path segment, a query parameter or a host.
- Substitution rejects a missing or empty value, and any value that would make a path segment `.` or `..`. `encodeURIComponent` leaves dots untouched, and browsers resolve both `..` and `%2e%2e` as a parent-directory segment, so such a value (for example in `/records/{documentNumber}`) would leave the intended path. The check applies to the path part, not to the query string.
- The host always comes from `target.baseUrl`. A manifest cannot send the browser to another origin.

## Cross-field Rules (closure)
These rules cannot be expressed in the emitted JSON Schema, so they are enforced by `superRefine` and reported as issues with stable codes:

| Code | Rule |
|---|---|
| `DUPLICATE_TOOL_NAME` | Tool names are unique. |
| `UNKNOWN_PARAM` | Every `param` of `fill` and `select` is a declared input property. |
| `UNKNOWN_PLACEHOLDER` | Every `{param}` in a path is a declared input property, and is required (a path cannot depend on an optional input). |
| `UNKNOWN_OUTPUT` | Every `into` resolves to a declared output property; for `extractTable`, every column `into` resolves to a property of the list's row type. |
| `OUTPUT_NOT_PRODUCED` | Every property in the output `required` list is produced by exactly one extract step. |
| `OUTPUT_PRODUCED_TWICE` | No output property is written by more than one extract step. |
| `TYPE_MISMATCH` | An `extractFields` target is a scalar property; an `extractTable` target is a list property. |
| `REQUIRED_NOT_DECLARED` | `required` and `anyOf` entries reference declared properties. |
| `MUTATING_WITHOUT_STEPS` | A tool with `mutating: true` has at least one `click` (a state change needs a submission). |
| `STEP_ORDER` | A tool's first step is `goto`, and no extract step precedes the last `click`. |

The `STEP_ORDER` rule keeps every flow shaped as "open the page, interact, read the result". It is a v1 simplification, not a browser limitation.

## Canonical Serialization
`serializeManifest` returns the manifest as JSON with:
- every object's keys sorted by Unicode code point, at every depth;
- arrays kept in their given order (step order and `enum` order are meaningful);
- two-space indentation, `\n` line endings and exactly one trailing newline;
- no escaping beyond what `JSON.stringify` requires.

Because numbers are limited to safe integers, there is no float formatting to normalize. Sorting keys also sorts `properties`, so field order in a schema carries no meaning; step order carries all the meaning. `serializeManifest(parseManifest(text))` is therefore a fixed point.

`parseManifest` accepts any JSON that validates; it does not require canonical input.

## Versioning and Forward Compatibility
- v1 manifests carry `manifestVersion: "1"`.
- A reader rejects any other version with `MANIFEST_UNSUPPORTED_VERSION` and never attempts a best-effort read.
- Unknown keys are rejected everywhere (strict objects). The scanner and the runtime ship from the same repository and are versioned together, so silently ignoring a key would only hide a producer bug.
- Adding a field, a step action or a keyword is a version bump. A future version may add fallback locators.

## Reference Manifest: "Registro Civil 1999"
The hand-written example lives at `packages/core/examples/legacy-manifest.json` and is validated by the tests. It shows the full shape. The two-step status change is **one** tool (`mutating: true`) whose steps pass through the confirmation page.

```json
{
  "generatedAt": "2026-01-01T00:00:00.000Z",
  "manifestVersion": "1",
  "scanner": { "name": "seance-scanner", "version": "0.1.0" },
  "target": { "baseUrl": "http://localhost:3000", "name": "Registro Civil 1999" },
  "tools": [
    {
      "name": "create_record",
      "description": "Create a civil record and return the stored record.",
      "mutating": true,
      "inputSchema": {
        "type": "object",
        "additionalProperties": false,
        "properties": {
          "documentNumber": { "type": "string", "description": "Unique document number.", "minLength": 1, "maxLength": 20, "pattern": "^[A-Za-z0-9-]+$" },
          "fullName": { "type": "string", "description": "Full name of the person.", "minLength": 2, "maxLength": 100, "pattern": "^[\\p{L} '’-]+$" },
          "birthDate": { "type": "string", "description": "Birth date as dd/mm/yyyy.", "maxLength": 10, "pattern": "^\\d{2}/\\d{2}/\\d{4}$" },
          "birthplace": { "type": "string", "description": "Birthplace code.", "enum": ["01", "02", "03", "04", "05", "06", "07"] },
          "status": { "type": "string", "description": "Initial status.", "enum": ["ACTIVE", "SUSPENDED", "ARCHIVED"] }
        },
        "required": ["documentNumber", "fullName", "birthDate", "birthplace", "status"]
      },
      "outputSchema": {
        "type": "object",
        "additionalProperties": false,
        "properties": {
          "documentNumber": { "type": "string", "description": "Stored document number." },
          "fullName": { "type": "string", "description": "Stored full name." },
          "birthDate": { "type": "string", "description": "Stored birth date." },
          "birthplace": { "type": "string", "description": "Birthplace name." },
          "status": { "type": "string", "description": "Stored status." },
          "createdAt": { "type": "string", "description": "Creation timestamp." }
        },
        "required": ["documentNumber", "fullName", "birthDate", "birthplace", "status", "createdAt"]
      },
      "steps": [
        { "action": "goto", "path": "/records/create" },
        { "action": "fill", "target": { "strategy": "label", "value": "Document Number" }, "param": "documentNumber" },
        { "action": "fill", "target": { "strategy": "label", "value": "Full Name" }, "param": "fullName" },
        { "action": "fill", "target": { "strategy": "label", "value": "Birth Date" }, "param": "birthDate" },
        { "action": "select", "target": { "strategy": "label", "value": "Birthplace" }, "param": "birthplace" },
        { "action": "select", "target": { "strategy": "label", "value": "Initial Status" }, "param": "status" },
        { "action": "click", "target": { "strategy": "role", "role": "button", "name": "Create Record" } },
        { "action": "waitForUrl", "path": "/records/{documentNumber}" },
        { "action": "extractFields", "target": { "strategy": "css", "value": "table table" },
          "fields": [
            { "label": "Document Number", "into": "documentNumber" },
            { "label": "Full Name", "into": "fullName" },
            { "label": "Birth Date", "into": "birthDate" },
            { "label": "Birthplace", "into": "birthplace" },
            { "label": "Status", "into": "status" },
            { "label": "Created", "into": "createdAt" }
          ] }
      ]
    },
    {
      "name": "search_records",
      "description": "Search records by exact document number or by name substring. At least one is required.",
      "mutating": false,
      "inputSchema": {
        "type": "object",
        "additionalProperties": false,
        "properties": {
          "documentNumber": { "type": "string", "description": "Exact document number.", "minLength": 1, "maxLength": 20, "pattern": "^[A-Za-z0-9-]+$" },
          "nameSubstring": { "type": "string", "description": "Part of the full name, at least 2 characters.", "minLength": 2, "maxLength": 100 }
        },
        "anyOf": [{ "required": ["documentNumber"] }, { "required": ["nameSubstring"] }]
      },
      "outputSchema": {
        "type": "object",
        "additionalProperties": false,
        "properties": {
          "records": {
            "type": "array",
            "description": "Matching records, ordered by document number.",
            "items": {
              "type": "object",
              "additionalProperties": false,
              "properties": {
                "documentNumber": { "type": "string", "description": "Document number." },
                "fullName": { "type": "string", "description": "Full name." },
                "birthDate": { "type": "string", "description": "Birth date." },
                "birthplace": { "type": "string", "description": "Birthplace name." },
                "status": { "type": "string", "description": "Status." }
              },
              "required": ["documentNumber", "fullName", "birthDate", "birthplace", "status"]
            }
          }
        },
        "required": ["records"]
      },
      "steps": [
        { "action": "goto", "path": "/records/search" },
        { "action": "fill", "target": { "strategy": "label", "value": "Document Number" }, "param": "documentNumber" },
        { "action": "fill", "target": { "strategy": "label", "value": "Name (substring)" }, "param": "nameSubstring" },
        { "action": "click", "target": { "strategy": "role", "role": "button", "name": "Search" } },
        { "action": "waitForVisible", "target": { "strategy": "role", "role": "heading", "name": "Search Results" } },
        { "action": "extractTable", "target": { "strategy": "css", "value": "table table" }, "into": "records", "onMissing": "empty",
          "columns": [
            { "header": "Document Number", "into": "documentNumber" },
            { "header": "Full Name", "into": "fullName" },
            { "header": "Birth Date", "into": "birthDate" },
            { "header": "Birthplace", "into": "birthplace" },
            { "header": "Status", "into": "status" }
          ] }
      ]
    },
    {
      "name": "change_record_status",
      "description": "Change a record's status through the two-step confirmation and return the updated record.",
      "mutating": true,
      "inputSchema": {
        "type": "object",
        "additionalProperties": false,
        "properties": {
          "documentNumber": { "type": "string", "description": "Document number of an existing record.", "minLength": 1, "maxLength": 20, "pattern": "^[A-Za-z0-9-]+$" },
          "newStatus": { "type": "string", "description": "The status to set.", "enum": ["ACTIVE", "SUSPENDED", "ARCHIVED"] }
        },
        "required": ["documentNumber", "newStatus"]
      },
      "outputSchema": {
        "type": "object",
        "additionalProperties": false,
        "properties": {
          "documentNumber": { "type": "string", "description": "Document number." },
          "status": { "type": "string", "description": "Status after the change." }
        },
        "required": ["documentNumber", "status"]
      },
      "steps": [
        { "action": "goto", "path": "/records/{documentNumber}/change-status" },
        { "action": "select", "target": { "strategy": "label", "value": "New Status" }, "param": "newStatus" },
        { "action": "click", "target": { "strategy": "role", "role": "button", "name": "Continue" } },
        { "action": "waitForUrl", "path": "/records/{documentNumber}/change-status/confirm?newStatus={newStatus}" },
        { "action": "click", "target": { "strategy": "role", "role": "button", "name": "Confirm Change" } },
        { "action": "waitForUrl", "path": "/records/{documentNumber}" },
        { "action": "extractFields", "target": { "strategy": "css", "value": "table table" },
          "fields": [
            { "label": "Document Number", "into": "documentNumber" },
            { "label": "Status", "into": "status" }
          ] }
      ]
    }
  ]
}
```
(Shown with keys in a readable order; the committed file is stored in canonical order.)

## Known Limits
- **Schema patterns are structural.** A pattern such as `^\d{2}/\d{2}/\d{4}$` accepts `31/02/2000`, which the legacy server rejects with an error page. The tool still fails safely (a navigation with status 400 fails the step), but the invalid input is not stopped before the browser. Calendar validity is application logic, outside the JSON Schema subset.
- **Pattern safety is static.** The check rejects the constructs known to cause exponential backtracking and bounds the input with `maxLength`; it is not a proof that every accepted pattern runs in linear time. With inputs capped at 200 characters and no repeated risky groups, the worst case stays small. A manifest is still trusted configuration, and the dashboard editor is the only place a person changes one.
- **JSON Schema emitted from Zod does not carry the cross-field rules.** `spiritManifestJsonSchema()` describes structure only. The rules in "Cross-field Rules" are enforced by `validateManifest`.
- **Flat inputs.** Nested objects and arrays as inputs are out of v1.

## Correctness Properties
Each property becomes a property-based test with fast-check. Manifests are built by a generator that composes valid parts (a model simpler than the validator), and invalid manifests are produced by mutating a valid one, so the tests never re-implement the validation rules.

1. **Generated manifests are valid.** Every manifest from the generator passes `parseManifest(serializeManifest(m))`.
2. **Round trip.** `parseManifest(serializeManifest(m))` deep-equals `m`.
3. **Canonical fixed point and key-order independence.** `serializeManifest(parseManifest(serializeManifest(m)))` equals `serializeManifest(m)`, and re-ordering the keys of `m` at random (arrays untouched) never changes `serializeManifest(m)`.
4. **Input schemas behave as JSON Schema.** For every tool, `toMcpInputSchema` compiles under an independent JSON Schema 2020-12 validator (Ajv, as a test-only reference); a value generated from the schema is accepted; the same value with an extra property is rejected; removing a required property is rejected.
5. **Closure.** Mutating a valid manifest to break one reference (an unknown `param`, a placeholder naming an undeclared or optional input, an unknown `into`, a missing or duplicated output producer) is always rejected, with the issue code that matches the mutation.
6. **Names.** Duplicating a tool name is rejected with `DUPLICATE_TOOL_NAME`; any name outside the `snake_case` pattern is rejected.
7. **Paths cannot leave the origin.** Any `goto` or `waitForUrl` path containing a scheme, a leading `//`, a backslash, a `..` segment, whitespace or a control character is rejected; every accepted path starts with exactly one `/`.
8. **Substitution is inert.** For any input string, substituting it into a valid path template either fails with a typed error (empty value, or a `.` or `..` segment) or yields a string with the same number of path segments and query parameters as the template.
9. **Bounds.** Text over 1 MiB is rejected with `MANIFEST_TOO_LARGE` before parsing; manifests with more than 50 tools or 50 steps, or any capped string over its limit, are rejected.
10. **Version and strictness.** Any `manifestVersion` other than `"1"` is rejected with `MANIFEST_UNSUPPORTED_VERSION`; adding an unknown key at any depth is rejected.
11. **Emitted JSON Schema matches the validator on structure.** Every generated manifest validates against `spiritManifestJsonSchema()` (Ajv), and adding an unknown key at any depth makes it fail. The committed `schema/spirit-manifest.schema.json` equals the freshly emitted schema.
12. **Reference manifest.** `examples/legacy-manifest.json` parses, is already in canonical form, and each of its tools satisfies the closure rules.

Fast suite: properties 1 to 3 and 5 to 11 (pure, many runs). Properties 4 and 11 depend on the reference validator but are also pure and fast.

## Dependencies
- `zod` 4.x (pinned): schema, inference, JSON Schema emission.
- `ajv` 8.x (dev dependency, pinned): independent reference validator used only by tests. MIT licensed. It does not ship in `@seance/core`.
- `fast-check`, `@fast-check/vitest`, `vitest`, `typescript`: already used by the workspace.

## Verification Notes
- Zod 4's `z.toJSONSchema()` has not yet been exercised against this schema. The first implementation task confirms how it represents the discriminated unions, strict objects and refinements, and records any construct it cannot express.
- The MCP SDK (v1.x) has a peer dependency on `zod`. Compatibility with the Zod 4 version chosen here is checked when the runtime is built, not in this module.
- The Ajv draft 2020-12 entry point (`ajv/dist/2020`) is used for properties 4 and 11.

## Requirement Areas
The requirements phase derives its numbered requirements from this design, one area each:
1. Manifest structure and versioning
2. Tool definition and naming
3. JSON Schema subset for inputs and outputs
4. Targets and steps
5. Path templates and origin safety
6. Cross-field validation and error reporting
7. Canonical serialization
8. Derived schemas (MCP input schema, emitted manifest JSON Schema)
9. Limits and hostile input
10. Reference manifest
