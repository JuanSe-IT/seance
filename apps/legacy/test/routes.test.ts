/**
 * Route tests: the real Express app on an ephemeral port, driven with fetch.
 */

import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { app } from '../src/app.js';
import { store } from '../src/store/store.js';

let server: Server;
let baseUrl: string;

beforeAll(async () => {
  await new Promise<void>((resolve) => {
    server = app.listen(0, '127.0.0.1', resolve);
  });
  baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterAll(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

beforeEach(() => {
  store.reset();
  delete process.env.SEANCE_ENABLE_RESET;
});

function post(path: string, fields: Record<string, string>): Promise<Response> {
  return fetch(`${baseUrl}${path}`, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams(fields).toString(),
    redirect: 'manual'
  });
}

const validRecord = {
  documentNumber: 'TEST-001',
  fullName: 'Rosa Maria Quintero',
  birthDate: '04/09/1990',
  birthplace: '02',
  status: 'ACTIVE'
};

describe('page bodies are rendered inside the layout', () => {
  it('GET / shows the home content', async () => {
    const res = await fetch(`${baseUrl}/`);
    const html = await res.text();
    expect(res.status).toBe(200);
    expect(html).toContain('Registro Civil 1999');
    expect(html).toContain('/records/create');
    expect(html).toContain('/records/search');
    expect(html).toContain('A fictional Latin American civil registry, built the way it would have been in 1999.');
    expect(html).toContain('Official Civil Registry System');
  });

  it('GET /records/create shows a form with labelled inputs', async () => {
    const res = await fetch(`${baseUrl}/records/create`);
    const html = await res.text();
    expect(res.status).toBe(200);
    for (const field of ['documentNumber', 'fullName', 'birthDate', 'birthplace', 'status']) {
      expect(html).toContain(`for="${field}"`);
      expect(html).toContain(`id="${field}"`);
    }
  });

  it('GET /records/search shows the search form', async () => {
    const res = await fetch(`${baseUrl}/records/search`);
    const html = await res.text();
    expect(res.status).toBe(200);
    expect(html).toContain('for="documentNumber"');
    expect(html).toContain('for="nameSubstring"');
  });

  it('GET /records/DOC001 shows the record details', async () => {
    const res = await fetch(`${baseUrl}/records/DOC001`);
    const html = await res.text();
    expect(res.status).toBe(200);
    expect(html).toContain('DOC001');
    expect(html).toContain('María González');
    expect(html).toContain('2000-01-01T00:00:00.000Z');
  });
});

describe('create flow', () => {
  it('redirects to the detail page and the record is visible there', async () => {
    const res = await post('/records/create', validRecord);
    expect(res.status).toBe(302);
    expect(res.headers.get('location')).toBe('/records/TEST-001');

    const detail = await (await fetch(`${baseUrl}/records/TEST-001`)).text();
    expect(detail).toContain('Rosa Maria Quintero');
  });

  it('answers invalid input with an error page that keeps the values', async () => {
    const res = await post('/records/create', { ...validRecord, birthDate: '31/02/2000' });
    const html = await res.text();
    expect(res.status).toBe(400);
    expect(html).toContain('Birth date');
    expect(html).toContain('TEST-001');
  });

  it('answers a duplicate document number with 409', async () => {
    const res = await post('/records/create', { ...validRecord, documentNumber: 'DOC001' });
    const html = await res.text();
    expect(res.status).toBe(409);
    expect(html).toContain('already exists');
  });
});

describe('search flow', () => {
  it('finds a record by document number', async () => {
    const res = await post('/records/search', { documentNumber: 'DOC002', nameSubstring: '' });
    const html = await res.text();
    expect(res.status).toBe(200);
    expect(html).toContain('Juan Pérez');
    expect(html).toContain('href="/records/DOC002"');
  });

  it('finds records by name substring, case-insensitively', async () => {
    const res = await post('/records/search', { documentNumber: '', nameSubstring: 'gonz' });
    const html = await res.text();
    expect(html).toContain('María González');
  });

  it('shows a message when nothing matches', async () => {
    const res = await post('/records/search', { documentNumber: 'NOPE', nameSubstring: '' });
    expect(await res.text()).toContain('No records found');
  });

  it('rejects an empty search', async () => {
    const res = await post('/records/search', { documentNumber: '', nameSubstring: '' });
    expect(res.status).toBe(400);
  });
});

describe('route order and missing records', () => {
  it('does not let /records/:documentNumber capture /records/create or /records/search', async () => {
    for (const path of ['/records/create', '/records/search']) {
      const res = await fetch(`${baseUrl}${path}`);
      expect(res.status).toBe(200);
    }
  });

  it('answers an unknown record with 404 and a message', async () => {
    const res = await fetch(`${baseUrl}/records/MISSING`);
    expect(res.status).toBe(404);
    expect(await res.text()).toContain('not found');
  });

  it('answers an unknown path with 404', async () => {
    const res = await fetch(`${baseUrl}/nope`);
    expect(res.status).toBe(404);
  });
});

describe('change status flow', () => {
  it('goes form, confirmation, then applies the new status', async () => {
    const form = await fetch(`${baseUrl}/records/DOC001/change-status`);
    expect(form.status).toBe(200);
    expect(await form.text()).toContain('newStatus');

    const submit = await post('/records/DOC001/change-status', { newStatus: 'ARCHIVED' });
    expect(submit.status).toBe(302);
    const confirmUrl = submit.headers.get('location')!;
    expect(confirmUrl).toBe('/records/DOC001/change-status/confirm?newStatus=ARCHIVED');

    const confirmPage = await (await fetch(`${baseUrl}${confirmUrl}`)).text();
    expect(confirmPage).toContain('ACTIVE');
    expect(confirmPage).toContain('ARCHIVED');
    expect(store.findByDocumentNumber('DOC001')?.status).toBe('ACTIVE');

    const confirm = await post('/records/DOC001/change-status/confirm', { newStatus: 'ARCHIVED' });
    expect(confirm.status).toBe(302);
    expect(confirm.headers.get('location')).toBe('/records/DOC001');
    expect(store.findByDocumentNumber('DOC001')?.status).toBe('ARCHIVED');
  });

  it('rejects an invalid status', async () => {
    const res = await post('/records/DOC001/change-status', { newStatus: 'DELETED' });
    expect(res.status).toBe(400);
    expect(store.findByDocumentNumber('DOC001')?.status).toBe('ACTIVE');
  });

  it('answers an unknown record with 404', async () => {
    const res = await fetch(`${baseUrl}/records/MISSING/change-status`);
    expect(res.status).toBe(404);
  });
});

describe('reset endpoint', () => {
  it('answers 404 when the environment flag is not set', async () => {
    const res = await post('/__reset', {});
    expect(res.status).toBe(404);
  });

  it('restores the seed data when the flag is set', async () => {
    process.env.SEANCE_ENABLE_RESET = '1';
    await post('/records/create', validRecord);
    expect(store.getAll()).toHaveLength(11);

    const res = await post('/__reset', {});
    expect(res.status).toBe(200);
    expect(await res.text()).toBe('Reset complete');
    expect(store.getAll()).toHaveLength(10);
  });
});

describe('no API surface', () => {
  it('serves HTML, never JSON', async () => {
    for (const path of ['/', '/records/create', '/records/search', '/records/DOC001', '/records/MISSING']) {
      const res = await fetch(`${baseUrl}${path}`);
      expect(res.headers.get('content-type') ?? '').toContain('text/html');
    }
  });
});
