/**
 * Example tests for the public hardening: record cap, copies from the store,
 * repeated form fields, security headers, trusted proxy hop and origin secret.
 */
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import express from 'express';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { app } from '../src/app.js';
import { DEFAULT_MAX_RECORDS, InMemoryStore, parseMaxRecords, store } from '../src/store/store.js';
import { StoreError } from '../src/store/errors.js';
import { SEED_RECORDS } from '../src/store/seed-data.js';
import { SecurityConfigError, applySecurity, isLoopback, requireOriginSecret } from '../src/http/security.js';
import { RateLimiter } from '../src/http/rate-limit.js';

const record = (documentNumber: string) => ({
  documentNumber,
  fullName: 'Cap Test',
  birthDate: '01/01/2000',
  birthplace: '01',
  status: 'ACTIVE' as const
});

async function listen(target: express.Express): Promise<{ server: Server; url: string }> {
  const server = await new Promise<Server>((resolve) => {
    const s = target.listen(0, '127.0.0.1', () => resolve(s));
  });
  return { server, url: `http://127.0.0.1:${(server.address() as AddressInfo).port}` };
}

describe('record cap', () => {
  it('evicts the oldest created record when the cap is reached, never a seed', () => {
    const capped = new InMemoryStore(() => new Date('2024-01-01T00:00:00.000Z'), { maxRecords: 2 });
    capped.create(record('CAP-1'));
    capped.create(record('CAP-2'));
    capped.create(record('CAP-3'));
    expect(capped.findByDocumentNumber('CAP-1')).toBeNull();
    expect(capped.findByDocumentNumber('CAP-2')).not.toBeNull();
    expect(capped.findByDocumentNumber('CAP-3')).not.toBeNull();
    expect(capped.getAll()).toHaveLength(SEED_RECORDS.length + 2);
    for (const seed of SEED_RECORDS) {
      expect(capped.findByDocumentNumber(seed.documentNumber)).not.toBeNull();
    }
  });

  it('allows the document number of an evicted record to be created again', () => {
    const capped = new InMemoryStore(undefined, { maxRecords: 1 });
    capped.create(record('CAP-A'));
    capped.create(record('CAP-B'));
    expect(() => capped.create(record('CAP-A'))).not.toThrow();
    expect(capped.findByDocumentNumber('CAP-B')).toBeNull();
  });

  it('parses the cap from configuration', () => {
    expect(parseMaxRecords(undefined)).toBe(DEFAULT_MAX_RECORDS);
    expect(parseMaxRecords('')).toBe(DEFAULT_MAX_RECORDS);
    expect(parseMaxRecords('25')).toBe(25);
    for (const bad of ['0', '-1', '1.5', 'abc', '10e3']) {
      expect(() => parseMaxRecords(bad)).toThrow(StoreError);
    }
  });

  it('rejects an invalid cap in the constructor', () => {
    expect(() => new InMemoryStore(undefined, { maxRecords: 0 })).toThrow(StoreError);
  });
});

describe('store returns copies', () => {
  beforeEach(() => store.reset());

  it('does not let callers mutate stored or seed records', () => {
    const seedDoc = SEED_RECORDS[0].documentNumber;
    const found = store.findByDocumentNumber(seedDoc);
    found!.status = 'ARCHIVED';
    store.getAll()[0].fullName = 'Changed';
    store.findByNameSubstring(SEED_RECORDS[0].fullName.slice(0, 3))[0].fullName = 'Changed';
    expect(store.findByDocumentNumber(seedDoc)!.status).toBe(SEED_RECORDS[0].status);
    expect(store.getAll().some((r) => r.fullName === 'Changed')).toBe(false);

    const created = store.create(record('COPY-1'));
    created.status = 'SUSPENDED';
    const updated = store.updateStatus('COPY-1', 'ARCHIVED');
    updated.status = 'ACTIVE';
    expect(store.findByDocumentNumber('COPY-1')!.status).toBe('ARCHIVED');
  });
});

describe('repeated form fields and headers on the real app', () => {
  let server: Server;
  let url: string;
  beforeAll(async () => {
    ({ server, url } = await listen(app));
  });
  afterAll(() => new Promise<void>((resolve) => server.close(() => resolve())));
  beforeEach(() => store.reset());

  const postRaw = (path: string, body: string) =>
    fetch(`${url}${path}`, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body,
      redirect: 'manual'
    });

  it('answers 400, not 500, when a create field is sent twice', async () => {
    const res = await postRaw('/records/create',
      'documentNumber=A1&documentNumber=A2&fullName=Ana&birthDate=01/01/2000&birthplace=01&status=ACTIVE');
    expect(res.status).toBe(400);
  });

  it('answers 400, not 500, when a search field is sent twice', async () => {
    const res = await postRaw('/records/search', 'nameSubstring=an&nameSubstring=ma');
    expect(res.status).toBe(400);
  });

  it('answers 400, not 500, for repeated status values in body and query', async () => {
    const doc = SEED_RECORDS[0].documentNumber;
    const post = await postRaw(`/records/${doc}/change-status`, 'newStatus=ACTIVE&newStatus=ARCHIVED');
    expect(post.status).toBe(400);
    const confirm = await postRaw(`/records/${doc}/change-status/confirm`, 'newStatus=ACTIVE&newStatus=ARCHIVED');
    expect(confirm.status).toBe(400);
    const get = await fetch(`${url}/records/${doc}/change-status/confirm?newStatus=ACTIVE&newStatus=ARCHIVED`);
    expect(get.status).toBe(400);
  });

  it('rejects form bodies larger than 16 KB with 413', async () => {
    const res = await postRaw('/records/search', `nameSubstring=${'a'.repeat(17 * 1024)}`);
    expect(res.status).toBe(413);
  });

  it('serves /healthz on the real app', async () => {
    const res = await fetch(`${url}/healthz`);
    expect(res.status).toBe(200);
    expect(await res.text()).toBe('ok');
  });

  it('sends security headers and hides the framework', async () => {
    const res = await fetch(`${url}/`);
    expect(res.headers.get('x-content-type-options')).toBe('nosniff');
    expect(res.headers.get('referrer-policy')).toBe('no-referrer');
    expect(res.headers.get('x-powered-by')).toBeNull();
  });
});

describe('environment-driven security', () => {
  function securedApp(env: NodeJS.ProcessEnv): express.Express {
    const a = express();
    applySecurity(a, env);
    a.get('/ip', (req, res) => res.type('text/plain').send(req.ip));
    return a;
  }

  it('without SEANCE_ORIGIN_SECRET, requests need no header', async () => {
    const { server, url } = await listen(securedApp({}));
    try {
      expect((await fetch(`${url}/ip`)).status).toBe(200);
    } finally {
      server.close();
    }
  });

  // Drives the origin check directly with a chosen SOCKET address: test requests over
  // HTTP always arrive on loopback, which is exempt by design.
  function checkOrigin(socketAddress: string, headers: Record<string, string> = {}): number {
    let status = 0;
    const req = {
      socket: { remoteAddress: socketAddress },
      get: (name: string) => headers[name.toLowerCase()]
    } as unknown as express.Request;
    const res = {
      status(code: number) { status = code; return this; },
      type() { return this; },
      send() { return this; }
    } as unknown as express.Response;
    requireOriginSecret('a'.repeat(64))(req, res, () => { status = 200; });
    return status;
  }

  it('with SEANCE_ORIGIN_SECRET, only the matching header passes from a non-loopback socket', () => {
    expect(checkOrigin('172.17.0.1')).toBe(403);
    expect(checkOrigin('172.17.0.1', { 'x-seance-origin': 'b'.repeat(64) })).toBe(403);
    expect(checkOrigin('172.17.0.1', { 'x-seance-origin': 'a' })).toBe(403);
    expect(checkOrigin('2001:db8::1', {})).toBe(403);
    expect(checkOrigin('172.17.0.1', { 'x-seance-origin': 'a'.repeat(64) })).toBe(200);
  });

  it('exempts only loopback SOCKET addresses, never a forged X-Forwarded-For', () => {
    expect(checkOrigin('127.0.0.1')).toBe(200);
    expect(checkOrigin('::1')).toBe(200);
    expect(checkOrigin('::ffff:127.0.0.1')).toBe(200);
    expect(checkOrigin('172.17.0.1', { 'x-forwarded-for': '127.0.0.1' })).toBe(403);
    expect(checkOrigin('10.127.0.1')).toBe(403);
    expect(isLoopback(undefined)).toBe(false);
  });



  it('with SEANCE_TRUST_PROXY=1, a forged left-most X-Forwarded-For entry is ignored', async () => {
    const { server, url } = await listen(securedApp({ SEANCE_TRUST_PROXY: '1' }));
    try {
      const res = await fetch(`${url}/ip`, { headers: { 'x-forwarded-for': '203.0.113.9, 198.51.100.7' } });
      expect(await res.text()).toBe('198.51.100.7');
    } finally {
      server.close();
    }
  });

  it('serves /healthz with 200 and the text ok, even when the origin secret is enforced', async () => {
    const { server, url } = await listen(securedApp({ SEANCE_ORIGIN_SECRET: 'a'.repeat(64) }));
    try {
      const res = await fetch(`${url}/healthz`);
      expect(res.status).toBe(200);
      expect(await res.text()).toBe('ok');
      expect(res.headers.get('cache-control')).toBe('no-store');
    } finally {
      server.close();
    }
  });

  it('with SEANCE_REQUIRE_ORIGIN_SECRET=1, refuses to start without a secret of 32+ characters', () => {
    expect(() => securedApp({ SEANCE_REQUIRE_ORIGIN_SECRET: '1' })).toThrow(SecurityConfigError);
    expect(() => securedApp({ SEANCE_REQUIRE_ORIGIN_SECRET: '1', SEANCE_ORIGIN_SECRET: '' })).toThrow(SecurityConfigError);
    expect(() => securedApp({ SEANCE_REQUIRE_ORIGIN_SECRET: '1', SEANCE_ORIGIN_SECRET: 'x'.repeat(31) })).toThrow(SecurityConfigError);
    expect(() => securedApp({ SEANCE_REQUIRE_ORIGIN_SECRET: '1', SEANCE_ORIGIN_SECRET: 'x'.repeat(32) })).not.toThrow();
  });

  it('with SEANCE_RATE_LIMIT=1, answers 429 with Retry-After per client IP and never limits /healthz', async () => {
    const limited = securedApp({ SEANCE_RATE_LIMIT: '1', SEANCE_TRUST_PROXY: '1' });
    limited.post('/ip', (req, res) => res.type('text/plain').send(req.ip));
    const { server, url } = await listen(limited);
    const postFrom = (ip: string) =>
      fetch(`${url}/ip`, { method: 'POST', headers: { 'x-forwarded-for': ip } });
    try {
      for (let i = 0; i < 30; i++) expect((await postFrom('198.51.100.1')).status).toBe(200);
      const blocked = await postFrom('198.51.100.1');
      expect(blocked.status).toBe(429);
      expect(Number(blocked.headers.get('retry-after'))).toBeGreaterThanOrEqual(1);
      expect((await postFrom('198.51.100.2')).status).toBe(200);
      for (let i = 0; i < 310; i++) expect((await fetch(`${url}/healthz`)).status).toBe(200);
    } finally {
      server.close();
    }
  });

  it('keys IPv6 clients by their /64 and IPv4 clients by address', () => {
    const a = RateLimiter.clientKey('2001:db8:1:2:aaaa::1');
    const b = RateLimiter.clientKey('2001:0db8:0001:0002:ffff:eeee:dddd:cccc');
    expect(a).toBe(b);
    expect(a).toBe('2001:0db8:0001:0002::/64');
    expect(RateLimiter.clientKey('2001:db8:1:3::1')).not.toBe(a);
    expect(RateLimiter.clientKey('198.51.100.1')).not.toBe(RateLimiter.clientKey('198.51.100.2'));
    expect(RateLimiter.clientKey('::ffff:198.51.100.1')).toBe('198.51.100.1');
  });

  it('with SEANCE_RATE_LIMIT=1, two addresses in the same IPv6 /64 share one limit', async () => {
    const limited = securedApp({ SEANCE_RATE_LIMIT: '1', SEANCE_TRUST_PROXY: '1' });
    limited.post('/ip', (req, res) => res.type('text/plain').send(req.ip));
    const { server, url } = await listen(limited);
    const postFrom = (ip: string) =>
      fetch(`${url}/ip`, { method: 'POST', headers: { 'x-forwarded-for': ip } });
    try {
      for (let i = 0; i < 30; i++) {
        expect((await postFrom(i % 2 ? '2001:db8:5:6::1' : '2001:db8:5:6::2')).status).toBe(200);
      }
      expect((await postFrom('2001:db8:5:6:abcd::9')).status).toBe(429);
      expect((await postFrom('2001:db8:5:7::1')).status).toBe(200);
    } finally {
      server.close();
    }
  });

  it('without SEANCE_RATE_LIMIT, requests are not limited', async () => {
    const open = securedApp({});
    open.post('/ip', (req, res) => res.type('text/plain').send(req.ip));
    const { server, url } = await listen(open);
    try {
      for (let i = 0; i < 40; i++) expect((await fetch(`${url}/ip`, { method: 'POST' })).status).toBe(200);
    } finally {
      server.close();
    }
  });

  it('without SEANCE_TRUST_PROXY, X-Forwarded-For is not trusted at all', async () => {
    const { server, url } = await listen(securedApp({}));
    try {
      const res = await fetch(`${url}/ip`, { headers: { 'x-forwarded-for': '198.51.100.7' } });
      expect(await res.text()).not.toBe('198.51.100.7');
    } finally {
      server.close();
    }
  });
});
