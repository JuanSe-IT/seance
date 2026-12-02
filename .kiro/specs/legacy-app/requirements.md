# Requirements: legacy-app ("Registro Civil 1999")

## Overview
A fictional 1990s-style civil registry web application. It is the "dead system" that Séance scans and turns into an MCP server. It must look and behave like legacy software (server-rendered HTML, no API) while staying deterministic and testable.

## Functional Requirements

### FR-1: Create Record Flow
**Priority:** MUST
**Description:** Users can create new civil records through a server-rendered HTML form.

**Acceptance Criteria:**
- FR-1.1: The form includes: full name (text), document number (text), birth date (text, format `dd/mm/yyyy`), birthplace (select with coded values), initial status (select).
- FR-1.2: All inputs have accessible `<label for>` elements.
- FR-1.3: Required fields are marked with `*`.
- FR-1.4: Document numbers are unique across all records.
- FR-1.5: Birth dates match `dd/mm/yyyy` and represent real calendar dates (see DR-1).
- FR-1.6: Successful creation redirects to the record's detail page.
- FR-1.7: Validation errors display on a separate error page that preserves the submitted values.

### FR-2: Search Records Flow
**Priority:** MUST
**Description:** Users can search existing records by document number or name substring.

**Acceptance Criteria:**
- FR-2.1: The search form accepts a document number (exact match) or a name (substring, case-insensitive).
- FR-2.2: Results display in an HTML table with columns: document number, full name, birth date, birthplace, status.
- FR-2.3: Each result row links to the record's detail page.
- FR-2.4: A "No records found" message displays when nothing matches.
- FR-2.5: A search with no parameters shows an error page.

### FR-3: Change Status Flow
**Priority:** MUST
**Description:** Users can change a record's status through a confirmation workflow.

**Acceptance Criteria:**
- FR-3.1: Status values are limited to ACTIVE, SUSPENDED, ARCHIVED. Any transition among them is allowed (see Design Decisions, D-1).
- FR-3.2: A status change requires two steps: form submit, confirmation page, final submit.
- FR-3.3: The confirmation page shows the old and the new status.
- FR-3.4: The user can cancel from the confirmation page without any change.
- FR-3.5: A successful change redirects to the record detail page showing the new status.
- FR-3.6: Invalid status values are rejected with an error page.

### FR-4: Record Detail View
**Priority:** MUST
**Description:** Each record has a detail page showing all of its information.

**Acceptance Criteria:**
- FR-4.1: Displays document number, full name, birth date, birthplace, status.
- FR-4.2: Displays the creation timestamp (ISO 8601).
- FR-4.3: Provides a link to change the status.
- FR-4.4: Provides a link back to search.
- FR-4.5: An unknown document number renders an error page with status 404.

### FR-5: Test Support Reset
**Priority:** MUST
**Description:** A reset endpoint restores a known state for deterministic testing.

**Acceptance Criteria:**
- FR-5.1: `POST /__reset` clears all records and restores the seed data.
- FR-5.2: The endpoint is available only when the environment variable `SEANCE_ENABLE_RESET=1`.
- FR-5.3: Reset returns exactly the same seed state every time, including `createdAt` values.
- FR-5.4: When disabled, `/__reset` returns 404.

## Non-Functional Requirements

### NFR-1: Legacy Aesthetic
**Priority:** MUST
**Description:** The visual design convincingly represents 1990s government software.

**Acceptance Criteria:**
- NFR-1.1: Table-based layout (no CSS grid or flexbox for structure).
- NFR-1.2: Fixed-width design (800px).
- NFR-1.3: Beveled buttons and a simple gray, blue and white palette.
- NFR-1.4: The footer shows "Best viewed at 800x600 resolution".
- NFR-1.5: The institution name is the fictional "Registro Civil 1999".
- NFR-1.6: No client-side JavaScript frameworks or client-side routing.

### NFR-2: Accessibility Basics
**Priority:** MUST
**Description:** Legacy looks, but the markup supports scanners and screen readers.

**Acceptance Criteria:**
- NFR-2.1: Every form input has a `<label for="id">`.
- NFR-2.2: Buttons contain visible text (no icon-only buttons).
- NFR-2.3: Tables use `<thead>`, `<tbody>` and `<th>`.
- NFR-2.4: Valid HTML5 that standard parsers accept.

### NFR-3: Determinism
**Priority:** MUST
**Description:** The same inputs produce the same outputs, so property-based tests are reliable.

**Acceptance Criteria:**
- NFR-3.1: No randomness in record identifiers, sort order or error messages.
- NFR-3.2: The store obtains creation timestamps from an injectable clock. Tests inject a fixed clock; the running server uses the system clock.
- NFR-3.3: Every seed record has a fixed `createdAt`, identical after every reset.
- NFR-3.4: Search results are ordered by document number (lexicographic).

### NFR-4: No API Surface
**Priority:** MUST
**Description:** The application exposes no programmatic API.

**Acceptance Criteria:**
- NFR-4.1: No JSON endpoints.
- NFR-4.2: No REST or GraphQL endpoints.
- NFR-4.3: Every interaction returns `Content-Type: text/html`.
- NFR-4.4: The only exception is `/__reset`, which returns plain text or 404.

### NFR-5: Configuration
**Priority:** MUST
**Description:** Runtime configuration through environment variables.

**Acceptance Criteria:**
- NFR-5.1: `PORT` sets the listening port (default 3000).
- NFR-5.2: `SEANCE_ENABLE_RESET` enables the reset endpoint (default disabled).
- NFR-5.3: No hardcoded secrets or credentials.

### NFR-6: Data Privacy
**Priority:** MUST
**Description:** Only fictional data.

**Acceptance Criteria:**
- NFR-6.1: Exactly 10 seed records with invented names and fictional document numbers.
- NFR-6.2: No real personal information.
- NFR-6.3: Birthplaces use generic location codes.
- NFR-6.4: The institution is fictional.

## Data Requirements

### DR-1: Record Schema
- `documentNumber`: string, unique, required. Letters, digits and hyphens only, 1 to 20 characters. Uniqueness is an exact, case-sensitive match.
- `fullName`: string, required. 2 to 100 characters after trimming. Letters (including Unicode letters such as accented characters), spaces, hyphens and apostrophes only.
- `birthDate`: string, required. Format `dd/mm/yyyy`, a real calendar date between 01/01/1900 and today (inclusive). Impossible dates such as 31/02 are rejected.
- `birthplace`: string, required, one of the codes in DR-2.
- `status`: string, required, one of the values in DR-3.
- `createdAt`: ISO 8601 timestamp set by the store at creation.

### DR-2: Birthplace Codes
- `01` Bogotá D.C.
- `02` Atlántico
- `03` Antioquia
- `04` Valle del Cauca
- `05` Cundinamarca
- `06` Santander
- `07` Otro Departamento

### DR-3: Status Values
- `ACTIVE`: initial status for new records.
- `SUSPENDED`: temporarily inactive.
- `ARCHIVED`: closed.

Any status can change to any other status (see D-1).

### DR-4: Seed Data
Ten fictional records covering:
- Several birthplaces.
- All three status values.
- Different name patterns, for substring search.
- Birth dates spanning several decades (1955 to 1992).
- Document numbers `DOC001` to `DOC010`.
- A fixed `createdAt` of `2000-01-01T00:00:00.000Z` on every seed record.

## Design Decisions
These were open questions; each is resolved in `design.md`.

- **D-1 Status transitions:** unrestricted among the three values. This keeps the flow simple and is enough to exercise a scanner.
- **D-2 Confirmation route:** a separate route `/records/:documentNumber/change-status/confirm` with a `newStatus` query parameter, so the flow is an explicit state machine that is easy to scan.
- **D-3 Error presentation:** a separate error page, consistent with the legacy style and FR-1.7.
- **D-4 Birth date strictness:** reject future dates, dates before 1900 and impossible dates.

## Success Criteria
1. Every FR has passing automated tests.
2. Every correctness property in `design.md` is implemented as a property-based test (fast-check).
3. The server starts with `npm start` from `apps/legacy/`.
4. All three flows work in a standard browser.
5. No JSON endpoints exist (verified by a test).
6. The reset endpoint works when enabled and returns 404 when disabled.
7. The HTML is label-accessible and parses as valid HTML5.

## Traceability
- Flows and data: FR-1 to FR-5, DR-1 to DR-4.
- Look and feel, accessibility, configuration, privacy: NFR-1, NFR-2, NFR-5, NFR-6.
- Determinism and no API: NFR-3, NFR-4.
- Correctness properties: Properties 1 to 7 in `design.md`.
- Resolved decisions: D-1 to D-4.
