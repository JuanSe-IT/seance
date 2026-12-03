/**
 * Property-based tests for the public hardening (aws-deploy design.md).
 *
 * Property 8 (FR-8.1): the record cap keeps the store bounded and the newest record findable.
 * Repeated fields (FR-8.5): any form or query field sent as several values yields a 4xx page,
 * never a 500. This one goes through the real HTTP routes and uses few runs.
 */
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import { afterAll, beforeAll, beforeEach, describe, expect } from 'vitest';
import { fc, test } from '@fast-check/vitest';
import { app } from '../src/app.js';
import { InMemoryStore, store } from '../src/store/store.js';
import { SEED_RECORDS } from '../src/store/seed-data.js';

const SEED_DOCS = new Set(SEED_RECORDS.map((r) => r.documentNumber));

const uniqueDocsArb = fc.uniqueArray(
  fc.stringMatching(/^[A-Z0-9-]{3,12}$/).filter((d) => !SEED_DOCS.has(d)),
  { maxLength: 100 }
);

describe('pbt record cap', () => {
  test.prop([fc.integer({ min: 1, max: 20 }), uniqueDocsArb], { numRuns: 200 })(
    'Property 8: created records never exceed the cap, seeds stay, the newest is findable',
    (cap, docs) => {
      const capped = new InMemoryStore(() => new Date('2024-01-01T00:00:00.000Z'), { maxRecords: cap });
      // Model: a plain list of created document numbers, trimmed to its last `cap` entries.
      let model: string[] = [];
      for (const doc of docs) {
        capped.create({ documentNumber: doc, fullName: 'Prop Test', birthDate: '01/01/2000', birthplace: '01', status: 'ACTIVE' });
        model = [...model, doc].slice(-cap);

        const created = capped.getAll().filter((r) => !SEED_DOCS.has(r.documentNumber));
        expect(created.length).toBeLessThanOrEqual(cap);
        expect(capped.findByDocumentNumber(doc)).not.toBeNull();
      }
      const kept = capped.getAll().map((r) => r.documentNumber).filter((d) => !SEED_DOCS.has(d)).sort();
      expect(kept).toEqual([...model].sort());
      for (const seed of SEED_DOCS) expect(capped.findByDocumentNumber(seed)).not.toBeNull();
    }
  );
});

describe('pbt repeated fields through HTTP', () => {
  let server: Server;
  let baseUrl: string;
  beforeAll(async () => {
    await new Promise<void>((resolve) => {
      server = app.listen(0, '127.0.0.1', resolve);
    });
    baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });
  afterAll(() => new Promise<void>((resolve) => server.close(() => resolve())));
  beforeEach(() => store.reset());

  // A body where one field is repeated, plus the same body with that field left out.
  const formArb = (names: string[]) =>
    fc.tuple(
      fc.constantFrom(...names),
      fc.array(fc.string({ maxLength: 10 }), { minLength: 2, maxLength: 4 }),
      fc.dictionary(fc.constantFrom(...names), fc.string({ maxLength: 10 }))
    ).map(([repeated, values, others]) => {
      const without = new URLSearchParams();
      for (const [k, v] of Object.entries(others)) if (k !== repeated) without.append(k, v);
      const withRepeats = new URLSearchParams(without);
      for (const v of values) withRepeats.append(repeated, v);
      return { repeated: withRepeats.toString(), missing: without.toString() };
    });

  const doc = SEED_RECORDS[0].documentNumber;
  const targets = [
    { path: '/records/create', names: ['documentNumber', 'fullName', 'birthDate', 'birthplace', 'status'] },
    { path: '/records/search', names: ['documentNumber', 'nameSubstring'] },
    { path: `/records/${doc}/change-status`, names: ['newStatus'] },
    { path: `/records/${doc}/change-status/confirm`, names: ['newStatus'] }
  ];

  const send = (path: string, body: string) =>
    fetch(`${baseUrl}${path}`, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body,
      redirect: 'manual'
    });

  test.prop(
    [fc.constantFrom(...targets).chain((t) => formArb(t.names).map((bodies) => ({ path: t.path, ...bodies })))],
    { numRuns: 25 }
  )('a field sent several times behaves like a missing field, never a 500', async ({ path, repeated, missing }) => {
    store.reset();
    const withRepeats = await send(path, repeated);
    store.reset();
    const withoutField = await send(path, missing);
    expect(withRepeats.status).toBeLessThan(500);
    expect(withRepeats.status).toBe(withoutField.status);
  });
});
