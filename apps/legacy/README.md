# Registro Civil 1999

Fictional 1990s-style government records application - the "dead system" that Séance will scan and revive.

## Overview

A server-rendered HTML application with no programmatic API, designed to convincingly represent legacy software while remaining deterministic and testable.

## Features

- **Create Record**: Form-based entry with server-side validation
- **Search Records**: Search by document number (exact) or name (substring)
- **Change Status**: Two-step confirmation workflow for status changes
- **Legacy Aesthetic**: Table-based layout, beveled buttons, retro color scheme

## Install

From workspace root:

```bash
npm install
```

## Run

Development mode (with auto-reload):

```bash
npm run dev -w @seance/legacy
```

Production mode:

```bash
npm run start -w @seance/legacy
```

## Test

Run all tests:

```bash
npm run test -w @seance/legacy
```

Run with watch mode:

```bash
npm run test:watch -w @seance/legacy
```

Run only property-based tests:

```bash
npm run test:pbt -w @seance/legacy
```

Type checking:

```bash
npm run typecheck -w @seance/legacy
```

## Environment Variables

- `PORT`: Server port (default: 3000)
- `SEANCE_ENABLE_RESET`: Set to `1` to enable the `/__reset` endpoint for testing (default: disabled)

## Flows

### 1. Create Record

- Navigate to `/records/create`
- Fill in required fields:
  - Document Number (alphanumeric + hyphens)
  - Full Name
  - Birth Date (dd/mm/yyyy format)
  - Birthplace (coded dropdown)
  - Status (ACTIVE, SUSPENDED, or ARCHIVED)
- Submit creates record and redirects to detail page
- Validation errors show on separate error page

### 2. Search Records

- Navigate to `/records/search`
- Enter either:
  - Document Number (exact match), OR
  - Name substring (case-insensitive)
- Results display in HTML table
- Click document number to view detail

### 3. Change Status

- From record detail page, click "Change Status"
- Select new status from dropdown
- Confirm on confirmation page
- Redirects to updated record detail

## Technical Details

- **Framework**: Express 4.x with EJS templates
- **Storage**: In-memory Map (deterministic, resets to seed data)
- **Validation**: Server-side only, legacy-style error pages
- **Testing**: Vitest + fast-check for property-based tests
- **No API**: All endpoints return HTML (Content-Type: text/html)

## Seed Data

Application starts with 10 fictional records covering various birthplaces, statuses, and name patterns for search testing.

## Reset Endpoint

When `SEANCE_ENABLE_RESET=1`:

```bash
curl -X POST http://localhost:3000/__reset
```

Clears all records and restores seed data. Returns plain text "Reset complete".

## Accessibility

While retaining retro aesthetics:
- All form inputs have `<label for>` elements
- Tables use proper `<thead>`, `<tbody>`, `<th>` structure
- Buttons contain visible text
- Valid HTML5

## Design Philosophy

This application intentionally represents 1990s government software:
- Table-based layout (not CSS grid/flexbox for structure)
- Fixed 800px width
- Gray (#C0C0C0) background, blue (#000080) headers
- Beveled buttons (`border-style: outset`)
- "Best viewed at 800x600 resolution" footer
- Server-rendered pages only
- No client-side JavaScript frameworks

The goal is to be realistic enough to test scanning challenges while remaining tractable for deterministic automation.
