/**
 * The exorcism: starts the runtime as a child process over stdio, connects a real
 * MCP client, calls every tool once with its fixture and checks the result against
 * the tool's output schema. Every tool runs even after a failure.
 */
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { getDefaultEnvironment, StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import type { SpiritManifest } from '@seance/core';
import { RUNTIME_ERROR_CODES, type RuntimeErrorCode } from '../errors.js';
import { createAjvCompiler } from '../schema-validator.js';
import { applyUnique, type Fixtures } from './fixtures.js';
import type { ExorcismEntry } from './report.js';

/** The slice of the SDK client the exorcism uses, so tests can pass a fake. */
export interface ToolClient {
  listTools(): Promise<unknown>;
  callTool(request: { name: string; arguments: Record<string, unknown> }): Promise<{ [key: string]: unknown }>;
  close(): Promise<void>;
}

export interface ExorcismOptions {
  includeMutating: boolean;
  unique: string;
  now?: () => number;
}

function errorCodeOf(content: unknown): string {
  const first = Array.isArray(content) ? (content[0] as { type?: string; text?: unknown }) : undefined;
  if (first?.type !== 'text' || typeof first.text !== 'string') return 'CALL_FAILED';
  try {
    const code = (JSON.parse(first.text) as { code?: unknown }).code;
    return RUNTIME_ERROR_CODES.includes(code as RuntimeErrorCode) ? (code as string) : 'CALL_FAILED';
  } catch {
    return 'CALL_FAILED';
  }
}

export async function exorciseTools(
  manifest: SpiritManifest,
  fixtures: Fixtures,
  client: ToolClient,
  options: ExorcismOptions
): Promise<ExorcismEntry[]> {
  const now = options.now ?? Date.now;
  const compiler = createAjvCompiler();
  const entries: ExorcismEntry[] = [];
  // The SDK client caches output schemas from tools/list and checks structuredContent against them.
  await client.listTools();

  for (const tool of manifest.tools) {
    if (tool.mutating && !options.includeMutating) {
      entries.push({ tool: tool.name, result: 'skipped', durationMs: 0 });
      continue;
    }
    const fixture = Object.prototype.hasOwnProperty.call(fixtures, tool.name) ? fixtures[tool.name] : undefined;
    if (!fixture) {
      entries.push({ tool: tool.name, result: 'fail', durationMs: 0, errorCode: 'FIXTURE_MISSING' });
      continue;
    }
    const startedAt = now();
    let entry: ExorcismEntry;
    try {
      const result = await client.callTool({ name: tool.name, arguments: applyUnique(fixture, options.unique) });
      const durationMs = now() - startedAt;
      if (result.isError === true) {
        entry = { tool: tool.name, result: 'fail', durationMs, errorCode: errorCodeOf(result.content) };
      } else if (compiler.compile(tool.outputSchema).validate(result.structuredContent).length > 0) {
        entry = { tool: tool.name, result: 'fail', durationMs, errorCode: 'OUTPUT_INVALID' };
      } else {
        entry = { tool: tool.name, result: 'pass', durationMs };
      }
    } catch {
      entry = { tool: tool.name, result: 'fail', durationMs: now() - startedAt, errorCode: 'CALL_FAILED' };
    }
    entries.push(entry);
  }
  return entries;
}

export interface ChildServer {
  /** Node entry point of the runtime command line. */
  binPath: string;
  manifestPath: string;
  serveArgs: readonly string[];
  env: NodeJS.ProcessEnv;
}

/** Variables the child needs beyond the SDK's safe defaults: runtime settings and the browser location. */
function childEnvironment(env: NodeJS.ProcessEnv): Record<string, string> {
  const out = getDefaultEnvironment();
  for (const [key, value] of Object.entries(env)) {
    if (value !== undefined && (key.startsWith('SEANCE_') || key === 'PLAYWRIGHT_BROWSERS_PATH')) out[key] = value;
  }
  return out;
}

/** Spawns `seance serve` over stdio and connects an MCP client to it. */
export async function connectChild(child: ChildServer): Promise<ToolClient> {
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: [child.binPath, 'serve', '--manifest', child.manifestPath, ...child.serveArgs],
    env: childEnvironment(child.env),
    stderr: 'inherit'
  });
  const client = new Client({ name: 'seance-exorcism', version: '0.1.0' });
  await client.connect(transport);
  return client;
}
