# @seance/mcp-runtime

Serves a Spirit Manifest as an MCP server. Each manifest tool becomes an MCP tool; a call validates its arguments, runs the tool's steps in a fresh Chromium context confined to the target origin, validates the output and returns it as `structuredContent`. No language model runs at call time.

## Commands

```sh
# stdio (for Kiro and other local MCP clients)
seance serve --manifest packages/core/examples/legacy-manifest.json --allow-local-target localhost

# Streamable HTTP at /mcp (stateless), loopback by default
seance serve --manifest <file> --http 8080 [--host 0.0.0.0]

# Exorcism: call every tool through a real MCP client and write exorcism-report.json
seance exorcise --manifest <file> --fixtures fixtures/legacy-exorcism.json [--report <file>] [--include-mutating]
```

Inside the repository, `node packages/mcp-runtime/bin/seance.mjs` runs the same command. Any argument error prints the usage text and exits with status 2.

A target that resolves to a loopback, private, link-local or unspecified address is refused unless allowed with `--allow-local-target <host>` or `SEANCE_ALLOWED_TARGETS`. The local demo app runs on `localhost`, so local use needs the flag.

## Exorcism report

```json
{ "entries": [ { "durationMs": 377, "result": "pass", "tool": "search_records" } ] }
```

One entry per tool, sorted by name, canonical JSON. `result` is `pass`, `fail` or `skipped` (mutating tools without `--include-mutating`). `errorCode` appears only on failures: a runtime code, `FIXTURE_MISSING`, or `CALL_FAILED`. No inputs, extracted values, target name or timestamp.

## Containment

- Every browser request goes through a local origin proxy that forwards only requests for the target origin, to the addresses resolved and checked at startup. A Playwright route handler sees only the first URL of a redirect chain; the proxy sees every hop, so a same-origin URL that redirects elsewhere fails with `NAVIGATION_FAILED`. A context route handler enforces the same rule as a second layer.
- One browser process, a new context per call, closed in `finally`; downloads, permissions, service workers and extra windows are disabled.
- At most 2 calls run at once (8 queued); the call budget includes queue time.

## Chromium sandbox

Chromium runs with its own sandbox by default. `SEANCE_CHROMIUM_SANDBOX=0` disables it, which is needed only when the process runs as root in a container (Chromium refuses to sandbox as root). Run as the non-root `pwuser` of the Playwright image to keep the sandbox on.

## Verification notes

Checked against the pinned versions (`@modelcontextprotocol/sdk` 1.32.2, `zod` 4.6.7, `playwright` 1.58.0):

- `outputSchema` given as plain JSON Schema passes through `tools/list` unchanged with the low-level `Server`.
- `structuredContent` returned by a `tools/call` handler reaches the client, and the SDK client rejects `structuredContent` that does not match the tool's `outputSchema` (error -32602).
- Stateless Streamable HTTP (`sessionIdGenerator: undefined`, `enableJsonResponse: true`) answers independent `POST /mcp` requests, including a `tools/call` without a prior `initialize` on the same transport.
- The SDK depends on `zod-to-json-schema` transitively; this package does not import it.
- `ajv` is a direct runtime dependency because Zod cannot consume the manifest's runtime JSON Schemas. It sits behind a two-method interface (`compile`, `validate`) so it can be replaced.
