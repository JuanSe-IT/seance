/**
 * Test support: a small HTTP server that serves fixed pages and records every
 * request it receives, for edge cases the legacy application does not have.
 */

import http from 'node:http';
import net from 'node:net';

export interface FixtureRoute {
  status?: number;
  headers?: Record<string, string>;
  body?: string;
  /** Handles the request itself (for POST results); takes precedence over the fixed fields. */
  handle?: (request: http.IncomingMessage, body: string) => { status?: number; headers?: Record<string, string>; body?: string };
}

export interface FixtureServer {
  origin: string;
  port: number;
  requests: string[];
  close(): Promise<void>;
}

export const page = (title: string, body: string) =>
  `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><title>${title}</title></head><body>${body}</body></html>`;

export async function startFixture(routes: Record<string, FixtureRoute>, host = '127.0.0.1'): Promise<FixtureServer> {
  const requests: string[] = [];
  const server = http.createServer((request, response) => {
    let body = '';
    request.on('data', (chunk) => (body += chunk));
    request.on('end', () => {
      requests.push(`${request.method} ${request.url}`);
      const route = routes[`${request.method} ${request.url}`] ?? routes[request.url ?? ''];
      if (!route) {
        response.writeHead(404, { 'content-type': 'text/html' }).end(page('Not found', '<h1>Not found</h1>'));
        return;
      }
      const answer = route.handle ? route.handle(request, body) : route;
      response.writeHead(answer.status ?? 200, { 'content-type': 'text/html; charset=utf-8', ...(answer.headers ?? {}) });
      response.end(answer.body ?? '');
    });
  });
  await new Promise<void>((resolve) => server.listen(0, host, () => resolve()));
  const { port } = server.address() as net.AddressInfo;
  return {
    origin: `http://${host}:${port}`,
    port,
    requests,
    close: () => new Promise<void>((resolve) => server.close(() => resolve()))
  };
}
