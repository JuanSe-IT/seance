---
inclusion: always
---

# Product: SEANCE ("Talk to the dead systems")

## One-liner
Séance turns legacy web applications that have no API into verified MCP servers, so AI agents can use them.

## Problem
Banks, hospitals, governments and small businesses (especially in Latin America) run critical software built decades ago, with no API. For AI agents these systems are "dead": an agent cannot use them. Today's options are brittle RPA scripts or general browser agents that are expensive and non-deterministic, because a language model improvises the UI on every run.

## Solution: compile once, run deterministically
1. **Scan** the legacy UI (forms, fields, buttons, result tables, flows).
2. **Compile** a typed, auditable contract: the **Spirit Manifest** (`manifest.json`) with a JSON Schema per tool.
3. **Serve** the manifest as an MCP server that executes each tool deterministically with Playwright (no language model at runtime).
4. **Verify** the manifest against the real app with property-based tests called **exorcism tests**.

## Glossary (use these words consistently in code, UI and docs)
- **Séance / summon:** scanning a legacy app and producing its manifest.
- **Spirit Manifest:** the typed contract describing the app's tools (inputs, outputs, steps).
- **Exorcism tests:** property-based tests (fast-check) that prove the manifest behaves correctly against the real app.
- **Legacy target:** the demo app "Registro Civil 1999" (fictional).

## Scope: five pieces
1. `apps/legacy`: fictional 1990s-style app "Registro Civil 1999", plain server-rendered HTML, three flows (create record, search, change status), no JSON/API endpoints.
2. `packages/core`: Spirit Manifest schema (Zod) and a Playwright scanner that produces `manifest.json`.
3. `packages/mcp-runtime`: loads a manifest and exposes each flow as an MCP tool (stdio and Streamable HTTP).
4. Exorcism tests: property-based tests for the invariants below.
5. `apps/dashboard`: polished, spooky-themed UI showing the live scan, discovered tools, manifest editor, exorcism results, and a copy-paste configuration snippet for MCP clients.

## Verification invariants
- Every generated manifest produces valid JSON Schemas.
- manifest -> serialize -> parse is identical (round trip).
- For any valid generated input, `create` then `search` returns the created record (against the real app).
- Invalid inputs are rejected before touching the UI.

## Flagship scenario
Kiro builds Séance, then Kiro's own agent uses the generated MCP server to operate the 1999 system in natural language.

## Design direction
Spooky but legible and accessible: dark theme, one accent color, monospace for manifest and tool names, WCAG AA contrast, no heavy animation that hides information. Polish over quantity.

## Non-goals
Authentication systems, databases beyond in-memory for the demo, multi-tenant features, scanning arbitrary public URLs on the hosted version, mobile apps, anything outside the five pieces.
