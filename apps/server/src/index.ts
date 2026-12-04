/**
 * Single-container entry: the legacy target, the MCP runtime and the public gateway
 * in one Node process.
 *
 *   127.0.0.1:3000  legacy app without hardening, also on [::1]:3000 (the runtime's browser target, as in
 *                   local development; the manifest's baseUrl is http://localhost:3000)
 *   127.0.0.1:3100  MCP runtime, Streamable HTTP (stateless, JSON responses)
 *   0.0.0.0:8080    public gateway (see gateway.ts); PUBLIC_PORT overrides the port
 *
 * Environment: SEANCE_MANIFEST (manifest path), SEANCE_CHROMIUM_SANDBOX=0 where the
 * container cannot run Chromium's sandbox, plus the hardening variables of @seance/legacy.
 */
import { fileURLToPath } from 'node:url';
import { parseManifest } from '@seance/core';
import { createLegacyApp } from '@seance/legacy';
import { createLogger, resolveConfig, serveHttp, startRuntime } from '@seance/mcp-runtime';
import { readFile } from 'node:fs/promises';
import { createGateway } from './gateway.js';
import { listenLoopback } from './loopback.js';

const LEGACY_PORT = 3000;
const MCP_PORT = 3100;
const PUBLIC_PORT = Number(process.env.PUBLIC_PORT ?? 8080);
const fromRepo = (path: string) => fileURLToPath(new URL(`../../../${path}`, import.meta.url));
const MANIFEST = process.env.SEANCE_MANIFEST ?? fromRepo('packages/core/examples/legacy-manifest.json');
const DASHBOARD_DIR = fromRepo('apps/dashboard/dist');

async function main(): Promise<void> {
  const logger = createLogger();

  // `localhost` may resolve to 127.0.0.1 or ::1 inside the container: listen on both.
  const internal = await listenLoopback(createLegacyApp({ security: false }), LEGACY_PORT);

  const manifest = parseManifest(await readFile(MANIFEST, 'utf8'));
  const runtime = await startRuntime(manifest, {
    config: resolveConfig(),
    allowance: { allowedHosts: ['localhost'], allowedOrigins: [] },
    sandbox: process.env.SEANCE_CHROMIUM_SANDBOX !== '0',
    logger
  });
  const mcp = await serveHttp({ createServer: () => runtime.createServer() }, { port: MCP_PORT, host: '127.0.0.1', logger });

  const gateway = createGateway({
    legacy: createLegacyApp({ security: false }),
    mcpUpstream: new URL(`http://127.0.0.1:${MCP_PORT}`),
    dashboardDir: DASHBOARD_DIR
  });
  const publicServer = gateway.listen(PUBLIC_PORT, '0.0.0.0');
  publicServer.requestTimeout = 60_000;
  publicServer.headersTimeout = 15_000;
  await new Promise<void>((resolve, reject) => publicServer.once('listening', resolve).once('error', reject));
  logger.info(`public gateway on :${PUBLIC_PORT}, ${runtime.catalog.length} tools`);

  let stopping = false;
  const stop = () => {
    if (stopping) return;
    stopping = true;
    publicServer.close();
    mcp.close();
    for (const server of internal) server.close();
    void runtime.close().finally(() => process.exit(0));
  };
  process.once('SIGTERM', stop);
  process.once('SIGINT', stop);
}

main().catch((error: unknown) => {
  process.stderr.write(`startup failed: ${error instanceof Error ? `${error.name}: ${error.message}` : 'unknown error'}\n`);
  process.exit(1);
});
