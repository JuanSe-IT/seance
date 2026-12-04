export type McpUrlSource = 'setting' | 'origin' | 'example';

export interface ResolvedMcpUrl {
  /** Absolute http: or https: URL. */
  url: string;
  source: McpUrlSource;
}

export const EXAMPLE_MCP_URL = 'http://localhost:8080/mcp';
export const EXAMPLE_LABEL = 'Example URL';
export const EXAMPLE_SERVE_COMMAND = 'seance serve --manifest <file> --http 8080';

function isHttpUrl(value: string): boolean {
  try {
    const { protocol } = new URL(value);
    return protocol === 'http:' || protocol === 'https:';
  } catch {
    return false;
  }
}

/**
 * Picks the MCP endpoint to show: the configured setting, else the page origin
 * plus `/mcp`, else a clearly labelled example URL.
 */
export function resolveMcpUrl(setting: string | undefined, origin: string): ResolvedMcpUrl {
  const trimmed = (setting ?? '').trim();
  if (trimmed !== '' && isHttpUrl(trimmed)) return { url: trimmed, source: 'setting' };
  if (isHttpUrl(origin)) return { url: new URL('/mcp', origin).href, source: 'origin' };
  return { url: EXAMPLE_MCP_URL, source: 'example' };
}
