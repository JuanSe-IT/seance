# @seance/core

The Spirit Manifest: a typed, versioned contract that describes the tools of a legacy web application. For each tool it records the browser steps that run the flow and the JSON Schema of the tool's input and output. A scanner produces a manifest; the MCP runtime executes it.

The manifest module (`@seance/core`) is pure: it does no I/O and imports neither a browser nor any network code. The scanner that produces manifests is a separate entry point, `@seance/core/scanner` (see below).

## API

```typescript
import {
  parseManifest, validateManifest, serializeManifest, canonicalJson,
  toMcpInputSchema, spiritManifestJsonSchema, substitutePath, extractPlaceholders,
  ManifestError, PathSubstitutionError
} from '@seance/core';
```

| Function | Purpose |
|---|---|
| `parseManifest(json)` | Parse JSON text into a validated manifest. Throws `ManifestError`. |
| `validateManifest(value)` | Validate an already-parsed value. Never throws; returns `{ ok, manifest }` or `{ ok: false, issues }`. |
| `serializeManifest(manifest)` | Canonical, deterministic JSON text. |
| `canonicalJson(value)` | The same canonical form for any JSON-compatible value. |
| `toMcpInputSchema(tool)` | A deep copy of a tool's input schema, for MCP clients. |
| `spiritManifestJsonSchema()` | The JSON Schema (draft 2020-12) of the manifest file itself. |
| `substitutePath(template, values)` | Fill a path template with percent-encoded values; rejects empty values and `.` or `..` segments. |

### Errors

`ManifestError.code` is one of `MANIFEST_TOO_LARGE` (text over 1 MiB), `MANIFEST_INVALID_JSON`, `MANIFEST_UNSUPPORTED_VERSION` and `MANIFEST_INVALID`. For `MANIFEST_INVALID`, `issues` lists each problem with a JSON-pointer `path`, a stable `code` and a message. Branch on `code`, never on message text.

### Validation stages

1. **Structure.** Strict objects (unknown keys are rejected at every depth), types, bounds and local checks such as `minLength <= maxLength`.
2. **Cross-field rules.** Run only when the structure is valid: unique tool names, every `param`, placeholder and `into` resolves to a declared input or output, every required output has exactly one producer, a mutating tool has a click, and each flow reads its result after the last click.

## The emitted JSON Schema

`schema/spirit-manifest.schema.json` is generated from the Zod schema with `z.toJSONSchema()` and committed. Regenerate it with `npm run schema -w @seance/core`; a test fails if the file is out of date.

It describes **structure only**. These rules are enforced by `validateManifest` and are not in the emitted schema:

- all cross-field rules (unique tool names, `param`, placeholder and `into` references, output producers, step order, mutating tools);
- local refinements: `minLength <= maxLength`, `minimum <= maximum`, distinct `enum` values, `required` and `anyOf` naming only declared properties, patterns that compile as Unicode regular expressions, valid path templates (allowed characters, no dot segments, well-formed placeholders), a real calendar instant for `generatedAt`, and a canonical `baseUrl`;
- the absence of control characters in text.

Zod's converter represents strict objects as `additionalProperties: false`, discriminated unions as `oneOf`, regular expressions as `pattern`, and integers with the safe-integer range.

## Limits

- Schema patterns are structural. `^\d{2}/\d{2}/\d{4}$` accepts `31/02/2000`; the legacy server rejects it, and the tool fails safely (a navigation with status 400 or above fails the step). Calendar validity is application logic.
- A `pattern` must come with a `maxLength` of at most 200, and patterns with repeated groups that contain a quantifier or an alternation (`(a+)+`), backreferences, or more than two long-range quantifiers (`*`, `+`, `{n,}`, `{n,m}` with m above 10) are rejected, because they can make matching take exponential or high polynomial time. The check is static; a manifest is still trusted configuration.
- Inputs are flat objects of scalars.

## Scripts

| Script | What it does |
|---|---|
| `npm run test -w @seance/core` | Unit and property-based tests |
| `npm run test:pbt -w @seance/core` | Property-based tests only |
| `npm run typecheck -w @seance/core` | Type check |
| `npm run build -w @seance/core` | Compile `src` to `dist` |
| `npm run schema -w @seance/core` | Regenerate the emitted JSON Schema |

`ajv` is a dev dependency used only by the tests, as an independent JSON Schema validator.

## Reference manifest

`examples/legacy-manifest.json` describes the three flows of the demo application "Registro Civil 1999": create a record, search records (a typed list result, empty when nothing matches), and change a record's status through its two-step confirmation as one tool.

## Scanner (`@seance/core/scanner`)

The scanner ("summon") opens a server-rendered web application in Chromium, finds its forms, submits each one once with synthetic values, reads the page it lands on, and compiles what it saw into a Spirit Manifest. Its own entry point imports Node and Playwright; the main `@seance/core` entry point does not.

```bash
npm run summon -w @seance/core -- http://localhost:3000/ \
  --allow-origin http://localhost:3000 --submit-forms --out manifest.json
```

```typescript
import { scan } from '@seance/core/scanner';

const { manifest, json, warnings } = await scan({
  startUrl: 'http://localhost:3000/',
  policy: { allowedOrigins: ['http://localhost:3000'] },
  submitForms: true // required: submitting forms changes data in the target
});
```

**Submitting changes data.** To learn what a form returns, the scanner submits it with synthetic values, which creates records in the target. Scan a test instance you can reset. Forms and links whose text suggests deleting data or ending a session are never followed or submitted.

### Security model

- **Allow list first.** The start URL must use `http` or `https` and have an origin on the allow list, or `allowPublicHosts` must be set and every address of the host must be public. Loopback, private, link-local (including `169.254.169.254`), unspecified and reserved addresses are refused otherwise; IPv4-mapped and NAT64 IPv6 forms count as their IPv4 address. The decision is made before any request.
- **One pinned address.** The host is resolved once and every connection of the scan goes to that address, so a later DNS answer cannot redirect the scan.
- **Every request is checked.** Chromium sends all traffic, loopback included, through a local proxy that forwards only requests to the target's host and port. Each redirect hop is a new request and is checked again. Responses and the scan's total transfer are size-limited.
- **Page content is data.** JavaScript is disabled, so page scripts never run. Page text becomes locator values, names and descriptions only after normalization and length caps; CSS selectors are built from escaped ids, classes and names, never from free text; patterns copied from pages pass the same safety check as manifest patterns.
- **No synthetic values in the output.** Every value the scanner types contains a per-scan probe ID; a tool that would carry one is dropped, and paths in warnings and progress events are redacted.

### What it produces

One tool per form that reached a result page with a table: `create`, `search` and multi-step flows through confirmation pages (one tool with ordered steps). Every locator is checked to match exactly one element on the live page. Addresses become path templates whose placeholders reproduce the observed address exactly. The same application state gives the same manifest bytes, whatever the probe ID.

### Limits

- Pages that need JavaScript to render forms or results are not supported.
- Checkbox, radio, file and password fields cannot be filled; a form that requires one is skipped.
- The `mutating` flag is a guess from the form method and the tool name.
- Server-generated identifiers in addresses (numbers, UUIDs) make a form unaddressable or drop a wait step.
- All extracted values are strings.

### Tests

`npm run test -w @seance/core` runs the fast suite (no browser). `npm run test:integration -w @seance/core` scans the real demo application and fixture servers with Chromium (`npx playwright install chromium` once).
