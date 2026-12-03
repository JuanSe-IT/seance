/**
 * Property-based tests for the legacy app (see design.md, Correctness Properties).
 *
 * Properties 1-6 run against the store and validators with many runs.
 * Property 7 goes through the real HTTP routes and uses few runs.
 */

import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import { afterAll, beforeAll, beforeEach, describe, expect } from 'vitest';
import { fc, test } from '@fast-check/vitest';
import { app } from '../src/app.js';
import { store } from '../src/store/store.js';
import { SEED_RECORDS, STATUS_VALUES } from '../src/store/seed-data.js';
import {
  validateCreateInput,
  validateStatusChange
} from '../src/validation/validators.js';

// ---------------------------------------------------------------------------
// Arbitraries
// ---------------------------------------------------------------------------

const SEED_DOCUMENT_NUMBERS = new Set(SEED_RECORDS.map((r) => r.documentNumber));

const DOC_CHARS = [...'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-'];
const validDocumentNumberArb = fc
  .array(fc.constantFrom(...DOC_CHARS), { minLength: 5, maxLength: 15 })
  .map((chars) => chars.join(''))
  .filter((doc) => !SEED_DOCUMENT_NUMBERS.has(doc));

const NAME_CHARS = [...'abcdefghijklmnopqrstuvwxyzáéíóúñüABCDEFGHIJKLMNOPQRSTUVWXYZÁÉÍÓÚÑ  -\''];
const validNameArb = fc
  .array(fc.constantFrom(...NAME_CHARS), { minLength: 2, maxLength: 50 })
  .map((chars) => chars.join('').trim())
  .filter((name) => name.length >= 2);

const pad = (n: number, width: number) => String(n).padStart(width, '0');
const daysInMonth = (year: number, month: number) =>
  new Date(Date.UTC(year, month, 0)).getUTCDate();
const format = (day: number, month: number, year: number) =>
  `${pad(day, 2)}/${pad(month, 2)}/${pad(year, 4)}`;

const yearMonthArb = (minYear: number, maxYear: number) =>
  fc.tuple(fc.integer({ min: minYear, max: maxYear }), fc.integer({ min: 1, max: 12 }));

const validBirthDateArb = yearMonthArb(1900, 2024).chain(([year, month]) =>
  fc.integer({ min: 1, max: daysInMonth(year, month) }).map((day) => format(day, month, year))
);

const validBirthplaceArb = fc.constantFrom('01', '02', '03', '04', '05', '06', '07');
const validStatusArb = fc.constantFrom(...STATUS_VALUES);

const validRecordArb = fc.record({
  documentNumber: validDocumentNumberArb,
  fullName: validNameArb,
  birthDate: validBirthDateArb,
  birthplace: validBirthplaceArb,
  status: validStatusArb
});

const nextYear = new Date().getUTCFullYear() + 1;

const invalidBirthDateArb = fc.oneof(
  // impossible day: beyond the real length of that month
  yearMonthArb(1900, 2024).chain(([year, month]) =>
    fc
      .integer({ min: daysInMonth(year, month) + 1, max: 99 })
      .map((day) => format(day, month, year))
  ),
  // impossible month
  fc
    .tuple(fc.integer({ min: 1900, max: 2024 }), fc.integer({ min: 13, max: 99 }), fc.integer({ min: 1, max: 28 }))
    .map(([year, month, day]) => format(day, month, year)),
  // wrong separator
  fc
    .tuple(validBirthDateArb, fc.constantFrom('-', '.', ' ', ''))
    .map(([date, separator]) => date.split('/').join(separator)),
  // wrong field order (yyyy/mm/dd)
  validBirthDateArb.map((date) => date.split('/').reverse().join('/')),
  // future date
  fc
    .tuple(fc.integer({ min: nextYear, max: 9999 }), fc.integer({ min: 1, max: 12 }), fc.integer({ min: 1, max: 28 }))
    .map(([year, month, day]) => format(day, month, year)),
  // before 1900
  fc
    .tuple(fc.integer({ min: 1, max: 1899 }), fc.integer({ min: 1, max: 12 }), fc.integer({ min: 1, max: 28 }))
    .map(([year, month, day]) => format(day, month, year))
);

// ---------------------------------------------------------------------------
// Properties 1-6: store and validators
// ---------------------------------------------------------------------------

describe('pbt store and validation properties', () => {
  beforeEach(() => {
    store.reset();
  });

  test.prop([validRecordArb], { numRuns: 100 })(
    'pbt 1: create then find returns the created record',
    (input) => {
      store.reset();
      const created = store.create(input);
      expect(store.findByDocumentNumber(input.documentNumber)).toEqual(created);
    }
  );

  test.prop([validRecordArb, validRecordArb], { numRuns: 100 })(
    'pbt 2: a duplicate document number is rejected and the store is unchanged',
    (first, second) => {
      store.reset();
      store.create(first);
      const before = store.getAll();
      expect(() => store.create({ ...second, documentNumber: first.documentNumber })).toThrow();
      expect(store.getAll()).toEqual(before);
    }
  );

  test.prop([invalidBirthDateArb], { numRuns: 200 })(
    'pbt 3: invalid birth dates are rejected with a birthDate error',
    (birthDate) => {
      const result = validateCreateInput({
        documentNumber: 'DOC123',
        fullName: 'John Doe',
        birthDate,
        birthplace: '01',
        status: 'ACTIVE'
      });
      expect(result.valid).toBe(false);
      expect(result.errors.some((e) => e.field === 'birthDate')).toBe(true);
    }
  );

  test.prop([fc.string().filter((s) => !(STATUS_VALUES as readonly string[]).includes(s))], {
    numRuns: 200
  })('pbt 4: a status outside the allowed set is rejected', (newStatus) => {
    const result = validateStatusChange({ newStatus });
    expect(result.valid).toBe(false);
    expect(result.errors.some((e) => e.field === 'newStatus')).toBe(true);
  });

  test.prop(
    [fc.uniqueArray(validRecordArb, { maxLength: 5, selector: (r) => r.documentNumber })],
    { numRuns: 100 }
  )('pbt 5: reset restores the seed state including createdAt', (extra) => {
    store.reset();
    // Deep copy: the store hands out live objects and updateStatus mutates them in place
    const seed = structuredClone(store.getAll());
    extra.forEach((record) => store.create(record));
    if (seed.length > 0) store.updateStatus(seed[0].documentNumber, 'ARCHIVED');
    store.reset();
    expect(store.getAll()).toEqual(seed);
  });

  test.prop([validRecordArb], { numRuns: 100 })(
    'pbt 6: every valid record passes validation and can be created and found',
    (input) => {
      store.reset();
      expect(validateCreateInput(input).valid).toBe(true);
      store.create(input);
      expect(store.findByDocumentNumber(input.documentNumber)).not.toBeNull();
    }
  );
});

// ---------------------------------------------------------------------------
// Property 7: create then search through the real HTTP routes
// ---------------------------------------------------------------------------

describe('pbt http round trip', () => {
  let server: Server;
  let baseUrl: string;

  beforeAll(async () => {
    process.env.SEANCE_ENABLE_RESET = '1';
    await new Promise<void>((resolve) => {
      server = app.listen(0, '127.0.0.1', resolve);
    });
    baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });

  afterAll(async () => {
    delete process.env.SEANCE_ENABLE_RESET;
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });

  const form = (path: string, fields: Record<string, string>) =>
    fetch(`${baseUrl}${path}`, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams(fields).toString(),
      redirect: 'manual'
    });

  const escapeHtml = (text: string) =>
    text
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&#34;')
      .replace(/'/g, '&#39;');

  test.prop([validRecordArb], { numRuns: 10 })(
    'pbt 7: create then search through the HTTP routes returns the record',
    async (input) => {
      expect((await form('/__reset', {})).status).toBe(200);

      const created = await form('/records/create', input);
      expect(created.status).toBe(302);
      expect(created.headers.get('location')).toBe(`/records/${input.documentNumber}`);

      const search = await form('/records/search', {
        documentNumber: input.documentNumber,
        nameSubstring: ''
      });
      expect(search.status).toBe(200);
      const html = await search.text();
      expect(html).toContain(`href="/records/${input.documentNumber}"`);
      expect(html).toContain(escapeHtml(input.fullName));
    }
  );
});
