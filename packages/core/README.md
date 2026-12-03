# @seance/core

The Spirit Manifest: a typed, versioned contract that describes the tools of a legacy web application. For each tool it records the browser steps that run the flow and the JSON Schema of the tool's input and output. A scanner produces a manifest; the MCP runtime executes it.

The module is pure. It does no I/O and imports neither a browser nor any network code.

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
- Patterns are not analyzed for catastrophic backtracking. Treat a manifest as trusted configuration, not as user input.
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
