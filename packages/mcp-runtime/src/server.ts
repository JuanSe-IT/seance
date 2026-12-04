/**
 * MCP wiring with the SDK's low-level Server: the tools come from data, so the
 * handlers return the manifest's own JSON Schemas instead of registering Zod tools.
 *
 * Only `tools` is declared as a capability: no resources, prompts, browser,
 * filesystem or shell are reachable through MCP.
 */
import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import {
  CallToolRequestSchema,
  ErrorCode,
  ListToolsRequestSchema,
  McpError
} from '@modelcontextprotocol/sdk/types.js';
import type { CallHandler } from './call-handler.js';
import type { ToolDescriptor } from './catalog.js';

export const SERVER_NAME = 'seance-mcp-runtime';
export const SERVER_VERSION = '0.1.0';

export function createMcpServer(catalog: readonly ToolDescriptor[], handler: CallHandler): Server {
  const server = new Server({ name: SERVER_NAME, version: SERVER_VERSION }, { capabilities: { tools: {} } });
  server.setRequestHandler(ListToolsRequestSchema, async () => ({ tools: catalog.map((tool) => ({ ...tool })) }));
  server.setRequestHandler(CallToolRequestSchema, async (request) => {
    const { name, arguments: args } = request.params;
    if (!handler.knows(name)) throw new McpError(ErrorCode.InvalidParams, 'Unknown tool.');
    return handler.handle(name, args);
  });
  return server;
}
