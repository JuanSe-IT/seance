/**
 * HTTP transport: routing, body limit, origin check, and a real MCP client round trip.
 * Feature: mcp-runtime, Property 21.
 */
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect } from 'vitest';
import { fc, test } from '@fast-check/vitest';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { buildCatalog } from '../catalog.js';
import { resolveConfig } from '../config.js';
import type { Executor } from '../executor.js';
import { silentLogger } from '../logger.js';
import { assembleHandler } from '../runtime.js';
import { createMcpServer } from '../server.js';
import { MAX_BODY_BYTES, serveHttp } from './http.js';
import { referenceManifest } from '../../test-support/manifests.js';

const OUTPUT = { records: [] };
let created = 0;
let server: http.Server;
let base: string;

beforeAll(async () => {
  const manifest = referenceManifest();
  const executor: Executor = { execute: async () => OUTPUT };
  const handler = assembleHandler(manifest, resolveConfig(), executor, silentLogger);
  const catalog = buildCatalog(manifest);
  server = await serveHttp(
    {
      createServer: () => {
        created += 1;
        return createMcpServer(catalog, handler);
      }
    },
    { port: 0, allowedOrigins: ['https://dashboard.test'], logger: silentLogger }
  );
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterAll(() => new Promise<void>((resolve) => server.close(() => resolve())));

async function post(body: string, headers: Record<string, string> = {}) {
  const response = await fetch(`${base}/mcp`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', ...headers },
    body
  });
  return { status: response.status, text: await response.text() };
}

const LIST = JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} });

describe('pbt http transport', () => {
  test.prop([fc.integer({ min: 0, max: MAX_BODY_BYTES * 3 })], { numRuns: 25 })(
    'pbt Feature: mcp-runtime, Property 21: a body over 64 KiB gets 413 and never reaches an MCP server',
    async (padding) => {
      const body = JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list', params: { _meta: { pad: 'x'.repeat(padding) } } });
      const before = created;
      const { status, text } = await post(body);
      if (Buffer.byteLength(body) > MAX_BODY_BYTES) {
        expect(status).toBe(413);
        expect(JSON.parse(text).error).toBeTruthy();
        expect(created).toBe(before);
      } else {
        expect(status).toBe(200);
        expect(created).toBe(before + 1);
      }
    }
  );
});

describe('http transport examples', () => {
  test('a real MCP client lists the tools and calls one over stateless Streamable HTTP', async () => {
    const client = new Client({ name: 'test', version: '0.0.0' });
    await client.connect(new StreamableHTTPClientTransport(new URL(`${base}/mcp`)));
    const { tools } = await client.listTools();
    expect(tools.map((tool) => tool.name)).toEqual(['create_record', 'search_records', 'change_record_status']);
    const ok = await client.callTool({ name: 'search_records', arguments: { documentNumber: 'DOC001' } });
    expect(ok.structuredContent).toEqual(OUTPUT);
    const failed = await client.callTool({ name: 'search_records', arguments: {} });
    expect(failed.isError).toBe(true);
    expect(JSON.parse((failed.content as { text: string }[])[0].text).code).toBe('INPUT_INVALID');
    await expect(client.callTool({ name: 'drop_tables', arguments: {} })).rejects.toThrow();
    await client.close();
  });

  test('other methods on /mcp get 405 with a JSON-RPC error', async () => {
    for (const method of ['GET', 'DELETE', 'PUT']) {
      const response = await fetch(`${base}/mcp`, { method });
      expect(response.status).toBe(405);
      expect((await response.json()).error).toBeTruthy();
    }
  });

  test('/health answers 200 without data, and other paths 404', async () => {
    const health = await fetch(`${base}/health`);
    expect(health.status).toBe(200);
    expect(await health.json()).toEqual({ status: 'ok' });
    expect((await fetch(`${base}/`)).status).toBe(404);
    expect((await fetch(`${base}/mcp/extra`)).status).toBe(404);
  });

  test('a browser Origin that is not allowed gets 403; an allowed one passes', async () => {
    expect((await post(LIST, { origin: 'https://evil.test' })).status).toBe(403);
    expect((await post(LIST, { origin: 'https://dashboard.test' })).status).toBe(200);
  });

  test('a body that is not JSON gets a JSON-RPC parse error', async () => {
    const { status, text } = await post('{not json');
    expect(status).toBe(400);
    expect(JSON.parse(text).error.code).toBe(-32700);
  });
});
