/**
 * Binds an app to the loopback interface on BOTH address families.
 *
 * The manifest names http://localhost:3000; depending on the resolver, `localhost` is
 * 127.0.0.1 or ::1, so the in-container browser must find the app on either. The
 * wildcard addresses (`::`, `0.0.0.0`) are never used: the app stays unreachable from
 * outside the container.
 */
import type { Server } from 'node:http';
import type { RequestListener } from 'node:http';
import http from 'node:http';
export const LOOPBACK_HOSTS = ['127.0.0.1', '::1'] as const;
function listenOn(handler: RequestListener, port: number, host: string): Promise<Server> {
  return new Promise((resolve, reject) => {
    const server = http.createServer(handler);
    server.once('error', reject);
    server.listen({ port, host, ipv6Only: host === '::1' }, () => resolve(server));
  });
}
/** Errors meaning "this host has no such address family", not a real failure. */
const UNAVAILABLE_FAMILY = new Set(['EADDRNOTAVAIL', 'EAFNOSUPPORT']);
/**
 * 127.0.0.1 is required. ::1 is used when the host has IPv6 loopback; containers
 * started with IPv6 disabled have no ::1, and then `localhost` cannot resolve to it.
 */
export async function listenLoopback(handler: RequestListener, port: number): Promise<Server[]> {
  const servers = [await listenOn(handler, port, '127.0.0.1')];
  try {
    servers.push(await listenOn(handler, port, '::1'));
  } catch (error) {
    if (!UNAVAILABLE_FAMILY.has((error as NodeJS.ErrnoException).code ?? '')) {
      for (const s of servers) s.close();
      throw error;
    }
  }
  return servers;
}
