/**
 * Egress proxy: the only way out for the Scan's browser.
 *
 * Chromium sends every request here (loopback included). The proxy forwards a
 * request only when its host and port are the Target's, and always connects to
 * the address pinned at the start of the Scan, so it never resolves a name.
 * Each redirect hop is a new request from the browser and is checked again.
 */

import http from 'node:http';
import type { IncomingHttpHeaders } from 'node:http';
import net from 'node:net';
import type { Duplex } from 'node:stream';

export interface EgressProxyOptions {
  /** Target host as it appears in URLs (lower case, IPv6 without brackets). */
  targetHost: string;
  targetPort: number;
  pinnedAddress: string;
  maxResponseBytes: number;
  maxTransferBytes: number;
  /** Socket idle timeout. */
  idleTimeoutMs: number;
}

export interface EgressProxy {
  /** `http://127.0.0.1:<port>`, for Chromium's `--proxy-server`. */
  readonly url: string;
  /** Hosts (`host:port`) that were refused, in first-seen order. */
  blockedHosts(): string[];
  /** True when the Scan's total transfer limit was reached. */
  transferLimitReached(): boolean;
  close(): Promise<void>;
}

const HOP_BY_HOP = new Set([
  'connection', 'proxy-connection', 'keep-alive', 'proxy-authorization', 'proxy-authenticate',
  'te', 'trailer', 'transfer-encoding', 'upgrade'
]);

function withoutHopByHop(headers: IncomingHttpHeaders): Record<string, string | string[]> {
  const listed = new Set(
    String(headers.connection ?? '')
      .split(',')
      .map((name) => name.trim().toLowerCase())
      .filter(Boolean)
  );
  const result: Record<string, string | string[]> = {};
  for (const [name, value] of Object.entries(headers)) {
    if (value === undefined || HOP_BY_HOP.has(name) || listed.has(name)) continue;
    result[name] = value;
  }
  return result;
}

function stripBrackets(host: string): string {
  return host.startsWith('[') && host.endsWith(']') ? host.slice(1, -1) : host;
}

/** Splits `host:port` (IPv6 in brackets). Returns null when malformed. */
export function parseAuthority(authority: string): { host: string; port: number } | null {
  const match = /^(\[[^\]]+\]|[^:[\]]+):(\d{1,5})$/.exec(authority);
  if (!match) return null;
  const port = Number(match[2]);
  if (port < 1 || port > 65535) return null;
  return { host: stripBrackets(match[1]).toLowerCase(), port };
}

export async function startEgressProxy(options: EgressProxyOptions): Promise<EgressProxy> {
  const targetHost = stripBrackets(options.targetHost).toLowerCase();
  const blocked: string[] = [];
  const sockets = new Set<net.Socket>();
  let transferred = 0;
  let limitReached = false;

  const block = (authority: string) => {
    if (!blocked.includes(authority)) blocked.push(authority);
  };
  const isTarget = (host: string, port: number) => host === targetHost && port === options.targetPort;

  /** Counts bytes against the Scan's transfer limit; returns false once it is exceeded. */
  const account = (bytes: number): boolean => {
    transferred += bytes;
    if (transferred > options.maxTransferBytes) limitReached = true;
    return !limitReached;
  };

  const server = http.createServer((request, response) => {
    let url: URL;
    try {
      url = new URL(request.url ?? '');
    } catch {
      response.writeHead(400, { 'content-type': 'text/plain' }).end('Bad request');
      return;
    }
    const host = stripBrackets(url.hostname).toLowerCase();
    const port = url.port === '' ? 80 : Number(url.port);
    if (url.protocol !== 'http:' || !isTarget(host, port)) {
      block(`${host}:${port}`);
      response.writeHead(403, { 'content-type': 'text/plain' }).end('Blocked by the scanner egress policy');
      request.resume();
      return;
    }

    const upstream = http.request({
      host: options.pinnedAddress,
      port: options.targetPort,
      method: request.method,
      path: `${url.pathname}${url.search}`,
      headers: { ...withoutHopByHop(request.headers), host: url.host },
      timeout: options.idleTimeoutMs
    });

    upstream.on('response', (incoming) => {
      response.writeHead(incoming.statusCode ?? 502, withoutHopByHop(incoming.headers));
      let size = 0;
      incoming.on('data', (chunk: Buffer) => {
        size += chunk.length;
        if (size > options.maxResponseBytes || !account(chunk.length)) {
          incoming.destroy();
          response.destroy();
          return;
        }
        response.write(chunk);
      });
      incoming.on('end', () => response.end());
      incoming.on('error', () => response.destroy());
    });
    upstream.on('timeout', () => upstream.destroy(new Error('upstream timeout')));
    upstream.on('error', () => {
      if (!response.headersSent) response.writeHead(502, { 'content-type': 'text/plain' }).end('Bad gateway');
      else response.destroy();
    });

    request.on('data', (chunk: Buffer) => {
      if (!account(chunk.length)) {
        upstream.destroy();
        request.destroy();
        return;
      }
      upstream.write(chunk);
    });
    request.on('end', () => upstream.end());
    request.on('error', () => upstream.destroy());
  });

  server.on('connect', (request: http.IncomingMessage, client: Duplex, head: Buffer) => {
    const authority = parseAuthority(request.url ?? '');
    if (authority === null || !isTarget(authority.host, authority.port)) {
      block(request.url ?? '?');
      client.end('HTTP/1.1 403 Forbidden\r\nContent-Length: 0\r\n\r\n');
      return;
    }
    const upstream = net.connect({ host: options.pinnedAddress, port: options.targetPort });
    upstream.setTimeout(options.idleTimeoutMs, () => upstream.destroy());
    const pipe = (from: Duplex, to: Duplex) => {
      from.on('data', (chunk: Buffer) => {
        if (!account(chunk.length)) {
          from.destroy();
          to.destroy();
          return;
        }
        to.write(chunk);
      });
      from.on('end', () => to.end());
      from.on('error', () => to.destroy());
    };
    upstream.once('connect', () => {
      client.write('HTTP/1.1 200 Connection Established\r\n\r\n');
      if (head.length > 0 && account(head.length)) upstream.write(head);
      pipe(client, upstream);
      pipe(upstream, client);
    });
    upstream.on('error', () => client.destroy());
    client.on('error', () => upstream.destroy());
  });

  // Upgrade requests (for example WebSocket) are not needed by a scan.
  server.on('upgrade', (request: http.IncomingMessage, client: Duplex) => {
    block(request.headers.host ?? '?');
    client.end('HTTP/1.1 403 Forbidden\r\nContent-Length: 0\r\n\r\n');
  });

  server.on('connection', (socket) => {
    sockets.add(socket);
    socket.setTimeout(options.idleTimeoutMs, () => socket.destroy());
    socket.on('close', () => sockets.delete(socket));
  });
  server.on('clientError', (_error, socket) => socket.destroy());

  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => resolve());
  });
  const { port } = server.address() as net.AddressInfo;

  return {
    url: `http://127.0.0.1:${port}`,
    blockedHosts: () => [...blocked],
    transferLimitReached: () => limitReached,
    close: () =>
      new Promise<void>((resolve) => {
        for (const socket of sockets) socket.destroy();
        server.close(() => resolve());
      })
  };
}
