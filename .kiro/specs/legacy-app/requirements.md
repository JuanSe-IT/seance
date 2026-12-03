# Requirements: legacy-app ("Registro Civil 1999")

## Overview
A fictional 1990s-style civil registry web application. It is the "dead system" that Séance scans and turns into an MCP server. It must look and behave like legacy software (server-rendered HTML, no API) while staying deterministic and testable.

## Glossary and notation
- **Registry**: the Registro Civil 1999 web application (`@seance/legacy`).
- **Store**: the Registry's in-memory record store.
- Acceptance criteria use EARS notation: `THE <system> SHALL <response>` (always), `WHEN <trigger>, THE <system> SHALL <response>` (event), `WHILE <state>, ...` (state), `WHERE <feature or configuration>, ...` (optional feature), `IF <unwanted condition>, THEN THE <system> SHALL <response>` (unwanted behavior).

## Functional Requirements

### FR-1: Create Record Flow
**Priority:** MUST
**Description:** Users can create new civil records through a server-rendered HTML form.

**Acceptance Criteria:**
- FR-1.1: WHEN a user opens the create record page, THE Registry SHALL display a form with the fields full name (text), document number (text), birth date (text, format `dd/mm/yyyy`), birthplace (select with coded values) and initial status (select).
- FR-1.2: THE Registry SHALL associate every input of the create record form with an accessible `<label for>` element.
- FR-1.3: THE Registry SHALL mark every required field of the create record form with `*`.
- FR-1.4: IF a submitted document number already exists, THEN THE Registry SHALL reject the submission, so that document numbers stay unique across all records.
- FR-1.5: IF a submitted birth date does not match `dd/mm/yyyy` or is not a real calendar date (see DR-1), THEN THE Registry SHALL reject the submission.
- FR-1.6: WHEN a create submission is valid, THE Registry SHALL store the record and redirect to the record's detail page.
- FR-1.7: IF a create submission is invalid, THEN THE Registry SHALL display the validation errors on a separate error page that preserves the submitted values.

### FR-2: Search Records Flow
**Priority:** MUST
**Description:** Users can search existing records by document number or name substring.

**Acceptance Criteria:**
- FR-2.1: WHEN a user submits the search form, THE Registry SHALL match a document number exactly, or a name as a case-insensitive substring of the full name.
- FR-2.2: WHEN a search has results, THE Registry SHALL display them in an HTML table with the columns document number, full name, birth date, birthplace and status.
- FR-2.3: THE Registry SHALL link each result row to the record's detail page.
- FR-2.4: WHEN a search matches no records, THE Registry SHALL display a "No records found" message.
- FR-2.5: IF a search is submitted with no parameters, THEN THE Registry SHALL display an error page.

### FR-3: Change Status Flow
**Priority:** MUST
**Description:** Users can change a record's status through a confirmation workflow.

**Acceptance Criteria:**
- FR-3.1: THE Registry SHALL limit status values to ACTIVE, SUSPENDED and ARCHIVED, and SHALL allow any transition among them (see Design Decisions, D-1).
- FR-3.2: WHEN a user requests a status change, THE Registry SHALL require two steps: submitting the change form, then a final submit on a confirmation page.
- FR-3.3: WHEN the confirmation page is displayed, THE Registry SHALL show the old and the new status.
- FR-3.4: WHEN the user cancels from the confirmation page, THE Registry SHALL leave the record unchanged.
- FR-3.5: WHEN the user confirms a status change, THE Registry SHALL update the status and redirect to the record detail page, which shows the new status.
- FR-3.6: IF a submitted status value is not an allowed value, THEN THE Registry SHALL reject it with an error page.

### FR-4: Record Detail View
**Priority:** MUST
**Description:** Each record has a detail page showing all of its information.

**Acceptance Criteria:**
- FR-4.1: WHEN a user opens a record's detail page, THE Registry SHALL display its document number, full name, birth date, birthplace and status.
- FR-4.2: WHEN a user opens a record's detail page, THE Registry SHALL display the creation timestamp in ISO 8601.
- FR-4.3: THE Registry SHALL provide a link from the detail page to change the status.
- FR-4.4: THE Registry SHALL provide a link from the detail page back to search.
- FR-4.5: IF the requested document number does not exist, THEN THE Registry SHALL display an error page with HTTP status 404.

### FR-5: Test Support Reset
**Priority:** MUST
**Description:** A reset endpoint restores a known state for deterministic testing.

**Acceptance Criteria:**
- FR-5.1: WHEN `POST /__reset` is received while the endpoint is enabled, THE Registry SHALL clear all records and restore the seed data.
- FR-5.2: WHERE the environment variable `SEANCE_ENABLE_RESET` is set to `1`, THE Registry SHALL make the reset endpoint available; in every other configuration it is unavailable.
- FR-5.3: WHEN a reset completes, THE Store SHALL hold exactly the same seed state every time, including `createdAt` values.
- FR-5.4: WHILE the reset endpoint is disabled, THE Registry SHALL answer `/__reset` with 404.

## Non-Functional Requirements

### NFR-1: Legacy Aesthetic
**Priority:** MUST
**Description:** The visual design convincingly represents 1990s government software.

**Acceptance Criteria:**
- NFR-1.1: THE Registry SHALL use a table-based layout for page structure, without CSS grid or flexbox.
- NFR-1.2: THE Registry SHALL use a fixed-width design of 800px.
- NFR-1.3: THE Registry SHALL use beveled buttons and a simple gray, blue and white palette.
- NFR-1.4: THE Registry SHALL show "Best viewed at 800x600 resolution" in the footer.
- NFR-1.5: THE Registry SHALL use the fictional institution name "Registro Civil 1999".
- NFR-1.6: THE Registry SHALL NOT use client-side JavaScript frameworks or client-side routing.

### NFR-2: Accessibility Basics
**Priority:** MUST
**Description:** Legacy looks, but the markup supports scanners and screen readers.

**Acceptance Criteria:**
- NFR-2.1: THE Registry SHALL give every form input a `<label for="id">`.
- NFR-2.2: THE Registry SHALL put visible text in every button (no icon-only buttons).
- NFR-2.3: THE Registry SHALL structure tables with `<thead>`, `<tbody>` and `<th>`.
- NFR-2.4: THE Registry SHALL produce valid HTML5 that standard parsers accept.

### NFR-3: Determinism
**Priority:** MUST
**Description:** The same inputs produce the same outputs, so property-based tests are reliable.

**Acceptance Criteria:**
- NFR-3.1: THE Registry SHALL NOT use randomness in record identifiers, sort order or error messages.
- NFR-3.2: THE Store SHALL obtain creation timestamps from an injectable clock; tests inject a fixed clock and the running server uses the system clock.
- NFR-3.3: WHEN the Store is reset, THE Store SHALL give every seed record the same fixed `createdAt`.
- NFR-3.4: WHEN a search returns records, THE Registry SHALL order them by document number (lexicographic).

### NFR-4: No API Surface
**Priority:** MUST
**Description:** The application exposes no programmatic API.

**Acceptance Criteria:**
- NFR-4.1: THE Registry SHALL NOT expose JSON endpoints.
- NFR-4.2: THE Registry SHALL NOT expose REST or GraphQL endpoints.
- NFR-4.3: THE Registry SHALL return `Content-Type: text/html` for every interaction, except as stated in NFR-4.4.
- NFR-4.4: WHEN `/__reset` is requested, THE Registry SHALL answer with plain text or 404.

### NFR-5: Configuration
**Priority:** MUST
**Description:** Runtime configuration through environment variables.

**Acceptance Criteria:**
- NFR-5.1: THE Registry SHALL listen on the port set by `PORT`, with a default of 3000.
- NFR-5.2: THE Registry SHALL enable the reset endpoint through `SEANCE_ENABLE_RESET`, disabled by default.
- NFR-5.3: THE Registry SHALL NOT contain hardcoded secrets or credentials.

### NFR-6: Data Privacy
**Priority:** MUST
**Description:** Only fictional data.

**Acceptance Criteria:**
- NFR-6.1: THE Store SHALL seed exactly 10 records with invented names and fictional document numbers.
- NFR-6.2: THE Registry SHALL NOT contain real personal information.
- NFR-6.3: THE Registry SHALL use generic location codes for birthplaces.
- NFR-6.4: THE Registry SHALL represent a fictional institution.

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
