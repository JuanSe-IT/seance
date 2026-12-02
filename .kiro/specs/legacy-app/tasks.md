# Tasks: legacy-app ("Registro Civil 1999")

## Task Breakdown

### Phase 1: Foundation & Configuration

#### TASK-001: Project Setup
**Depends on:** None  
**Requirements:** NFR-5  

Setup workspace package structure:
- [ ] Create `apps/legacy/` directory
- [ ] Create `package.json` with name `@seance/legacy`, type `module`
- [ ] Add dependencies: `express@^4.18.0`, `ejs@^3.1.0`
- [ ] Add dev dependencies: `typescript@^5.3.0`, `@types/express`, `@types/node`, `vitest@^1.0.0`, `@fast-check/vitest@^0.1.0`, `fast-check@^3.15.0`, `tsx@^4.7.0`
- [ ] Create `tsconfig.json` (strict mode, ESM, target ES2022)
- [ ] Create `vitest.config.ts`
- [ ] Add scripts: `dev` (tsx watch), `start` (tsx), `build` (tsc), `test`, `test:pbt`, `typecheck`, `lint` (placeholder until ESLint is configured; see design.md, Deviations)
- [ ] Create `.nvmrc` with Node LTS version (20.x)
- [ ] Add to root workspace `package.json` if needed

**Acceptance:**
- `npm install` succeeds from workspace root
- `npm run typecheck -w @seance/legacy` passes (no source yet)

---

#### TASK-002: Directory Structure & Seed Data
**Depends on:** TASK-001  
**Requirements:** DR-4, NFR-6  

Create source structure and seed data:
- [ ] Create directories: `src/`, `src/routes/`, `src/store/`, `src/validation/`, `src/views/`, `public/`, `test/`
- [ ] Create `src/store/seed-data.ts` with `SEED_RECORDS` constant (10 records from design.md)
- [ ] Export types and constants: `CivilRecord`, `BIRTHPLACE_CODES`, `STATUS_VALUES`
- [ ] Give every seed record a fixed `createdAt` of `2000-01-01T00:00:00.000Z`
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
- [ ] Create `src/store/store.ts`
- [ ] Define `CivilRecord` interface (documentNumber, fullName, birthDate, birthplace, status, createdAt); do not name it `Record`, which shadows the TypeScript built-in
- [ ] Define `Clock` type (`() => Date`); the store constructor accepts a clock and defaults to the system clock
- [ ] Define `RecordStore` interface
- [ ] Implement `InMemoryStore` class using `Map<string, CivilRecord>`
- [ ] Implement `create()`: throw a typed error (stable `code`) if the documentNumber exists; set `createdAt` from the injected clock as an ISO string
- [ ] Implement `findByDocumentNumber()`: return record or null
- [ ] Implement `findByNameSubstring()`: case-insensitive, sort by documentNumber
- [ ] Implement `updateStatus()`: throw a typed error (stable `code`) if the record is not found
- [ ] Implement `reset()`: clear map, reload from seed-data
- [ ] Implement `getAll()`: return array of all records
- [ ] Export singleton instance `store`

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
- [ ] Create `test/store.test.ts`
- [ ] Test: create valid record succeeds
- [ ] Test: create duplicate throws error
- [ ] Test: findByDocumentNumber returns correct record
- [ ] Test: findByDocumentNumber returns null for missing
- [ ] Test: findByNameSubstring case-insensitive match
- [ ] Test: findByNameSubstring returns sorted results
- [ ] Test: updateStatus changes status
- [ ] Test: updateStatus throws for missing record
- [ ] Test: reset clears and reloads seed data
- [ ] Test: getAll returns all records

**Acceptance:**
- `npm run test -w @seance/legacy` passes all store tests (10+ assertions)

---

#### TASK-005: Input Validation Functions
**Depends on:** TASK-002  
**Requirements:** FR-1, FR-2, FR-3, DR-1, DR-2, DR-3, D-4  

Implement validators:
- [ ] Create `src/validation/validators.ts`
- [ ] Define `ValidationError` and `ValidationResult` types
- [ ] Implement `validateCreateInput()`:
  - [ ] Required: documentNumber, fullName, birthDate, birthplace, status
  - [ ] documentNumber: alphanumeric + hyphens, 1-20 chars
  - [ ] fullName: 2 to 100 chars after trimming; Unicode letters, spaces, hyphens, apostrophes
  - [ ] birthDate: format dd/mm/yyyy, real calendar date, 1900-01-01 to today (UTC arithmetic), reject impossible dates
  - [ ] birthplace: one of BIRTHPLACE_CODES
  - [ ] status: one of STATUS_VALUES
- [ ] Implement `validateSearchInput()`:
  - [ ] At least one of: documentNumber or nameSubstring
  - [ ] nameSubstring: min 2 chars if provided
- [ ] Implement `validateStatusChange()`:
  - [ ] Required: newStatus
  - [ ] newStatus: one of STATUS_VALUES
- [ ] Helper: `parseDateDDMMYYYY(dateStr: string): Date | null`

**Acceptance:**
- All validators return correct `ValidationResult`
- Invalid inputs caught with appropriate field/message
- Typecheck passes

---

#### TASK-006: Validation Unit Tests
**Depends on:** TASK-005  
**Requirements:** FR-1, FR-2, FR-3  

Unit tests for validators:
- [ ] Create `test/validation.test.ts`
- [ ] Test: validateCreateInput accepts valid input
- [ ] Test: rejects missing required fields
- [ ] Test: rejects invalid documentNumber formats
- [ ] Test: rejects invalid birthDate formats (wrong separator, order)
- [ ] Test: rejects impossible dates (31/02, 32/01, month 13)
- [ ] Test: rejects future dates
- [ ] Test: rejects dates before 1900
- [ ] Test: rejects invalid birthplace codes
- [ ] Test: rejects invalid status values
- [ ] Test: validateSearchInput requires at least one field
- [ ] Test: validateSearchInput accepts documentNumber only
- [ ] Test: validateSearchInput accepts nameSubstring only
- [ ] Test: validateStatusChange rejects invalid status

**Acceptance:**
- `npm run test -w @seance/legacy` passes all validation tests (15+ assertions)

---

### Phase 3: Views & Styles

#### TASK-007: Layout & CSS
**Depends on:** TASK-001  
**Requirements:** NFR-1, NFR-2  

Create layout and legacy styles:
- [ ] Create `src/views/layout.ejs`:
  - [ ] Table-based layout, 800px centered
  - [ ] Blue header bar (#000080) with "Registro Civil 1999"
  - [ ] White content area
  - [ ] Gray footer (#C0C0C0) with "Best viewed at 800x600 resolution"
  - [ ] Link to `/styles.css`
  - [ ] `<%- body %>` placeholder
- [ ] Create `public/styles.css`:
  - [ ] Gray background (#C0C0C0)
  - [ ] Beveled buttons (border-style: outset, background #E0E0E0)
  - [ ] Input fields: border 2px inset
  - [ ] Tables: border="1" cellpadding/spacing
  - [ ] Small font sizes
  - [ ] No flexbox/grid

**Acceptance:**
- Layout renders with header, content area, footer
- Styles match 1990s aesthetic
- CSS validates or is intentionally retro

---

#### TASK-008: View Templates
**Depends on:** TASK-007  
**Requirements:** FR-1, FR-2, FR-3, FR-4, NFR-2  

Create all EJS templates:
- [ ] `src/views/home.ejs`:
  - [ ] Welcome message
  - [ ] Links to /records/create and /records/search
- [ ] `src/views/create-form.ejs`:
  - [ ] Form with fields: documentNumber, fullName, birthDate, birthplace (select), status (select)
  - [ ] Labels with `for` attribute
  - [ ] Required markers `*`
  - [ ] Submit button
- [ ] `src/views/record-detail.ejs`:
  - [ ] Display all record fields in a table
  - [ ] Show createdAt
  - [ ] Link to change status
  - [ ] Link back to search
- [ ] `src/views/search-form.ejs`:
  - [ ] Fields: documentNumber, nameSubstring
  - [ ] Submit button
- [ ] `src/views/search-results.ejs`:
  - [ ] Table with columns: document number, full name, birth date, birthplace, status
  - [ ] Each row links to /records/:documentNumber
  - [ ] Show "No records found" if empty
- [ ] `src/views/status-confirm.ejs`:
  - [ ] Display old status and new status
  - [ ] Confirm button (POST form)
  - [ ] Cancel link
- [ ] `src/views/error.ejs`:
  - [ ] Display error heading
  - [ ] List validation errors
  - [ ] Link back to previous page or home
  - [ ] Optionally show submitted values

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
- [ ] Create `src/app.ts`
- [ ] Set up Express with EJS view engine
- [ ] Configure views directory
- [ ] Serve static files from `public/`
- [ ] Parse `application/x-www-form-urlencoded` bodies
- [ ] Set `Content-Type: text/html` for all HTML responses
- [ ] Mount route handlers (to be created)
- [ ] 404 handler (render error page)
- [ ] 500 error handler (render generic error)
- [ ] Export `app` for testing

**Acceptance:**
- App compiles
- Static files served from /styles.css
- Typecheck passes

---

#### TASK-010: Home & Reset Routes
**Depends on:** TASK-009  
**Requirements:** FR-5, NFR-5  

Implement home and reset:
- [ ] Create `src/routes/index.ts`
- [ ] `GET /`: render `home.ejs`
- [ ] `POST /__reset`:
  - [ ] Check `process.env.SEANCE_ENABLE_RESET === '1'`
  - [ ] If enabled: call `store.reset()`, return plain text "Reset complete" (200)
  - [ ] If disabled: return 404
- [ ] Export router

**Acceptance:**
- Home page loads
- Reset endpoint works when enabled
- Reset endpoint 404s when disabled

---

#### TASK-011: Create Record Route
**Depends on:** TASK-005, TASK-008, TASK-009  
**Requirements:** FR-1, DR-1  

Implement create flow:
- [ ] Create `src/routes/records.ts`
- [ ] `GET /records/create`: render `create-form.ejs`
- [ ] `POST /records/create`:
  - [ ] Parse body: documentNumber, fullName, birthDate, birthplace, status
  - [ ] Call `validateCreateInput()`
  - [ ] If invalid: render `error.ejs` with errors, preserve values
  - [ ] If valid: try `store.create()`
  - [ ] If duplicate: catch error, render error page "Document number already exists"
  - [ ] If success: redirect to `/records/:documentNumber`
- [ ] Export router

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
- [ ] In `src/routes/records.ts`:
- [ ] `GET /records/search`: render `search-form.ejs`
- [ ] `POST /records/search`:
  - [ ] Parse body: documentNumber, nameSubstring
  - [ ] Call `validateSearchInput()`
  - [ ] If invalid: render error page
  - [ ] If documentNumber: call `store.findByDocumentNumber()`, wrap in array
  - [ ] If nameSubstring: call `store.findByNameSubstring()`
  - [ ] Render `search-results.ejs` with results array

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
- [ ] In `src/routes/records.ts`:
- [ ] `GET /records/:documentNumber`:
  - [ ] Call `store.findByDocumentNumber(params.documentNumber)`
  - [ ] If not found: render error page with 404
  - [ ] If found: render `record-detail.ejs` with record data

**Acceptance:**
- Existing record displays all fields
- Missing record shows 404 error

---

#### TASK-014: Change Status Routes
**Depends on:** TASK-005, TASK-008, TASK-009  
**Requirements:** FR-3, DR-3  

Implement status change flow:
- [ ] Create `src/routes/status.ts`
- [ ] `GET /records/:documentNumber/change-status`:
  - [ ] Fetch record
  - [ ] Render form with status dropdown (current status pre-selected)
- [ ] `POST /records/:documentNumber/change-status`:
  - [ ] Parse body: newStatus
  - [ ] Call `validateStatusChange()`
  - [ ] If invalid: render error page
  - [ ] If valid: redirect to `/records/:documentNumber/change-status/confirm?newStatus=X`
- [ ] `GET /records/:documentNumber/change-status/confirm`:
  - [ ] Fetch record
  - [ ] Read query param `newStatus`
  - [ ] Validate newStatus again
  - [ ] Render `status-confirm.ejs` with old and new status
- [ ] `POST /records/:documentNumber/change-status/confirm`:
  - [ ] Parse body: newStatus
  - [ ] Validate
  - [ ] Call `store.updateStatus(documentNumber, newStatus)`
  - [ ] Redirect to `/records/:documentNumber`
- [ ] Export router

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
- [ ] Create `src/index.ts`
- [ ] Import `app` from `app.ts`
- [ ] Read `PORT` from env (default 3000)
- [ ] Call `app.listen(PORT)`
- [ ] Log "Server running on http://localhost:{PORT}"
- [ ] Handle SIGINT/SIGTERM for graceful shutdown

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
- [ ] Create `test/routes.test.ts`
- [ ] Start the Express app on an ephemeral port and use the built-in `fetch` (no extra HTTP-test dependency)
- [ ] Test: GET / returns 200
- [ ] Test: GET /records/create returns form
- [ ] Test: POST /records/create with valid data redirects
- [ ] Test: POST /records/create with invalid data returns error
- [ ] Test: POST /records/create with duplicate returns error
- [ ] Test: GET /records/search returns form
- [ ] Test: POST /records/search by document number returns result
- [ ] Test: POST /records/search by name substring returns results
- [ ] Test: POST /records/search with no input returns error
- [ ] Test: GET /records/:documentNumber returns detail
- [ ] Test: GET /records/MISSING returns 404
- [ ] Test: POST /__reset with env disabled returns 404
- [ ] Test: POST /__reset with env enabled returns 200
- [ ] Test: Status change flow complete (3 requests)
- [ ] Test: `/records/create` and `/records/search` are not captured by `/records/:documentNumber`
- [ ] Test: no response has a JSON content type (NFR-4)

**Acceptance:**
- All route tests pass (15+ tests)
- Coverage includes happy paths and error cases

---

#### TASK-017: Property-Based Tests
**Depends on:** TASK-004, TASK-006, TASK-016  
**Requirements:** All FR, NFR-3, NFR-4, Properties 1-7 (design.md)  

Implement the correctness properties with fast-check:
- [ ] Create `test/properties.pbt.test.ts`, using `fast-check` and `@fast-check/vitest`
- [ ] Define the shared arbitraries from design.md:
  - [ ] `validDocumentNumberArb`: letters, digits, hyphens, 5-15 chars, excluding `DOC001`-`DOC010`
  - [ ] `validNameArb`: fixed alphabet of letters (with accents), spaces, hyphens, apostrophes; 2-50 chars after trimming
  - [ ] `validBirthDateArb`: year/month/day integers (1900-2024, real month length, UTC), formatted `dd/mm/yyyy`; no `new Date()` upper bound
  - [ ] `validBirthplaceArb`, `validStatusArb`: `fc.constantFrom` over the DR-2 and DR-3 values
  - [ ] `validRecordArb`: `fc.record` combining the above
  - [ ] `invalidBirthDateArb`: impossible day, impossible month, wrong separator, wrong field order, future date, year before 1900
- [ ] Reset the store before every run
- [ ] **Property 1:** create then find by document number returns the created record
- [ ] **Property 2:** a duplicate document number is rejected and the store is unchanged
- [ ] **Property 3:** every date from `invalidBirthDateArb` fails with a `birthDate` error
- [ ] **Property 4:** any string outside the allowed statuses fails with a `newStatus` error
- [ ] **Property 5:** after arbitrary creations, `reset()` restores the seed state including `createdAt`
- [ ] **Property 6:** every `validRecordArb` value passes validation and can be created and found
- [ ] **Property 7:** through the real HTTP routes (`POST /records/create`, then `POST /records/search`), the created record is returned; `numRuns: 10`; `POST /__reset` before each run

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
- [ ] Create `apps/legacy/README.md`:
  - [ ] Overview
  - [ ] Install: `npm install` from workspace root
  - [ ] Run: `npm run dev -w @seance/legacy`
  - [ ] Test: `npm run test -w @seance/legacy`
  - [ ] Environment variables: PORT, SEANCE_ENABLE_RESET
  - [ ] Three flows described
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
- [ ] Run `npm run typecheck -w @seance/legacy` → must pass
- [ ] Run `npm run build -w @seance/legacy` → must pass
- [ ] Run `npm run lint -w @seance/legacy` (or add ESLint if not configured)
- [ ] Fix any type errors
- [ ] Fix any linting errors
- [ ] Verify all imports use explicit extensions if required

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
- [ ] `npm run typecheck -w @seance/legacy` passes
- [ ] `npm run test -w @seance/legacy` passes (unit + PBT)
- [ ] Server starts and serves all three flows
- [ ] No JSON endpoints exist
- [ ] Committed to local git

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
