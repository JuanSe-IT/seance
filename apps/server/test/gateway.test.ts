/**
 * Gateway order and boundaries, with a fake MCP upstream (no browser needed).
 */
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import express from 'express';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createLegacyApp } from '@seance/legacy';
import { createGateway } from '../src/gateway.js';

const SECRET = 's'.repeat(64);
let upstream: http.Server;
let upstreamUrl: URL;
let seenOriginHeader: string | undefined;

beforeAll(async () => {
  upstream = http.createServer((req, res) => {
    seenOriginHeader = req.headers['x-seance-origin'] as string | undefined;
    let body = '';
    req.on('data', (c) => (body += c));
    req.on('end', () => {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ path: req.url, method: req.method, body }));
    });
  });
  await new Promise<void>((r) => upstream.listen(0, '127.0.0.1', r));
  upstreamUrl = new URL(`http://127.0.0.1:${(upstream.address() as AddressInfo).port}`);
});
afterAll(() => new Promise<void>((r) => upstream.close(() => r())));

/**
 * The gateway sees test requests on loopback, which the origin check exempts by design.
 * Mount it behind a front app that rewrites the socket address, as traffic from the
 * container's bridge network would arrive.
 */
function asBridgeTraffic(app: express.Express): express.Express {
  const front = express();
  front.use((req, _res, next) => {
    Object.defineProperty(req.socket, 'remoteAddress', { value: '172.17.0.1', configurable: true });
    next();
  });
  front.use(app);
  return front;
}

async function serve(env: NodeJS.ProcessEnv, dashboardDir?: string) {
  const gateway = createGateway({ legacy: createLegacyApp({ security: false }), mcpUpstream: upstreamUrl, dashboardDir, env });
  const server = await new Promise<http.Server>((r) => {
    const s = asBridgeTraffic(gateway).listen(0, '127.0.0.1', () => r(s));
  });
  return { url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, close: () => server.close() };
}

const mcpPost = (url: string, headers: Record<string, string> = {}) =>
  fetch(`${url}/mcp`, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: '{"jsonrpc":"2.0","id":1,"method":"tools/list"}' });

describe('gateway', () => {
  it('serves /healthz without the secret', async () => {
    const g = await serve({ SEANCE_ORIGIN_SECRET: SECRET });
    try {
      const res = await fetch(`${g.url}/healthz`);
      expect(res.status).toBe(200);
      expect(await res.text()).toBe('ok');
    } finally {
      g.close();
    }
  });

  it('keeps /mcp and the legacy routes behind the origin secret', async () => {
    const g = await serve({ SEANCE_ORIGIN_SECRET: SECRET });
    try {
      expect((await mcpPost(g.url)).status).toBe(403);
      expect((await fetch(`${g.url}/records/search`)).status).toBe(403);
      expect((await fetch(`${g.url}/records/search`, { headers: { 'x-seance-origin': SECRET } })).status).toBe(200);
    } finally {
      g.close();
    }
  });

  it('forwards POST /mcp with its body and without the origin secret header', async () => {
    const g = await serve({ SEANCE_ORIGIN_SECRET: SECRET });
    try {
      const res = await mcpPost(g.url, { 'x-seance-origin': SECRET });
      expect(res.status).toBe(200);
      const echoed = (await res.json()) as { path: string; method: string; body: string };
      expect(echoed).toEqual({ path: '/mcp', method: 'POST', body: '{"jsonrpc":"2.0","id":1,"method":"tools/list"}' });
      expect(seenOriginHeader).toBeUndefined();
    } finally {
      g.close();
    }
  });

  it('fails closed at startup when the secret is required but missing', () => {
    expect(() => createGateway({ legacy: createLegacyApp({ security: false }), mcpUpstream: upstreamUrl, env: { SEANCE_REQUIRE_ORIGIN_SECRET: '1' } })).toThrow();
  });

  it('serves the dashboard at / when built, and the legacy app at its own paths', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'dash-'));
    writeFileSync(join(dir, 'index.html'), '<title>Seance dashboard</title>');
    const g = await serve({}, dir);
    try {
      expect(await (await fetch(`${g.url}/`)).text()).toContain('Seance dashboard');
      expect(await (await fetch(`${g.url}/records/create`)).text()).toContain('Registro Civil 1999');
    } finally {
      g.close();
    }
  });

  it('rate-limits /mcp separately and more generously than the forms', async () => {
    const g = await serve({ SEANCE_RATE_LIMIT: '1' });
    try {
      for (let i = 0; i < 31; i++) expect((await mcpPost(g.url)).status).toBe(200);
      for (let i = 0; i < 30; i++) {
        await fetch(`${g.url}/records/search`, { method: 'POST', body: new URLSearchParams({ nameSubstring: 'ma' }) });
      }
      const blocked = await fetch(`${g.url}/records/search`, { method: 'POST', body: new URLSearchParams({ nameSubstring: 'ma' }) });
      expect(blocked.status).toBe(429);
      expect((await mcpPost(g.url)).status).toBe(200);
    } finally {
      g.close();
    }
  });

  it('answers 502 when the runtime is unreachable', async () => {
    const gateway = createGateway({ legacy: createLegacyApp({ security: false }), mcpUpstream: new URL('http://127.0.0.1:1'), env: {} });
    const server = await new Promise<http.Server>((r) => {
      const s = gateway.listen(0, '127.0.0.1', () => r(s));
    });
    try {
      const res = await mcpPost(`http://127.0.0.1:${(server.address() as AddressInfo).port}`);
      expect(res.status).toBe(502);
    } finally {
      server.close();
    }
  });
});
