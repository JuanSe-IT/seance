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
- At most 2 calls run at once (8 queued); the call budget (45 s by default) includes queue time and ends before the 60 s origin timeout of the CDN in front of the hosted `/mcp`.
- A manifest with a pattern that can backtrack exponentially (for example `^(a+)+$`) is refused by `parseManifest`, so the server never starts with it.

## Chromium sandbox

Chromium runs with its own sandbox by default. The sandbox creates a user namespace, which Docker's default seccomp profile refuses even for a non-root user; as root, Chromium refuses to sandbox at all. When the browser cannot start, `seance serve` stops with `BROWSER_UNAVAILABLE` and logs `{"event":"browser_launch_failed","cause":"..."}`.

In a container, choose one:

- **Keep the sandbox (preferred):** run as the image's non-root `pwuser` with Playwright's seccomp profile (Docker's default profile plus `clone`, `setns` and `unshare`): `--user pwuser --security-opt seccomp=seccomp_profile.json`.
- **Disable it:** set `SEANCE_CHROMIUM_SANDBOX=0`. Without the sandbox, a compromised renderer runs with the container user's rights and can open network connections without going through the origin proxy. What remains is the container itself: non-root user, no capabilities, `no-new-privileges`, read-only filesystem, memory cap, and no route to the instance metadata service. Acceptable only when the target is trusted, such as the demo application with fictional data.

## Verification notes

Checked against the pinned versions (`@modelcontextprotocol/sdk` 1.32.2, `zod` 4.6.7, `playwright` 1.58.0):

- `outputSchema` given as plain JSON Schema passes through `tools/list` unchanged with the low-level `Server`.
- `structuredContent` returned by a `tools/call` handler reaches the client, and the SDK client rejects `structuredContent` that does not match the tool's `outputSchema` (error -32602).
- Stateless Streamable HTTP (`sessionIdGenerator: undefined`, `enableJsonResponse: true`) answers independent `POST /mcp` requests, including a `tools/call` without a prior `initialize` on the same transport.
- The SDK depends on `zod-to-json-schema` transitively; this package does not import it.
- `ajv` is a direct runtime dependency because Zod cannot consume the manifest's runtime JSON Schemas. It sits behind a two-method interface (`compile`, `validate`) so it can be replaced.
