/**
 * `seance serve` and `seance exorcise`. Startup failures print a stable code to
 * standard error and exit non-zero; standard output is reserved for MCP in stdio mode.
 */
import { writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { parseCli, type ExorciseOptions, type ServeOptions } from './cli-args.js';
import { StartupError } from './errors.js';
import { freshUnique, loadFixtures } from './exorcism/fixtures.js';
import { buildReport, failedCount, serializeReport } from './exorcism/report.js';
import { connectChild, exorciseTools } from './exorcism/run.js';
import { createLogger } from './logger.js';
import { describeStartupFailure, loadManifest } from './manifest-loader.js';
import { startRuntime } from './runtime.js';
import { serveHttp } from './transports/http.js';
import { serveStdio } from './transports/stdio.js';

const BIN_PATH = fileURLToPath(new URL('../bin/seance.mjs', import.meta.url));

function exitWith(error: unknown): never {
  for (const line of describeStartupFailure(error)) process.stderr.write(`${line}\n`);
  if (error instanceof StartupError && error.code === 'USAGE') process.exit(2);
  process.exit(1);
}

async function serve(options: ServeOptions): Promise<void> {
  const logger = createLogger();
  const manifest = await loadManifest(options.manifest);
  const runtime = await startRuntime(manifest, {
    config: options.config,
    allowance: options.allowance,
    sandbox: options.sandbox,
    logger
  });

  let stopping = false;
  const stop = (status: number) => {
    if (stopping) return;
    stopping = true;
    void runtime.close().finally(() => process.exit(status));
  };
  process.once('SIGINT', () => stop(0));
  process.once('SIGTERM', () => stop(0));

  if (options.http) {
    const server = await serveHttp({ createServer: () => runtime.createServer() }, { ...options.http, logger });
    process.once('exit', () => server.close());
  } else {
    await serveStdio(runtime, () => stop(0));
  }
  logger.info(`serving ${runtime.catalog.length} tools`);
}

async function exorcise(options: ExorciseOptions): Promise<void> {
  const manifest = await loadManifest(options.manifest);
  const fixtures = await loadFixtures(options.fixtures);
  const client = await connectChild({
    binPath: BIN_PATH,
    manifestPath: options.manifest,
    serveArgs: options.serveArgs,
    env: process.env
  });
  let entries;
  try {
    entries = await exorciseTools(manifest, fixtures, client, { includeMutating: options.includeMutating, unique: freshUnique() });
  } finally {
    await client.close().catch(() => undefined);
  }
  const report = buildReport(entries);
  await writeFile(options.report, serializeReport(report), 'utf8');
  for (const entry of report.entries) {
    process.stderr.write(`${entry.result.padEnd(7)} ${entry.tool} ${entry.durationMs} ms${entry.errorCode ? ` ${entry.errorCode}` : ''}\n`);
  }
  process.exitCode = failedCount(report) > 0 ? 1 : 0;
}

export async function main(argv: readonly string[]): Promise<void> {
  try {
    const options = parseCli(argv, process.env);
    if (options.command === 'serve') await serve(options);
    else await exorcise(options);
  } catch (error) {
    exitWith(error);
  }
}
