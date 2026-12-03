/**
 * Derived schemas for MCP clients.
 */

import type { InputSchema } from './json-schema-subset.js';
import type { Tool } from './schema.js';

/** The MCP-facing input schema of one tool: a deep copy, safe to mutate. */
export function toMcpInputSchema(tool: Tool): InputSchema {
  return structuredClone(tool.inputSchema);
}
