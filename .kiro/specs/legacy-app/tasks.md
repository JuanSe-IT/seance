# Tasks: legacy-app ("Registro Civil 1999")

## Task Breakdown

### Phase 1: Foundation & Configuration

#### TASK-001: Project Setup
**Depends on:** None  
**Requirements:** NFR-5  

Setup workspace package structure:
- [x] Create `apps/legacy/` directory
- [x] Create `package.json` with name `@seance/legacy`, type `module`
- [x] Add dependencies: `express@^4.18.0`, `ejs@^3.1.0`
- [x] Add dev dependencies: `typescript@^5.3.0`, `@types/express`, `@types/node`, `vitest@^1.0.0`, `@fast-check/vitest@^0.1.0`, `fast-check@^3.15.0`, `tsx@^4.7.0`
- [x] Create `tsconfig.json` (strict mode, ESM, target ES2022)
- [ ] Create `vitest.config.ts`
- [x] Add scripts: `dev` (tsx watch), `start` (tsx), `build` (tsc), `test`, `test:pbt`, `typecheck`, `lint` (placeholder until ESLint is configured; see design.md, Deviations)
- [ ] Create `.nvmrc` with Node LTS version (20.x)
- [x] Add to root workspace `package.json` if needed

**Acceptance:**
- `npm install` succeeds from workspace root
- `npm run typecheck -w @seance/legacy` passes (no source yet)

---

#### TASK-002: Directory Structure & Seed Data
**Depends on:** TASK-001  
**Requirements:** DR-4, NFR-6  

Create source structure and seed data:
- [x] Create directories: `src/`, `src/routes/`, `src/store/`, `src/validation/`, `src/views/`, `public/`, `test/`
- [x] Create `src/store/seed-data.ts` with `SEED_RECORDS` constant (10 records from design.md)
- [x] Export types and constants: `CivilRecord`, `BIRTHPLACE_CODES`, `STATUS_VALUES`
- [x] Give every seed record a fixed `createdAt` of `2000-01-01T00:00:00.000Z`
- [ ] Add JSDoc comments for each seed record

**Acceptance:**
- `seed-data.ts` exports array of 10 records
- All records have unique document numbers
- Birth dates span 1955-1992
- All status values represented
- Typecheck passes

---

### Phase 2: Core Store & Validation

#### TASK-003: In-Memory Store
**Depends on:** TASK-002  
**Requirements:** FR-1, FR-2, FR-3, FR-5, DR-1, NFR-3  

Implement the record store:
- [x] Create `src/store/store.ts`
- [x] Define `CivilRecord` interface (documentNumber, fullName, birthDate, birthplace, status, createdAt); do not name it `Record`, which shadows the TypeScript built-in
- [x] Define `Clock` type (`() => Date`); the store constructor accepts a clock and defaults to the system clock
- [x] Define `RecordStore` interface
- [x] Implement `InMemoryStore` class using `Map<string, CivilRecord>`
- [x] Implement `create()`: throw a typed error (stable `code`) if the documentNumber exists; set `createdAt` from the injected clock as an ISO string
- [x] Implement `findByDocumentNumber()`: return record or null
- [x] Implement `findByNameSubstring()`: case-insensitive, sort by documentNumber
- [x] Implement `updateStatus()`: throw a typed error (stable `code`) if the record is not found
- [x] Implement `reset()`: clear map, reload from seed-data
- [x] Implement `getAll()`: return array of all records
- [x] Export singleton instance `store`

**Acceptance:**
- All methods have correct signatures
- `create()` throws on duplicate
- `reset()` returns to seed state
- Typecheck passes

---

#### TASK-004: Store Unit Tests
**Depends on:** TASK-003  
**Requirements:** FR-1, FR-2, FR-3, FR-5  

Unit tests for store:
- [x] Create `test/store.test.ts`
- [x] Test: create valid record succeeds
- [x] Test: create duplicate throws error
- [x] Test: findByDocumentNumber returns correct record
- [x] Test: findByDocumentNumber returns null for missing
- [x] Test: findByNameSubstring case-insensitive match
- [x] Test: findByNameSubstring returns sorted results
- [x] Test: updateStatus changes status
- [x] Test: updateStatus throws for missing record
- [x] Test: reset clears and reloads seed data
- [x] Test: getAll returns all records

**Acceptance:**
- `npm run test -w @seance/legacy` passes all store tests (10+ assertions)

---

#### TASK-005: Input Validation Functions
**Depends on:** TASK-002  
**Requirements:** FR-1, FR-2, FR-3, DR-1, DR-2, DR-3, D-4  

Implement validators:
- [x] Create `src/validation/validators.ts`
- [x] Define `ValidationError` and `ValidationResult` types
- [x] Implement `validateCreateInput()`:
  - [x] Required: documentNumber, fullName, birthDate, birthplace, status
  - [x] documentNumber: alphanumeric + hyphens, 1-20 chars
  - [x] fullName: 2 to 100 chars after trimming; Unicode letters, spaces, hyphens, apostrophes
  - [x] birthDate: format dd/mm/yyyy, real calendar date, 1900-01-01 to today (UTC arithmetic), reject impossible dates
  - [x] birthplace: one of BIRTHPLACE_CODES
  - [x] status: one of STATUS_VALUES
- [x] Implement `validateSearchInput()`:
  - [x] At least one of: documentNumber or nameSubstring
  - [x] nameSubstring: min 2 chars if provided
- [x] Implement `validateStatusChange()`:
  - [x] Required: newStatus
  - [x] newStatus: one of STATUS_VALUES
- [x] Helper: `parseDateDDMMYYYY(dateStr: string): Date | null`

**Acceptance:**
- All validators return correct `ValidationResult`
- Invalid inputs caught with appropriate field/message
- Typecheck passes

---

#### TASK-006: Validation Unit Tests
**Depends on:** TASK-005  
**Requirements:** FR-1, FR-2, FR-3  

Unit tests for validators:
- [x] Create `test/validation.test.ts`
- [x] Test: validateCreateInput accepts valid input
- [x] Test: rejects missing required fields
- [x] Test: rejects invalid documentNumber formats
- [x] Test: rejects invalid birthDate formats (wrong separator, order)
- [x] Test: rejects impossible dates (31/02, 32/01, month 13)
- [x] Test: rejects future dates
- [x] Test: rejects dates before 1900
- [x] Test: rejects invalid birthplace codes
- [x] Test: rejects invalid status values
- [x] Test: validateSearchInput requires at least one field
- [x] Test: validateSearchInput accepts documentNumber only
- [x] Test: validateSearchInput accepts nameSubstring only
- [x] Test: validateStatusChange rejects invalid status

**Acceptance:**
- `npm run test -w @seance/legacy` passes all validation tests (15+ assertions)

---

### Phase 3: Views & Styles

#### TASK-007: Layout & CSS
**Depends on:** TASK-001  
**Requirements:** NFR-1, NFR-2  

Create layout and legacy styles:
- [x] Create `src/views/layout.ejs`:
  - [x] Table-based layout, 800px centered
  - [x] Blue header bar (#000080) with "Registro Civil 1999"
  - [x] White content area
  - [x] Gray footer (#C0C0C0) with "Best viewed at 800x600 resolution"
  - [x] Link to `/styles.css`
  - [x] `<%- body %>` placeholder
- [x] Create `public/styles.css`:
  - [x] Gray background (#C0C0C0)
  - [x] Beveled buttons (border-style: outset, background #E0E0E0)
  - [x] Input fields: border 2px inset
  - [x] Tables: border="1" cellpadding/spacing
  - [x] Small font sizes
  - [x] No flexbox/grid

**Acceptance:**
- Layout renders with header, content area, footer
- Styles match 1990s aesthetic
- CSS validates or is intentionally retro

---

#### TASK-008: View Templates
**Depends on:** TASK-007  
**Requirements:** FR-1, FR-2, FR-3, FR-4, NFR-2  

Create all EJS templates:
- [x] `src/views/home.ejs`:
  - [x] Welcome message
  - [x] Links to /records/create and /records/search
- [x] `src/views/create-form.ejs`:
  - [x] Form with fields: documentNumber, fullName, birthDate, birthplace (select), status (select)
  - [x] Labels with `for` attribute
  - [x] Required markers `*`
  - [x] Submit button
- [x] `src/views/record-detail.ejs`:
  - [x] Display all record fields in a table
  - [x] Show createdAt
  - [x] Link to change status
  - [x] Link back to search
- [x] `src/views/search-form.ejs`:
  - [x] Fields: documentNumber, nameSubstring
  - [x] Submit button
- [x] `src/views/search-results.ejs`:
  - [x] Table with columns: document number, full name, birth date, birthplace, status
  - [x] Each row links to /records/:documentNumber
  - [x] Show "No records found" if empty
- [x] `src/views/status-confirm.ejs`:
  - [x] Display old status and new status
  - [x] Confirm button (POST form)
  - [x] Cancel link
- [x] `src/views/error.ejs`:
  - [x] Display error heading
  - [x] List validation errors
  - [x] Link back to previous page or home
  - [x] Optionally show submitted values

**Acceptance:**
- All templates use `layout.ejs`
- All inputs have labels
- All templates render without EJS errors (manual check)

---

### Phase 4: Routes & Application

#### TASK-009: Express App Configuration
**Depends on:** TASK-003, TASK-007  
**Requirements:** NFR-4, NFR-5  

Configure Express app:
- [x] Create `src/app.ts`
- [x] Set up Express with EJS view engine
- [x] Configure views directory
- [x] Serve static files from `public/`
- [x] Parse `application/x-www-form-urlencoded` bodies
- [x] Set `Content-Type: text/html` for all HTML responses
- [x] Mount route handlers (to be created)
- [x] 404 handler (render error page)
- [x] 500 error handler (render generic error)
- [x] Export `app` for testing

**Acceptance:**
- App compiles
- Static files served from /styles.css
- Typecheck passes

---

#### TASK-010: Home & Reset Routes
**Depends on:** TASK-009  
**Requirements:** FR-5, NFR-5  

Implement home and reset:
- [x] Create `src/routes/index.ts`
- [x] `GET /`: render `home.ejs`
- [x] `POST /__reset`:
  - [x] Check `process.env.SEANCE_ENABLE_RESET === '1'`
  - [x] If enabled: call `store.reset()`, return plain text "Reset complete" (200)
  - [x] If disabled: return 404
- [x] Export router

**Acceptance:**
- Home page loads
- Reset endpoint works when enabled
- Reset endpoint 404s when disabled

---

#### TASK-011: Create Record Route
**Depends on:** TASK-005, TASK-008, TASK-009  
**Requirements:** FR-1, DR-1  

Implement create flow:
- [x] Create `src/routes/records.ts`
- [x] `GET /records/create`: render `create-form.ejs`
- [x] `POST /records/create`:
  - [x] Parse body: documentNumber, fullName, birthDate, birthplace, status
  - [x] Call `validateCreateInput()`
  - [x] If invalid: render `error.ejs` with errors, preserve values
  - [x] If valid: try `store.create()`
  - [x] If duplicate: catch error, render error page "Document number already exists"
  - [x] If success: redirect to `/records/:documentNumber`
- [x] Export router

**Acceptance:**
- Create form renders
- Valid submission redirects to record detail
- Invalid submission shows error page
- Duplicate document number shows error

---

#### TASK-012: Search Routes
**Depends on:** TASK-005, TASK-008, TASK-009  
**Requirements:** FR-2  

Implement search flow:
- [x] In `src/routes/records.ts`:
- [x] `GET /records/search`: render `search-form.ejs`
- [x] `POST /records/search`:
  - [x] Parse body: documentNumber, nameSubstring
  - [x] Call `validateSearchInput()`
  - [x] If invalid: render error page
  - [x] If documentNumber: call `store.findByDocumentNumber()`, wrap in array
  - [x] If nameSubstring: call `store.findByNameSubstring()`
  - [x] Render `search-results.ejs` with results array

**Acceptance:**
- Search form renders
- Search by document number returns exact match
- Search by name substring returns multiple results
- No results shows "No records found"
- Empty search shows error

---

#### TASK-013: Record Detail Route
**Depends on:** TASK-008, TASK-009  
**Requirements:** FR-4  

Implement record detail:
- [x] In `src/routes/records.ts`:
- [x] `GET /records/:documentNumber`:
  - [x] Call `store.findByDocumentNumber(params.documentNumber)`
  - [x] If not found: render error page with 404
  - [x] If found: render `record-detail.ejs` with record data

**Acceptance:**
- Existing record displays all fields
- Missing record shows 404 error

---

#### TASK-014: Change Status Routes
**Depends on:** TASK-005, TASK-008, TASK-009  
**Requirements:** FR-3, DR-3  

Implement status change flow:
- [x] Create `src/routes/status.ts`
- [x] `GET /records/:documentNumber/change-status`:
  - [x] Fetch record
  - [x] Render form with status dropdown (current status pre-selected)
- [x] `POST /records/:documentNumber/change-status`:
  - [x] Parse body: newStatus
  - [x] Call `validateStatusChange()`
  - [x] If invalid: render error page
  - [x] If valid: redirect to `/records/:documentNumber/change-status/confirm?newStatus=X`
- [x] `GET /records/:documentNumber/change-status/confirm`:
  - [x] Fetch record
  - [x] Read query param `newStatus`
  - [x] Validate newStatus again
  - [x] Render `status-confirm.ejs` with old and new status
- [x] `POST /records/:documentNumber/change-status/confirm`:
  - [x] Parse body: newStatus
  - [x] Validate
  - [x] Call `store.updateStatus(documentNumber, newStatus)`
  - [x] Redirect to `/records/:documentNumber`
- [x] Export router

**Acceptance:**
- Status change form renders
- Confirmation page shows old and new status
- Confirm completes and redirects
- Cancel link returns without change
- Invalid status rejected

---

#### TASK-015: Server Entry Point
**Depends on:** TASK-010, TASK-011, TASK-012, TASK-013, TASK-014  
**Requirements:** NFR-5  

Create server entry:
- [x] Create `src/index.ts`
- [x] Import `app` from `app.ts`
- [x] Read `PORT` from env (default 3000)
- [x] Call `app.listen(PORT)`
- [x] Log "Server running on http://localhost:{PORT}"
- [x] Handle SIGINT/SIGTERM for graceful shutdown

**Acceptance:**
- `npm run dev -w @seance/legacy` starts server
- Server listens on configured port
- All routes accessible

---

### Phase 5: Testing & Quality

#### TASK-016: Route Integration Tests
**Depends on:** TASK-015  
**Requirements:** FR-1, FR-2, FR-3, FR-4, FR-5  

Integration tests for routes:
- [x] Create `test/routes.test.ts`
- [x] Start the Express app on an ephemeral port and use the built-in `fetch` (no extra HTTP-test dependency)
- [x] Test: GET / returns 200
- [x] Test: GET /records/create returns form
- [x] Test: POST /records/create with valid data redirects
- [x] Test: POST /records/create with invalid data returns error
- [x] Test: POST /records/create with duplicate returns error
- [x] Test: GET /records/search returns form
- [x] Test: POST /records/search by document number returns result
- [x] Test: POST /records/search by name substring returns results
- [x] Test: POST /records/search with no input returns error
- [x] Test: GET /records/:documentNumber returns detail
- [x] Test: GET /records/MISSING returns 404
- [x] Test: POST /__reset with env disabled returns 404
- [x] Test: POST /__reset with env enabled returns 200
- [x] Test: Status change flow complete (3 requests)
- [x] Test: `/records/create` and `/records/search` are not captured by `/records/:documentNumber`
- [x] Test: no response has a JSON content type (NFR-4)

**Acceptance:**
- All route tests pass (15+ tests)
- Coverage includes happy paths and error cases

---

#### TASK-017: Property-Based Tests
**Depends on:** TASK-004, TASK-006, TASK-016  
**Requirements:** All FR, NFR-3, NFR-4, Properties 1-7 (design.md)  

Implement the correctness properties with fast-check:
- [x] Create `test/properties.pbt.test.ts`, using `fast-check` and `@fast-check/vitest`
- [x] Define the shared arbitraries from design.md:
  - [x] `validDocumentNumberArb`: letters, digits, hyphens, 5-15 chars, excluding `DOC001`-`DOC010`
  - [x] `validNameArb`: fixed alphabet of letters (with accents), spaces, hyphens, apostrophes; 2-50 chars after trimming
  - [x] `validBirthDateArb`: year/month/day integers (1900-2024, real month length, UTC), formatted `dd/mm/yyyy`; no `new Date()` upper bound
  - [x] `validBirthplaceArb`, `validStatusArb`: `fc.constantFrom` over the DR-2 and DR-3 values
  - [x] `validRecordArb`: `fc.record` combining the above
  - [x] `invalidBirthDateArb`: impossible day, impossible month, wrong separator, wrong field order, future date, year before 1900
- [x] Reset the store before every run
- [x] **Property 1:** create then find by document number returns the created record
- [x] **Property 2:** a duplicate document number is rejected and the store is unchanged
- [x] **Property 3:** every date from `invalidBirthDateArb` fails with a `birthDate` error
- [x] **Property 4:** any string outside the allowed statuses fails with a `newStatus` error
- [x] **Property 5:** after arbitrary creations, `reset()` restores the seed state including `createdAt`
- [x] **Property 6:** every `validRecordArb` value passes validation and can be created and found
- [x] **Property 7:** through the real HTTP routes (`POST /records/create`, then `POST /records/search`), the created record is returned; `numRuns: 10`; `POST /__reset` before each run

**Acceptance:**
- `npm run test:pbt -w @seance/legacy` passes all 7 properties
- Properties 1-6 use at least 100 runs each; Property 7 uses a low run count
- If a property finds a bug, fix the code and add a regression example test; never weaken the property
---

#### TASK-018: Manual Browser Testing & README
**Depends on:** TASK-015, TASK-017  
**Requirements:** Deliverable checks  

Final verification:
- [ ] Start server locally
- [ ] Manually test all three flows in browser:
  - [ ] Create record with valid data
  - [ ] Create record with invalid data (see error)
  - [ ] Search by document number
  - [ ] Search by name substring
  - [ ] Change status (full confirmation flow)
- [ ] Verify visual appearance matches legacy aesthetic
- [ ] Verify no JSON endpoints (inspect network tab)
- [x] Create `apps/legacy/README.md`:
  - [x] Overview
  - [x] Install: `npm install` from workspace root
  - [x] Run: `npm run dev -w @seance/legacy`
  - [x] Test: `npm run test -w @seance/legacy`
  - [x] Environment variables: PORT, SEANCE_ENABLE_RESET
  - [x] Three flows described
- [ ] Update root `README.md` with legacy app section

**Acceptance:**
- All flows work in browser
- Visual matches requirements
- README complete
- No JSON endpoints exist

---

### Phase 6: Integration & Commit

#### TASK-019: Lint & Typecheck
**Depends on:** TASK-018  
**Requirements:** Quality gates  

Quality checks:
- [x] Run `npm run typecheck -w @seance/legacy` → must pass
- [x] Run `npm run build -w @seance/legacy` → must pass
- [ ] Run `npm run lint -w @seance/legacy` (or add ESLint if not configured)
- [x] Fix any type errors
- [ ] Fix any linting errors
- [x] Verify all imports use explicit extensions if required

**Acceptance:**
- Typecheck passes with no errors
- Lint passes or no linter configured yet (defer to later task)

---

#### TASK-020: Commit by Logical Change
**Depends on:** TASK-019  
**Requirements:** Repository conventions (Conventional Commits, no private files)  

Commit to local git, one commit per logical change, for example:
- [ ] `docs(legacy-app): add requirements, design and tasks`
- [ ] `feat(legacy-app): add store, seed data and validators`
- [ ] `feat(legacy-app): add views, styles and routes`
- [ ] `test(legacy-app): add unit, route and property-based tests`
- [ ] `docs(legacy-app): add package README`
- [ ] Before each commit, run `git status --short` and `git diff --cached --name-only` and confirm only intended files are staged
- [ ] Stage explicit paths, never the whole tree

**Acceptance:**
- Each commit contains one logical change
- No private files or local paths committed
- Every commit message follows Conventional Commits
---

**Definition of Done (entire spec):**
- [ ] All 20 tasks completed
- [x] `npm run typecheck -w @seance/legacy` passes
- [x] `npm run test -w @seance/legacy` passes (unit + PBT)
- [x] Server starts and serves all three flows
- [x] No JSON endpoints exist
- [x] Committed to local git

## Traceability

| Task | Requirements | Design Components |
|------|--------------|-------------------|
| 001-002 | NFR-5, NFR-6, DR-4 | Project structure, seed data |
| 003-004 | FR-1,2,3,5, DR-1, NFR-3 | Store implementation |
| 005-006 | FR-1,2,3, DR-1,2,3 | Validation functions |
| 007-008 | NFR-1, NFR-2, FR-1,2,3,4 | Views and CSS |
| 009-015 | All FR, NFR-4, NFR-5 | Routes and app |
| 016-017 | All FR, NFR-4, Properties 1-7 | Tests |
| 018-020 | Deliverable checks | QA and commit |
