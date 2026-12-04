/**
 * Assembles a runtime for one validated manifest: target policy, origin proxy,
 * browser host, validators, gate and handler. Transports create MCP servers from it.
 */
import type { Server } from '@modelcontextprotocol/sdk/server/index.js';
import type { SpiritManifest } from '@seance/core';
import { BrowserHost, launchFailureCause, type Launch } from './browser-host.js';
import { CallGate } from './call-gate.js';
import { CallHandler } from './call-handler.js';
import { buildCatalog, type ToolDescriptor } from './catalog.js';
import type { RuntimeConfig } from './config.js';
import { StartupError } from './errors.js';
import { PlaywrightExecutor, type Executor } from './executor.js';
import { InputValidator } from './input-validator.js';
import type { Logger } from './logger.js';
import { startOriginProxy } from './origin-proxy.js';
import { OutputValidator } from './output-validator.js';
import { createAjvCompiler, type SchemaCompiler } from './schema-validator.js';
import { createMcpServer } from './server.js';
import { checkTarget, type Resolver, type TargetAllowance } from './target-policy.js';

export interface RuntimeOptions {
  config: RuntimeConfig;
  allowance: TargetAllowance;
  /** Chromium's sandbox; see the package README for when a container must disable it. */
  sandbox: boolean;
  logger: Logger;
  resolver?: Resolver;
  launch?: Launch;
  /** Launch Chromium once at startup and refuse to start if it cannot (default true). */
  probeBrowser?: boolean;
}

export interface Runtime {
  readonly catalog: readonly ToolDescriptor[];
  readonly handler: CallHandler;
  /** A new MCP server bound to this runtime (one per stdio session or per HTTP request). */
  createServer(): Server;
  close(): Promise<void>;
}

/** Wires a handler around any executor. Used by `startRuntime` and by tests with a fake executor. */
export function assembleHandler(
  manifest: SpiritManifest,
  config: RuntimeConfig,
  executor: Executor,
  logger: Logger,
  compiler: SchemaCompiler = createAjvCompiler()
): CallHandler {
  return new CallHandler({
    inputs: new InputValidator(manifest, compiler, config),
    outputs: new OutputValidator(manifest, compiler, config),
    gate: new CallGate({ maxConcurrent: config.maxConcurrentCalls, maxQueue: config.maxQueueLength }),
    executor,
    logger,
    callTimeoutMs: config.callTimeoutMs
  });
}

/**
 * Applies the target policy, starts the proxy and probes the browser. Throws
 * `StartupError` (TARGET_NOT_ALLOWED, BROWSER_UNAVAILABLE) before any transport opens.
 */
export async function startRuntime(manifest: SpiritManifest, options: RuntimeOptions): Promise<Runtime> {
  const { config } = options;
  const target = await checkTarget(manifest.target.baseUrl, options.allowance, options.resolver);
  const proxy = await startOriginProxy({
    target,
    maxResponseBytes: config.maxResponseBytes,
    upstreamTimeoutMs: config.stepTimeoutMs
  });
  const host = new BrowserHost({
    targetOrigin: target.origin,
    proxyUrl: proxy.url,
    sandbox: options.sandbox,
    stepTimeoutMs: config.stepTimeoutMs,
    launch: options.launch,
    onLaunchFailure: (cause) => options.logger.failure('browser_launch_failed', cause)
  });
  if (options.probeBrowser !== false) {
    try {
      await host.probe();
    } catch (error) {
      await Promise.all([host.close(), proxy.close()]);
      throw new StartupError('BROWSER_UNAVAILABLE', `The browser could not start. ${launchFailureCause(error)}`);
    }
  }
  const executor = new PlaywrightExecutor({
    host,
    baseUrl: manifest.target.baseUrl,
    stepTimeoutMs: config.stepTimeoutMs,
    maxRows: config.maxRows,
    maxExtractedStringLength: config.maxExtractedStringLength
  });
  const catalog = buildCatalog(manifest);
  const handler = assembleHandler(manifest, config, executor, options.logger);

  let closing: Promise<void> | null = null;
  return {
    catalog,
    handler,
    createServer: () => createMcpServer(catalog, handler),
    close: () => (closing ??= Promise.all([host.close(), proxy.close()]).then(() => undefined))
  };
}
