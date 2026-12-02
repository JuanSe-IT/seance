---
inclusion: always
---

# Repository structure and conventions

```
seance/
  .kiro/                  # committed, never ignored
    steering/             # product.md, tech.md, structure.md, security.md, 00-operating-rules.md
    specs/                # one folder per spec
    hooks/
    agents/
    settings/             # mcp.json (no secrets, no absolute paths)
  apps/
    legacy/               # "Registro Civil 1999" (Express, server-rendered HTML)
    dashboard/            # Vite + React
  packages/
    core/                 # manifest schema (Zod) + scanner
    mcp-runtime/          # MCP server that executes a manifest
  .env.example            # placeholders only
  README.md
  LICENSE                 # MIT
  Dockerfile
```

## Conventions
- Package names: `@seance/core`, `@seance/mcp-runtime`, `@seance/legacy`, `@seance/dashboard`.
- Files: `kebab-case.ts`. Types/classes `PascalCase`. Functions/variables `camelCase`. MCP tool names: `snake_case`, verb first (`create_record`, `search_records`, `change_record_status`).
- Imports: ESM with explicit extensions where required; no deep imports across packages (import from the package entry point only); no circular dependencies.
- Tests live next to the code: `*.test.ts` (examples, fast) and `*.pbt.test.ts` (property-based).
- Public types are exported from each package's `src/index.ts`.
- One responsibility per module; keep files under ~300 lines; extract rather than grow.
- Errors: throw typed errors with a stable `code`; never swallow errors; never log secrets.
- Generated artifacts (snapshots, example manifests) live under `examples/` or `__snapshots__/`, never mixed with source.
- Only files needed to build, run, test and understand the project are tracked.
