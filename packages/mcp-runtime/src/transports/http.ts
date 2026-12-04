/**
 * Streamable HTTP transport, stateless: every `POST /mcp` gets its own MCP server
 * and transport, and both are closed when the response ends. No session carries
 * state between requests; the browser is shared at process level.
 *
 * | Request                          | Answer                                   |
 * |----------------------------------|------------------------------------------|
 * | `POST /mcp`                      | handled by the SDK transport             |
 * | `/mcp`, any other method         | 405 with a JSON-RPC error                |
 * | body over 64 KiB                 | 413 with a JSON-RPC error, not processed |
 * | `Origin` header not allowed      | 403 with a JSON-RPC error                |
 * | `GET /health`                    | 200 `{"status":"ok"}`                    |
 * | any other path                   | 404                                      |
 */
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { ErrorCode } from '@modelcontextprotocol/sdk/types.js';
import type { Logger } from '../logger.js';

export const MAX_BODY_BYTES = 64 * 1024;
export const MCP_PATH = '/mcp';
export const HEALTH_PATH = '/health';

/** What the HTTP layer needs from a runtime. */
export interface McpServerFactory {
  createServer(): {
    connect(transport: StreamableHTTPServerTransport): Promise<void>;
    close(): Promise<void>;
  };
}

export interface HttpOptions {
  port: number;
  /** Interface to bind. Defaults to the loopback interface. */
  host?: string;
  /** Browser origins allowed to call `/mcp`. Requests without an `Origin` header are not browsers and pass. */
  allowedOrigins?: readonly string[];
  logger: Logger;
}

function jsonRpcError(res: http.ServerResponse, status: number, code: number, message: string): void {
  res.writeHead(status, { 'content-type': 'application/json' });
  res.end(JSON.stringify({ jsonrpc: '2.0', error: { code, message }, id: null }));
}

class BodyTooLarge extends Error {}

/** Reads the body, counting bytes as they arrive and stopping once the limit is passed. */
function readBody(req: http.IncomingMessage, limit: number): Promise<Buffer> {
  const declared = Number(req.headers['content-length']);
  if (Number.isFinite(declared) && declared > limit) return Promise.reject(new BodyTooLarge());
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
    req.on('data', (chunk: Buffer) => {
      size += chunk.length;
      if (size > limit) {
        req.removeAllListeners('data');
        req.pause();
        reject(new BodyTooLarge());
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

async function handleMcp(req: http.IncomingMessage, res: http.ServerResponse, factory: McpServerFactory): Promise<void> {
  let body: unknown;
  try {
    const raw = await readBody(req, MAX_BODY_BYTES);
    body = JSON.parse(raw.toString('utf8'));
  } catch (error) {
    if (error instanceof BodyTooLarge) {
      res.setHeader('connection', 'close');
      jsonRpcError(res, 413, ErrorCode.InvalidRequest, 'Request body too large.');
    } else {
      jsonRpcError(res, 400, ErrorCode.ParseError, 'Parse error.');
    }
    return;
  }
  const server = factory.createServer();
  const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
  res.on('close', () => {
    void transport.close();
    void server.close();
  });
  await server.connect(transport);
  await transport.handleRequest(req, res, body);
}

export function createHttpHandler(factory: McpServerFactory, options: Pick<HttpOptions, 'allowedOrigins' | 'logger'>) {
  const allowedOrigins = new Set(options.allowedOrigins ?? []);
  return (req: http.IncomingMessage, res: http.ServerResponse): void => {
    const path = (req.url ?? '').split('?')[0];
    if (path === HEALTH_PATH && req.method === 'GET') {
      res.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' });
      res.end('{"status":"ok"}');
      return;
    }
    if (path !== MCP_PATH) {
      res.writeHead(404, { 'content-type': 'text/plain' });
      res.end('Not Found');
      return;
    }
    if (req.method !== 'POST') {
      res.setHeader('allow', 'POST');
      jsonRpcError(res, 405, ErrorCode.ConnectionClosed, 'Method not allowed.');
      return;
    }
    const origin = req.headers.origin;
    if (origin !== undefined && !allowedOrigins.has(origin)) {
      jsonRpcError(res, 403, ErrorCode.InvalidRequest, 'Origin not allowed.');
      return;
    }
    handleMcp(req, res, factory).catch(() => {
      options.logger.info('http_request_failed');
      if (!res.headersSent) jsonRpcError(res, 500, ErrorCode.InternalError, 'Internal error.');
      else res.end();
    });
  };
}

export async function serveHttp(factory: McpServerFactory, options: HttpOptions): Promise<http.Server> {
  const server = http.createServer(createHttpHandler(factory, options));
  server.requestTimeout = 150_000;
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(options.port, options.host ?? '127.0.0.1', () => resolve());
  });
  const { address, port } = server.address() as AddressInfo;
  options.logger.info(`listening http://${address.includes(':') ? `[${address}]` : address}:${port}${MCP_PATH}`);
  return server;
}
