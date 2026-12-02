---
inclusion: always
---

# Technical decisions

## Stack
- **Language/runtime:** TypeScript (strict), ESM only, Node.js LTS. Pin the version in `.nvmrc`, `engines`, and the Dockerfile.
- **Monorepo:** npm workspaces. No Turborepo/Nx/Lerna (unneeded overhead for 4 packages).
- **Schemas:** Zod 4 is the single source of truth. Generate JSON Schema with the built-in `z.toJSONSchema()` (default draft 2020-12).
  - Do NOT add `zod-to-json-schema` (no longer maintained; superseded by Zod 4's native conversion).
- **MCP server:** `@modelcontextprotocol/sdk` pinned to the stable **v1.x** line. Do NOT use the v2 / main branch (pre-alpha).
  - Transports: **stdio** (local, used from Kiro) and **Streamable HTTP** (hosted). Do NOT implement the deprecated HTTP+SSE transport.
  - Tools are dynamic (loaded from a manifest at runtime). Prefer the SDK's low-level `Server` API with `tools/list` and `tools/call` handlers returning the manifest's JSON Schema, instead of registering static Zod tools. Validate tool inputs at call time against the manifest schema. If the high-level `McpServer` API proves simpler and works with dynamic tools, document why in the design.
  - The SDK has a peer dependency on `zod`. Verify the installed SDK version works with the installed Zod 4 version before building on it. If not, pin compatible versions and record it in the relevant spec's `design.md`.
- **Browser automation:** Playwright (Chromium only). Locator priority: role/label/text first, CSS last. Always use auto-waiting locators; no fixed sleeps.
  - Hide execution behind an `Executor` interface (`execute(tool, input) -> output`) so another executor could be swapped in later. Implement only the Playwright executor now.
- **Testing:** Vitest + `fast-check` via `@fast-check/vitest`.
  - Property tests against the real app are slow: cap `numRuns` (start at 25), give each run an isolated, reset app state (see legacy app `/__reset`), and keep a separate fast suite (pure schema properties, many runs) and a slow suite (browser round trip, few runs).
  - Never write a model that copies the implementation; the model must be simpler than the system under test.
- **Legacy app:** Express (server-rendered HTML, in-memory store). No client framework.
- **Dashboard:** Vite + React + TypeScript. Live scan progress via Server-Sent Events (simplest). Served as static files by the same Node server in production (single container).
- **Deployment:** ONE Docker container based on the official Playwright image (`mcr.microsoft.com/playwright:<tag>-noble`). The image tag MUST match the installed `playwright` package version. Serves dashboard + legacy app + MCP HTTP endpoint.
  - Playwright needs enough memory and shared memory; configure the host accordingly and run the browser with sandbox-safe settings. Prefer running as the non-root `pwuser` when feasible.
  - Verify the container build and a public deploy early, before the UI is polished.

## Do NOT use
`zod-to-json-schema`, MCP SDK v2/main, SSE transport, Puppeteer/Selenium/Cypress, ORMs or real databases, GraphQL, microservices, Turborepo/Nx, state-management libraries beyond React built-ins, CSS-in-JS runtimes, any paid API as a hard requirement.

## LLM usage
Optional and OFF by default. Tool names/descriptions come from deterministic heuristics (labels, headings). An LLM naming pass is a stretch goal and must never be required to run, test, or deploy the project (no API keys in the repo or hosted app).

## Quality gates
`npm run lint`, `npm run typecheck`, `npm test` must pass before any commit that closes a task. Add scripts: `lint`, `typecheck`, `test`, `test:pbt`, `build`.

## Decision log
Record any deviation from this file in the relevant spec's `design.md` (decision and reason). Do not deviate silently.
