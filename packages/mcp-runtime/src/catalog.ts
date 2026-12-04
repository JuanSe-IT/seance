/** Maps manifest tools to MCP tool descriptors. The list is built once and never changes. */
import { toMcpInputSchema, type SpiritManifest } from '@seance/core';

export interface ToolDescriptor {
  name: string;
  description: string;
  inputSchema: { type: 'object'; [key: string]: unknown };
  outputSchema: { type: 'object'; [key: string]: unknown };
  annotations: { readOnlyHint: boolean; destructiveHint: false; openWorldHint: false };
}

function deepFreeze<T>(value: T): T {
  if (value !== null && typeof value === 'object') {
    for (const child of Object.values(value)) deepFreeze(child);
    Object.freeze(value);
  }
  return value;
}

export function buildCatalog(manifest: SpiritManifest): readonly ToolDescriptor[] {
  return deepFreeze(
    manifest.tools.map((tool) => ({
      name: tool.name,
      description: tool.description,
      inputSchema: toMcpInputSchema(tool) as ToolDescriptor['inputSchema'],
      outputSchema: structuredClone(tool.outputSchema) as ToolDescriptor['outputSchema'],
      annotations: { readOnlyHint: !tool.mutating, destructiveHint: false as const, openWorldHint: false as const }
    }))
  );
}
