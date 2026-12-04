# Séance

**Legacy web apps with no API, summoned as verified MCP tools.**

Many business systems still run as server-rendered web apps from another era: forms, tables, no API. AI agents can only reach them by guessing at screenshots. Séance takes a different path: it scans the app once in a real browser, compiles what it finds into a typed contract (the **Spirit Manifest**), verifies every tool against the live app, and serves the tools to any MCP client. Deterministic, auditable, no language model in the loop at run time.

- Live demo: https://d2f9ohnw7q35gn.cloudfront.net
  - `/` is the dashboard: the resurrected app, its tools, the exorcism results and client configuration.
  - `/records/search` is the resurrected legacy app, Registro Civil 1999.
  - `/mcp` is the MCP endpoint (Streamable HTTP, `POST` only). MCP clients connect through this public URL: `https://d2f9ohnw7q35gn.cloudfront.net/mcp`. The origin behind CloudFront is not reachable directly.
- Video: https://youtu.be/f-aqRXdJ1c0
- License: MIT

## How it works
1. **Summon.** The scanner (`packages/core`, Playwright and Chromium) opens a legacy app on an allowlisted origin, finds its forms and result tables, and, when you opt in with `--submit-forms`, submits each form once with synthetic values and reads the page it lands on.
2. **Contract.** It writes a Spirit Manifest: one tool per flow, a JSON Schema for each tool's input and output, and the exact browser steps. The schema is Zod 4, emitted as JSON Schema. Serialization is canonical, so the same app gives the same bytes.
3. **Exorcise.** `seance exorcise` calls every tool through a real MCP client against the live app and checks each result against its output schema.
4. **Serve.** `seance serve` exposes the tools over stdio and Streamable HTTP. Read-only tools are annotated as such; tools that change data are annotated as not read-only, so clients can ask before running them.

The demo target is **Registro Civil 1999**, a deliberately old-fashioned, fictional civil registry with three flows: create a record, search records, and change a record's status through a confirmation page. All of its data is invented.

## Repository layout
| Path | What it is |
|---|---|
| `apps/legacy` | Registro Civil 1999 (Express and EJS), the app being resurrected |
| `packages/core` | Spirit Manifest schema, validation, canonical serialization, and the scanner |
| `packages/mcp-runtime` | The MCP server and the `seance` command (`serve`, `exorcise`) with a confined browser executor |
| `apps/dashboard` | One static page: the resurrected app, its tools, exorcism results and client configuration |
| `apps/server` | Single-container entry: a gateway in front of the legacy app, the MCP runtime (`POST /mcp`) and the dashboard |
| `deploy/aws` | CloudFormation template, host scripts, and deploy, smoke test and teardown scripts |
| `deploy/cloudrun` | Backup deployment runbook and script |
| `.kiro` | Specs, steering, hooks, the MCP configuration and the `medium` agent |

## Run it locally
Requirements: Node.js 24 and npm.
```
npm ci
npx playwright install chromium
npm start -w @seance/legacy            # Registro Civil 1999 on http://localhost:3000
```
In another terminal, serve its tools over Streamable HTTP:
```
node packages/mcp-runtime/bin/seance.mjs serve --manifest packages/core/examples/legacy-manifest.json --allow-local-target localhost --http 8080
```
The runtime listens on the loopback interface unless you pass `--host`. Without `--http` it speaks MCP over stdio, which is how Kiro starts it.

Verify the tools against the running app (this creates and changes records, so use a local instance):
```
node packages/mcp-runtime/bin/seance.mjs exorcise --manifest packages/core/examples/legacy-manifest.json --fixtures packages/mcp-runtime/fixtures/legacy-exorcism.json --include-mutating --allow-local-target localhost
```
Without `--include-mutating`, tools that change data are reported as skipped. The report is written to `exorcism-report.json` unless you pass `--report <file>`.

Use it from Kiro: open the repository in Kiro; `.kiro/settings/mcp.json` already registers the server over stdio. Select the `medium` agent, which can use only the Séance tools, and ask: *"Find the record for document DOC002 and suspend it."* `search_records` runs on its own; `change_record_status` asks you first.

Scan an app yourself (this submits its forms and creates records in the target, so use a local instance you can restart):
```
npm run summon -w @seance/core -- http://localhost:3000/ --allow-origin http://localhost:3000 --submit-forms --out manifest.json
```
Other flags: `--max-pages <n>`, `--name <text>`, `--generated-at <instant>`; the `packages/core` README documents the scanner and its security model.

The dashboard is a static build:
```
npm run build -w @seance/dashboard     # output in apps/dashboard/dist
npm run dev -w @seance/dashboard       # development server
```

## Tests
```
npm test                                   # fast suites of every workspace
npm run test:pbt                           # property-based tests
npm run test:integration -w @seance/core   # real Chromium against the legacy app
```
The fast suites hold more than 500 tests, including property-based tests with fast-check: manifest round trip and canonical form, path substitution that never leaves the origin, regular-expression safety, address classification, the origin filter, the call gate, the legacy store, and rate limiting. The integration suites need Chromium.

## Security
- The scanner and the runtime reach only allowlisted origins. Internal and link-local addresses (for example 169.254.169.254) are refused before any request, DNS answers are pinned, and every browser request goes through an origin filter.
- Page content is data, never instructions. Page scripts are disabled while scanning.
- Manifest patterns that could make matching slow are rejected when a manifest is loaded.
- The public deployment runs in a read-only container with all capabilities dropped, behind CloudFront with a secret origin header. Per-client rate limits and a record cap protect the demo.

## Deploy
`deploy/aws` holds the CloudFormation template (one EC2 instance behind CloudFront), the host scripts with automatic rollback, and the deploy, smoke test and teardown scripts. `deploy/cloudrun` is the backup option. The root `Dockerfile` builds the single-container image that runs `apps/server`; the live demo runs that image.

## License
MIT. See `LICENSE`.
