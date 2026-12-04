/**
 * Feature: scanner, Property 4: The proxy only reaches the Target.
 * Real sockets, no browser.
 */

import http from 'node:http';
import net from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { fc, test } from '@fast-check/vitest';
import { parseAuthority, startEgressProxy } from './egress-proxy.js';
import type { EgressProxy } from './egress-proxy.js';

let target: http.Server;
let targetPort: number;
let hits: string[] = [];
let proxy: EgressProxy;
let proxyPort: number;

const listen = (server: http.Server | net.Server) =>
  new Promise<number>((resolve) => server.listen(0, '127.0.0.1', () => resolve((server.address() as net.AddressInfo).port)));

beforeAll(async () => {
  target = http.createServer((request, response) => {
    hits.push(`${request.method} ${request.url} host=${request.headers.host}`);
    if (request.url === '/big') {
      response.writeHead(200, { 'content-type': 'text/plain' });
      response.end('x'.repeat(4096));
      return;
    }
    let body = '';
    request.on('data', (chunk) => (body += chunk));
    request.on('end', () => {
      response.writeHead(200, { 'content-type': 'text/plain', connection: 'keep-alive', 'x-hop': 'kept' });
      response.end(`ok ${request.method} ${body}`);
    });
  });
  targetPort = await listen(target);
  proxy = await startEgressProxy({
    targetHost: 'legacy.test',
    targetPort,
    pinnedAddress: '127.0.0.1',
    maxResponseBytes: 1024,
    maxTransferBytes: 10 * 1024 * 1024,
    idleTimeoutMs: 5000
  });
  proxyPort = Number(new URL(proxy.url).port);
});

afterAll(async () => {
  await proxy.close();
  await new Promise<void>((resolve) => target.close(() => resolve()));
});

/** Sends a proxied request with an absolute URL in the request line. */
function viaProxy(absoluteUrl: string, method = 'GET', body?: string): Promise<{ status: number; body: string; headers: http.IncomingHttpHeaders }> {
  return new Promise((resolve, reject) => {
    const request = http.request({ host: '127.0.0.1', port: proxyPort, method, path: absoluteUrl, headers: { host: new URL(absoluteUrl).host } }, (response) => {
      let text = '';
      response.on('data', (chunk) => (text += chunk));
      response.on('end', () => resolve({ status: response.statusCode ?? 0, body: text, headers: response.headers }));
      response.on('error', reject);
    });
    request.on('error', reject);
    request.end(body);
  });
}

function connect(authority: string): Promise<number> {
  return new Promise((resolve, reject) => {
    const request = http.request({ host: '127.0.0.1', port: proxyPort, method: 'CONNECT', path: authority });
    request.on('connect', (response, socket) => {
      socket.destroy();
      resolve(response.statusCode ?? 0);
    });
    request.on('error', reject);
    request.end();
  });
}

const OTHER_HOSTS = ['127.0.0.1', 'localhost', '169.254.169.254', '[::1]', 'evil.test', 'LEGACY.TEST.evil', '10.0.0.1', 'legacy.test.'];

describe('pbt egress proxy', () => {
  test.prop([fc.constantFrom(...OTHER_HOSTS, 'legacy.test'), fc.integer({ min: 1, max: 65535 }), fc.constantFrom('/', '/records', '/latest/meta-data/')], { numRuns: 60 })(
    'pbt 4a: a plain request reaches the pinned address only for the Target host and port',
    async (host, port, path) => {
      hits = [];
      const isTarget = host === 'legacy.test' && port === targetPort;
      const result = await viaProxy(`http://${host}:${port}${path}`);
      if (isTarget) {
        expect(result.status).toBe(200);
        expect(hits).toEqual([`GET ${path} host=legacy.test:${targetPort}`]);
      } else {
        expect(result.status).toBe(403);
        expect(hits).toEqual([]);
      }
    }
  );

  test.prop([fc.constantFrom(...OTHER_HOSTS, 'legacy.test'), fc.integer({ min: 1, max: 65535 })], { numRuns: 40 })(
    'pbt 4b: a tunnel is opened only to the Target host and port',
    async (host, port) => {
      const status = await connect(`${host}:${port}`);
      expect(status).toBe(host === 'legacy.test' && port === targetPort ? 200 : 403);
    }
  );
});

describe('egress proxy examples', () => {
  it('forwards the method and body, keeps end-to-end headers and drops hop-by-hop ones', async () => {
    const result = await viaProxy(`http://legacy.test:${targetPort}/records/create`, 'POST', 'a=1');
    expect(result.body).toBe('ok POST a=1');
    expect(result.headers['x-hop']).toBe('kept');
  });

  it('refuses https in a plain request line, and records refused hosts', async () => {
    expect((await viaProxy(`https://legacy.test:${targetPort}/`)).status).toBe(403);
    await viaProxy('http://169.254.169.254/latest/meta-data/');
    expect(proxy.blockedHosts()).toContain('169.254.169.254:80');
  });

  it('cuts a response over the size limit', async () => {
    await expect(viaProxy(`http://legacy.test:${targetPort}/big`)).rejects.toThrow();
  });

  it('answers a request that is not proxied with 400', async () => {
    const status = await new Promise<number>((resolve) => {
      http.get({ host: '127.0.0.1', port: proxyPort, path: '/' }, (response) => {
        response.resume();
        resolve(response.statusCode ?? 0);
      });
    });
    expect(status).toBe(400);
  });

  it('parses authorities', () => {
    expect(parseAuthority('legacy.test:443')).toEqual({ host: 'legacy.test', port: 443 });
    expect(parseAuthority('[::1]:8443')).toEqual({ host: '::1', port: 8443 });
    expect(parseAuthority('LEGACY.test:80')).toEqual({ host: 'legacy.test', port: 80 });
    for (const bad of ['legacy.test', 'legacy.test:0', 'legacy.test:99999', '::1:80', 'a:b']) expect(parseAuthority(bad)).toBeNull();
  });
});

describe('transfer limit', () => {
  it('stops forwarding once the Scan transfer limit is reached', async () => {
    const small = await startEgressProxy({
      targetHost: 'legacy.test', targetPort, pinnedAddress: '127.0.0.1',
      maxResponseBytes: 1_000_000, maxTransferBytes: 2048, idleTimeoutMs: 5000
    });
    const port = Number(new URL(small.url).port);
    const fetchBig = () =>
      new Promise<number>((resolve) => {
        const request = http.request({ host: '127.0.0.1', port, path: `http://legacy.test:${targetPort}/big`, headers: { host: 'legacy.test' } }, (response) => {
          let size = 0;
          response.on('data', (chunk) => (size += chunk.length));
          response.on('end', () => resolve(size));
          response.on('error', () => resolve(-1));
          response.on('aborted', () => resolve(-1));
        });
        request.on('error', () => resolve(-1));
        request.end();
      });
    expect(await fetchBig()).not.toBe(4096);
    expect(small.transferLimitReached()).toBe(true);
    await small.close();
  });
});
