/**
 * stdio transport: standard output carries only MCP messages, so every log line
 * goes to standard error. The session ends when the client closes standard input.
 */
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import type { Runtime } from '../runtime.js';

export async function serveStdio(runtime: Runtime, onClosed: () => void): Promise<void> {
  const server = runtime.createServer();
  server.onclose = onClosed;
  process.stdin.once('end', onClosed);
  await server.connect(new StdioServerTransport());
}
