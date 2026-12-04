/**
 * Origin proxy: a forward proxy on the loopback interface that the browser is
 * forced to use for every request, including localhost.
 *
 * Why it exists: a Playwright route handler is called only for the first URL of a
 * redirect chain, so a same-origin URL that redirects elsewhere would pass a route
 * check. The proxy sees every hop. It forwards a request only when its origin is
 * the Target origin, connects only to the addresses pinned at startup (a later DNS
 * answer cannot redirect it), caps response size, and closes the connection for
 * anything else, so the browser reports a network failure.
 */
import http from 'node:http';
import net from 'node:net';
import type { Duplex } from 'node:stream';
import { isAllowedRequest } from './request-guard.js';
import type { ResolvedTarget } from './target-policy.js';

export interface OriginProxyOptions {
  target: ResolvedTarget;
  /** Cap on one upstream response body, in bytes. */
  maxResponseBytes: number;
  /** Idle timeout of upstream sockets, in milliseconds. */
  upstreamTimeoutMs: number;
}

export interface OriginProxy {
  /** `http://127.0.0.1:<port>`, for the browser's proxy setting. */
  readonly url: string;
  close(): Promise<void>;
}

const HOP_BY_HOP = new Set([
  'connection',
  'keep-alive',
  'proxy-connection',
  'proxy-authorization',
  'proxy-authenticate',
  'te',
  'trailer',
  'upgrade'
]);

function forwardHeaders(headers: http.IncomingHttpHeaders): http.OutgoingHttpHeaders {
  const out: http.OutgoingHttpHeaders = {};
  for (const [name, value] of Object.entries(headers)) {
    if (!HOP_BY_HOP.has(name) && value !== undefined) out[name] = value;
  }
  return out;
}

function defaultPort(protocol: string): number {
  return protocol === 'https:' ? 443 : 80;
}

export async function startOriginProxy(options: OriginProxyOptions): Promise<OriginProxy> {
  const { target } = options;
  const targetUrl = new URL(target.origin);
  const targetPort = Number(targetUrl.port || defaultPort(targetUrl.protocol));
  const pinned = target.addresses[0];
  const tunnels = new Set<Duplex>();

  const server = http.createServer((req, res) => {
    const url = req.url ?? '';
    if (targetUrl.protocol !== 'http:' || !isAllowedRequest(url, target.origin)) {
      req.socket.destroy();
      return;
    }
    const parsed = new URL(url);
    const upstream = http.request({
      host: pinned.address,
      family: pinned.family,
      port: targetPort,
      method: req.method,
      path: parsed.pathname + parsed.search,
      headers: { ...forwardHeaders(req.headers), host: targetUrl.host },
      timeout: options.upstreamTimeoutMs
    });
    upstream.on('timeout', () => upstream.destroy());
    upstream.on('error', () => req.socket.destroy());
    upstream.on('response', (answer) => {
      let received = 0;
      answer.on('data', (chunk: Buffer) => {
        received += chunk.length;
        if (received > options.maxResponseBytes) {
          answer.destroy();
          req.socket.destroy();
        }
      });
      res.writeHead(answer.statusCode ?? 502, forwardHeaders(answer.headers));
      answer.pipe(res);
    });
    req.pipe(upstream);
  });

  // HTTPS targets: allow a tunnel only to the Target host and port, at the pinned address.
  server.on('connect', (req: http.IncomingMessage, client: Duplex) => {
    const allowed = targetUrl.protocol === 'https:' && isAllowedRequest(`https://${req.url ?? ''}/`, target.origin);
    if (!allowed) {
      client.destroy();
      return;
    }
    tunnels.add(client);
    client.on('close', () => tunnels.delete(client));
    const upstream = net.connect({ host: pinned.address, family: pinned.family, port: targetPort });
    upstream.setTimeout(options.upstreamTimeoutMs, () => upstream.destroy());
    upstream.on('error', () => client.destroy());
    client.on('error', () => upstream.destroy());
    upstream.on('connect', () => {
      client.write('HTTP/1.1 200 Connection Established\r\n\r\n');
      upstream.pipe(client);
      client.pipe(upstream);
    });
  });
  server.on('clientError', (_error, socket) => socket.destroy());

  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => resolve());
  });
  const { port } = server.address() as net.AddressInfo;

  return {
    url: `http://127.0.0.1:${port}`,
    close: () =>
      new Promise<void>((resolve) => {
        for (const tunnel of tunnels) tunnel.destroy();
        server.closeAllConnections();
        server.close(() => resolve());
      })
  };
}
