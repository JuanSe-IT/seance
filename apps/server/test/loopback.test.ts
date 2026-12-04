/**
 * The internal legacy listener answers on both loopback families and never on a wildcard.
 */
import type { AddressInfo } from 'node:net';
import { describe, expect, it } from 'vitest';
import { listenLoopback } from '../src/loopback.js';

describe('listenLoopback', () => {
  it('rethrows a real listen error (port in use) instead of skipping it', async () => {
    const first = await listenLoopback((_req, res) => res.end('a'), 0);
    const port = (first[0].address() as AddressInfo).port;
    try {
      await expect(listenLoopback((_req, res) => res.end('b'), port)).rejects.toMatchObject({ code: 'EADDRINUSE' });
    } finally {
      for (const s of first) s.close();
    }
  });

  it('answers on 127.0.0.1 and on ::1, bound to loopback addresses only', async () => {
    const probe = await listenLoopback((_req, res) => res.end('ok'), 0).catch(() => null);
    expect(probe).not.toBeNull();
    // Port 0 gives each family its own port; read them back from the servers.
    const servers = probe!;
    try {
      const addresses = servers.map((s) => s.address() as AddressInfo);
      expect(addresses.map((a) => a.address).sort()).toEqual(['127.0.0.1', '::1']);
      const [v4, v6] = [addresses.find((a) => a.family === 'IPv4')!, addresses.find((a) => a.family === 'IPv6')!];
      expect(await (await fetch(`http://127.0.0.1:${v4.port}/`)).text()).toBe('ok');
      expect(await (await fetch(`http://[::1]:${v6.port}/`)).text()).toBe('ok');
    } finally {
      for (const s of servers) s.close();
    }
  });
});
