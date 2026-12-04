/**
 * Starts the legacy demo application in a child process on a free port, with the
 * reset endpoint enabled, for the slow (browser) test suite.
 */
import { spawn, type ChildProcess } from 'node:child_process';
import net from 'node:net';
import { fileURLToPath } from 'node:url';

const ENTRY = fileURLToPath(new URL('../../../apps/legacy/src/index.ts', import.meta.url));

export interface LegacyApp {
  baseUrl: string;
  reset(): Promise<void>;
  stop(): Promise<void>;
}

export async function freePort(): Promise<number> {
  const server = net.createServer();
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const { port } = server.address() as net.AddressInfo;
  await new Promise<void>((resolve) => server.close(() => resolve()));
  return port;
}

export async function startLegacyApp(): Promise<LegacyApp> {
  const port = await freePort();
  const child: ChildProcess = spawn(process.execPath, ['--import', 'tsx', ENTRY], {
    env: { ...process.env, PORT: String(port), SEANCE_ENABLE_RESET: '1' },
    stdio: ['ignore', 'pipe', 'pipe']
  });
  await new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('legacy app did not start')), 30_000);
    child.stdout!.on('data', (chunk: Buffer) => {
      if (chunk.toString().includes('running')) {
        clearTimeout(timer);
        resolve();
      }
    });
    child.once('exit', () => reject(new Error('legacy app exited')));
  });
  const baseUrl = `http://127.0.0.1:${port}`;
  return {
    baseUrl,
    async reset() {
      const response = await fetch(`${baseUrl}/__reset`, { method: 'POST' });
      if (!response.ok) throw new Error(`reset failed: ${response.status}`);
    },
    stop: () =>
      new Promise<void>((resolve) => {
        if (child.exitCode !== null) return resolve();
        child.once('exit', () => resolve());
        child.kill();
      })
  };
}
