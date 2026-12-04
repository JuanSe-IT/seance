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
export async function listenLoopback(handler: RequestListener, port: number): Promise<Server[]> {
  const servers: Server[] = [];
  try {
    for (const host of LOOPBACK_HOSTS) servers.push(await listenOn(handler, port, host));
  } catch (error) {
    for (const s of servers) s.close();
    throw error;
  }
  return servers;
}
