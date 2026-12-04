import { EXAMPLE_LABEL, EXAMPLE_SERVE_COMMAND, type ResolvedMcpUrl } from './mcp-url.js';

export interface ClientSnippet {
  id: 'http' | 'stdio';
  title: string;
  hint: string;
  /** Pretty-printed JSON. */
  text: string;
  /** Only on the http snippet, only when the URL source is 'example'. */
  example?: { label: typeof EXAMPLE_LABEL; command: typeof EXAMPLE_SERVE_COMMAND };
}

/** Builds the two copy-paste MCP client configurations. */
export function buildClientSnippets(resolved: ResolvedMcpUrl): ClientSnippet[] {
  const http = { mcpServers: { seance: { url: resolved.url } } };
  const stdio = {
    mcpServers: {
      seance: {
        command: 'node',
        args: [
          'packages/mcp-runtime/bin/seance.mjs',
          'serve',
          '--manifest',
          'packages/core/examples/legacy-manifest.json',
          '--allow-local-target',
          'localhost',
        ],
      },
    },
  };

  const httpSnippet: ClientSnippet = {
    id: 'http',
    title: 'Streamable HTTP',
    hint: 'Paste into the MCP client configuration to connect to a running Séance server over HTTP.',
    text: JSON.stringify(http, null, 2),
  };
  if (resolved.source === 'example') {
    httpSnippet.example = { label: EXAMPLE_LABEL, command: EXAMPLE_SERVE_COMMAND };
  }

  const stdioSnippet: ClientSnippet = {
    id: 'stdio',
    title: 'Local stdio',
    hint: 'Run from the repository root with the legacy app running on localhost.',
    text: JSON.stringify(stdio, null, 2),
  };

  return [httpSnippet, stdioSnippet];
}
