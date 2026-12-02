# Design: legacy-app ("Registro Civil 1999")

## Architecture

### Technology Stack
- **Runtime:** Node.js (LTS version from `.nvmrc`)
- **Framework:** Express 4.x
- **Template engine:** EJS
- **Storage:** in-memory `Map`
- **Testing:** Vitest, fast-check (`@fast-check/vitest`)
- **Package:** `@seance/legacy` in the npm workspace

### Directory Structure
```
apps/legacy/
├── src/
│   ├── index.ts              # Entry point, server startup
│   ├── app.ts                # Express app configuration
│   ├── routes/
│   │   ├── index.ts          # Home page and reset endpoint
│   │   ├── records.ts        # Create, search, detail
│   │   └── status.ts         # Change status flow
│   ├── store/
│   │   ├── store.ts          # In-memory store
│   │   └── seed-data.ts      # Fixed seed records
│   ├── validation/
│   │   └── validators.ts     # Input validation functions
│   └── views/
│       ├── layout.ejs
│       ├── home.ejs
│       ├── create-form.ejs
│       ├── record-detail.ejs
│       ├── search-form.ejs
│       ├── search-results.ejs
│       ├── status-change-form.ejs
│       ├── status-confirm.ejs
│       └── error.ejs
├── public/
│   └── styles.css
├── test/
│   ├── store.test.ts
│   ├── validation.test.ts
│   ├── routes.test.ts
│   └── properties.pbt.test.ts
├── package.json
├── tsconfig.json
└── vitest.config.ts
```

### Deviations from repository conventions
- **Test location:** the repository convention places tests next to the code. This package keeps them in `test/` because the tests exercise the store, validators and HTTP routes together and the directory keeps `src/` limited to runtime code. Test file names still follow `*.test.ts` and `*.pbt.test.ts`.
- **Linting:** the `lint` script is a placeholder until ESLint is configured for the workspace. The typecheck (`tsc --noEmit`) and the tests are the active quality gates for this package.

## Component Design

### 1. Data Store (`store/store.ts`)

The record type is named `CivilRecord` so it does not shadow TypeScript's built-in `Record<K, V>` utility type.

```typescript
export interface CivilRecord {
  documentNumber: string;
  fullName: string;
  birthDate: string; // dd/mm/yyyy
  birthplace: string;
  status: 'ACTIVE' | 'SUSPENDED' | 'ARCHIVED';
  createdAt: string; // ISO 8601
}

export type Clock = () => Date;

export interface RecordStore {
  create(record: Omit<CivilRecord, 'createdAt'>): CivilRecord;
  findByDocumentNumber(docNumber: string): CivilRecord | null;
  findByNameSubstring(substring: string): CivilRecord[];
  updateStatus(docNumber: string, newStatus: CivilRecord['status']): CivilRecord;
  reset(): void;
  getAll(): CivilRecord[];
}
```

**Behavior:**
- Uses a `Map<string, CivilRecord>` keyed by document number (exact match).
- The store takes a `Clock` (default: system clock). `create()` sets `createdAt` from the clock. Tests inject a fixed clock.
- Seed records carry a fixed `createdAt` (`2000-01-01T00:00:00.000Z`), so `reset()` produces an identical state every time.
- `create()` throws a typed error when the document number already exists.
- `updateStatus()` throws a typed error when the record does not exist.
- `findByNameSubstring()` is case-insensitive and sorted by document number.
- Concurrency control is not needed: single process, in-memory demo data.

### 2. Validation (`validation/validators.ts`)

```typescript
export interface ValidationError { field: string; message: string; }
export interface ValidationResult { valid: boolean; errors: ValidationError[]; }

export function validateCreateInput(data: {
  documentNumber?: string; fullName?: string; birthDate?: string;
  birthplace?: string; status?: string;
}): ValidationResult;

export function validateSearchInput(data: {
  documentNumber?: string; nameSubstring?: string;
}): ValidationResult;

export function validateStatusChange(data: { newStatus?: string }): ValidationResult;
```

**Rules (single source for requirements, tests and generators; see DR-1):**
- **documentNumber:** required; letters, digits, hyphens; 1 to 20 characters.
- **fullName:** required; 2 to 100 characters after trimming; Unicode letters, spaces, hyphens, apostrophes.
- **birthDate:** required; `dd/mm/yyyy`; a real calendar date from 01/01/1900 to today; impossible dates such as 31/02 are rejected. Date arithmetic uses UTC to avoid time-zone drift.
- **birthplace:** required; one of the DR-2 codes.
- **status:** required; ACTIVE, SUSPENDED or ARCHIVED.
- **search:** at least one of documentNumber or nameSubstring; nameSubstring has at least 2 characters.

### 3. Routes

#### Home and reset (`routes/index.ts`)
- `GET /` renders `home.ejs` with links to create and search.
- `POST /__reset` calls `store.reset()` and returns plain text "Reset complete" (200). It returns 404 unless `SEANCE_ENABLE_RESET === '1'`.

#### Records (`routes/records.ts`)
Registration order matters: the fixed paths `/records/create` and `/records/search` are registered **before** `/records/:documentNumber`, otherwise the parameter route would capture them.
- `GET /records/create` renders `create-form.ejs`.
- `POST /records/create` validates, calls `store.create()`, redirects to `/records/:documentNumber`. On validation errors it renders `error.ejs` (400). On a duplicate it renders `error.ejs` (409).
- `GET /records/search` renders `search-form.ejs`.
- `POST /records/search` validates, queries the store, renders `search-results.ejs` or `error.ejs`.
- `GET /records/:documentNumber` renders `record-detail.ejs`, or `error.ejs` with 404.

#### Status (`routes/status.ts`)
- `GET /records/:documentNumber/change-status` renders the status form with the current status pre-selected.
- `POST /records/:documentNumber/change-status` validates and redirects to `/records/:documentNumber/change-status/confirm?newStatus=X`.
- `GET /records/:documentNumber/change-status/confirm` validates the query parameter and renders `status-confirm.ejs` with the old and new status.
- `POST /records/:documentNumber/change-status/confirm` validates, calls `store.updateStatus()`, redirects to `/records/:documentNumber`.

### 4. Views (EJS)

**Layout (`layout.ejs`):** an 800px centered table with a navy header bar ("Registro Civil 1999"), a white content cell and a gray footer ("Best viewed at 800x600 resolution").

**Error page (`error.ejs`):** heading "Error", the list of errors, a link back to the form or home, and the submitted values in a table when applicable.

**Forms:** table layout, `<label for>` on every input, `*` on required fields, beveled submit buttons, dropdowns for birthplace and status.

### 5. Styles (`public/styles.css`)
Gray background (`#C0C0C0`), navy header (`#000080`), beveled buttons (`border-style: outset`, `#E0E0E0`), 800px fixed width, small Arial text, inputs with a 2px inset border. No flexbox or grid.

## Data Flow Examples

### Create Record
1. `GET /records/create` renders an empty form.
2. `POST /records/create` runs `validateCreateInput()`.
3. Invalid: render `error.ejs` with the errors and submitted values.
4. Valid: `store.create()`; a duplicate renders the error page "Document number already exists".
5. Success: redirect to `/records/:documentNumber`.

### Search
1. `GET /records/search` renders the form.
2. `POST /records/search` runs `validateSearchInput()`.
3. Invalid: render the error page.
4. Valid: query by document number or name substring and render `search-results.ejs`; an empty result renders "No records found".

### Change Status
1. From the detail page: `GET /records/:documentNumber/change-status`.
2. `POST` the selected status; the server redirects to the confirmation URL.
3. The confirmation page shows "Current: ACTIVE, New: ARCHIVED".
4. `POST` the confirmation with the hidden `newStatus`; the server updates the store and redirects to the detail page.

## Correctness Properties

Each property is implemented as a property-based test in `test/properties.pbt.test.ts`.

**Shared arbitraries**
- `validDocumentNumberArb`: letters, digits and hyphens, 5 to 15 characters, excluding the seed document numbers `DOC001` to `DOC010`.
- `validNameArb`: 2 to 50 characters drawn from a fixed alphabet of letters (including accented letters), spaces, hyphens and apostrophes, trimmed, with at least 2 characters after trimming.
- `validBirthDateArb`: generated as integers (year 1900 to 2024, month 1 to 12, and a day-of-month between 1 and the real length of that month in UTC) and formatted as `dd/mm/yyyy`. No dependence on the current time or local time zone.
- `validBirthplaceArb`, `validStatusArb`: `fc.constantFrom` over the DR-2 and DR-3 values.
- `validRecordArb`: `fc.record` combining the above.
- Every run starts from `store.reset()`.

### Property 1: Create then search round trip (FR-1, FR-2)
For any valid record, creating it and then finding it by document number returns exactly the created record.
```typescript
test.prop([validRecordArb], { numRuns: 100 })('create then find returns the record', (input) => {
  store.reset();
  const created = store.create(input);
  expect(store.findByDocumentNumber(input.documentNumber)).toEqual(created);
});
```

### Property 2: Duplicate document number rejected (FR-1.4)
Creating a second record with an existing document number throws and leaves the store unchanged.
```typescript
test.prop([validRecordArb, validRecordArb])('duplicate document number is rejected', (r1, r2) => {
  store.reset();
  store.create(r1);
  const before = store.getAll();
  expect(() => store.create({ ...r2, documentNumber: r1.documentNumber })).toThrow();
  expect(store.getAll()).toEqual(before);
});
```

### Property 3: Invalid birth dates rejected (FR-1.5, DR-1)
Any date string that is not a real `dd/mm/yyyy` calendar date between 1900 and today fails validation with a `birthDate` error. Invalid strings come from generators, not fixed constants:
- impossible day: a month plus a day greater than that month's length (including 29/02 in non-leap years, 30/02, 31/04);
- impossible month: 13 to 99;
- wrong separator: one of `-`, `.`, space, or none;
- wrong field order: `yyyy/mm/dd`;
- future date: any date after today;
- before 1900: any year from 0001 to 1899.
```typescript
test.prop([invalidBirthDateArb])('invalid birth dates are rejected', (birthDate) => {
  const result = validateCreateInput({ ...validBaseInput, birthDate });
  expect(result.valid).toBe(false);
  expect(result.errors.some(e => e.field === 'birthDate')).toBe(true);
});
```

### Property 4: Status restricted to the allowed set (FR-3.6)
Any string outside ACTIVE, SUSPENDED, ARCHIVED fails `validateStatusChange` with a `newStatus` error.
```typescript
test.prop([fc.string().filter(s => !STATUS_VALUES.includes(s))])('invalid status rejected', (newStatus) => {
  const result = validateStatusChange({ newStatus });
  expect(result.valid).toBe(false);
  expect(result.errors.some(e => e.field === 'newStatus')).toBe(true);
});
```

### Property 5: Reset restores the seed state (FR-5.3)
After arbitrary creations and status changes, `reset()` yields a store equal to the initial seed state, including `createdAt` values.
```typescript
test.prop([fc.array(validRecordArb, { maxLength: 5 })])('reset restores the seed state', (extra) => {
  store.reset();
  const seed = store.getAll();
  extra.forEach(r => store.create(r));
  store.reset();
  expect(store.getAll()).toEqual(seed);
});
```

### Property 6: Valid inputs pass validation and can be stored (FR-1)
Any record from `validRecordArb` passes `validateCreateInput` and can be created and found. This keeps the generators and the validator consistent with each other.

### Property 7: Create then search through the real HTTP routes (FR-1, FR-2, NFR-4)
Against the running Express app (ephemeral port, `SEANCE_ENABLE_RESET=1`, `POST /__reset` before each run): for any valid record, `POST /records/create` answers with a redirect to `/records/<documentNumber>`, and `POST /records/search` with that document number returns HTML containing the document number and the (HTML-escaped) full name. This property is slow, so it uses `numRuns: 10`.

## Seed Data (`store/seed-data.ts`)

Ten fixed records. Each has `createdAt: '2000-01-01T00:00:00.000Z'`.

| documentNumber | fullName | birthDate | birthplace | status |
|---|---|---|---|---|
| DOC001 | María González | 15/03/1965 | 01 | ACTIVE |
| DOC002 | Juan Pérez | 22/07/1978 | 03 | ACTIVE |
| DOC003 | Ana Rodríguez | 08/11/1982 | 02 | SUSPENDED |
| DOC004 | Carlos Martínez | 30/05/1970 | 04 | ACTIVE |
| DOC005 | Luisa Fernández | 12/09/1988 | 01 | ARCHIVED |
| DOC006 | Pedro Sánchez | 03/01/1955 | 05 | ARCHIVED |
| DOC007 | Isabel Torres | 19/06/1992 | 06 | ACTIVE |
| DOC008 | Miguel Ramírez | 25/12/1980 | 03 | ACTIVE |
| DOC009 | Carmen López | 07/04/1975 | 07 | SUSPENDED |
| DOC010 | José García | 14/02/1968 | 02 | ACTIVE |

The names are chosen to exercise substring search (for example "María" vs "Carmen", "González" vs "García").

## Configuration
- `PORT`: listening port (default 3000).
- `SEANCE_ENABLE_RESET`: `1` enables `/__reset`; any other value disables it.

## Error Handling
- Validation errors: `error.ejs` with status 400.
- Record not found: `error.ejs` with status 404.
- Duplicate document number: `error.ejs` with status 409.
- Internal errors: generic error page with status 500; details go to the server log only.

## Design Decisions
- **D-1 Status transitions:** unrestricted among ACTIVE, SUSPENDED, ARCHIVED. Simpler, and sufficient to exercise a scanner.
- **D-2 Confirmation route:** a separate route `/records/:documentNumber/change-status/confirm` with the `newStatus` query parameter. A clearer state machine that is easy to scan.
- **D-3 Error presentation:** a separate error page, consistent with the legacy aesthetic and FR-1.7.
- **D-4 Birth date validation:** reject future dates, dates before 1900-01-01 and impossible dates, using UTC date arithmetic.

## Security Considerations
- No authentication (out of scope).
- Input validation at the HTTP boundary; no `eval`, no shell calls.
- EJS escapes output with `<%= %>`; raw `<%- %>` is used only for the layout body.
- No persistent storage, so no injection into a database.
- The reset endpoint exists only when `SEANCE_ENABLE_RESET=1`.

## Performance
Not a concern for this scope: O(1) lookup by document number, O(n) substring search, around 100 records at most.

## Testing Strategy
1. **Unit tests** (`*.test.ts`): store, validators, route handlers.
2. **Property-based tests** (`*.pbt.test.ts`): Properties 1 to 7, with a store reset before every run. Properties 1 to 6 are fast (many runs); Property 7 goes through HTTP and uses few runs.
3. **Manual check:** the three flows in a browser, plus a check that no JSON endpoint exists.
4. Browser-level end-to-end tests are out of scope here.

## Traceability

| Requirement | Design component |
|-------------|------------------|
| FR-1 | `routes/records.ts` POST /records/create, `validators.ts`, `store.create()` |
| FR-2 | `routes/records.ts` search routes, `store.findBy*()` |
| FR-3 | `routes/status.ts`, `store.updateStatus()` |
| FR-4 | `routes/records.ts` GET /records/:documentNumber, `record-detail.ejs` |
| FR-5 | POST /__reset, `store.reset()`, environment check |
| NFR-1, NFR-2 | `views/*.ejs`, `public/styles.css` |
| NFR-3 | injectable clock, fixed seed `createdAt`, sorted results |
| NFR-4 | all routes return `text/html`; Property 7 |
| NFR-5 | `src/index.ts` reads `PORT` and `SEANCE_ENABLE_RESET` |
| NFR-6, DR-4 | `seed-data.ts` |
| DR-1 to DR-3 | `store.ts`, `validators.ts` |
| Properties 1 to 7 | `test/properties.pbt.test.ts` |
