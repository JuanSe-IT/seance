/**
 * Test support: runs the real "Registro Civil 1999" application in a child
 * process on a free port, with the reset endpoint enabled.
 */

import { spawn } from 'node:child_process';
import type { ChildProcess } from 'node:child_process';
import net from 'node:net';
import { fileURLToPath } from 'node:url';

export interface LegacyApp {
  origin: string;
  reset(): Promise<void>;
  stop(): Promise<void>;
}

const entry = fileURLToPath(new URL('../../../../../apps/legacy/src/index.ts', import.meta.url));
/** The repository root: the child process runs there, so `--import tsx` resolves the workspace's tsx. */
const repositoryRoot = fileURLToPath(new URL('../../../../../', import.meta.url));

function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address() as net.AddressInfo;
      server.close(() => resolve(port));
    });
  });
}

async function waitUntilUp(origin: string, child: ChildProcess): Promise<void> {
  for (let attempt = 0; attempt < 100; attempt++) {
    if (child.exitCode !== null) throw new Error(`the legacy app exited with code ${child.exitCode}`);
    try {
      const response = await fetch(`${origin}/`);
      if (response.ok) return;
    } catch {
      // not listening yet
    }
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error('the legacy app did not start in time');
}

export async function startLegacyApp(): Promise<LegacyApp> {
  const port = await freePort();
  const origin = `http://localhost:${port}`;
  const env: NodeJS.ProcessEnv = { ...process.env, PORT: String(port), SEANCE_ENABLE_RESET: '1' };
  for (const name of ['SEANCE_ORIGIN_SECRET', 'SEANCE_REQUIRE_ORIGIN_SECRET', 'SEANCE_RATE_LIMIT', 'SEANCE_TRUST_PROXY']) delete env[name];
  const child = spawn(process.execPath, ['--import', 'tsx', entry], { cwd: repositoryRoot, env, stdio: ['ignore', 'ignore', 'pipe'] });
  let stderr = '';
  child.stderr?.on('data', (chunk: Buffer) => {
    stderr = (stderr + chunk.toString()).slice(-2000);
  });
  try {
    await waitUntilUp(origin, child);
  } catch (error) {
    child.kill();
    throw new Error(`${(error as Error).message}: ${stderr.trim()}`);
  }
  return {
    origin,
    async reset() {
      const response = await fetch(`${origin}/__reset`, { method: 'POST' });
      if (!response.ok) throw new Error(`reset failed with status ${response.status}`);
    },
    stop: () =>
      new Promise<void>((resolve) => {
        if (child.exitCode !== null) return resolve();
        child.once('exit', () => resolve());
        child.kill();
      })
  };
}
