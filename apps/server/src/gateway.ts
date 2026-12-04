/**
 * Public HTTP surface of the single-container deployment.
 *
 * Order of handling on the public listener:
 *   GET /healthz -> origin secret (fail-closed) -> rate limit -> POST /mcp (forwarded to the
 *   MCP runtime on loopback) -> dashboard static files -> the legacy app's own routes.
 *
 * The hardening is applied here once. The legacy app mounted below is built without it,
 * and the runtime listens on loopback only, so neither is reachable around this gateway.
 */
import http from 'node:http';
import { existsSync } from 'node:fs';
import express from 'express';
import type { NextFunction, Request, Response } from 'express';
import {
  DEFAULT_RATE_LIMITS,
  ORIGIN_HEADER,
  RateLimiter,
  healthRoute,
  requireOriginSecret,
  resolveOriginSecret,
  securityHeaders
} from '@seance/legacy';
export const MCP_PATH = '/mcp';
/** POSTs per minute per client on /mcp: one tool call is several requests (initialize, list, call). */
export const MCP_POST_LIMIT = 120;
export interface GatewayOptions {
  /** Express app of the legacy target, built with `security: false`. */
  legacy: express.Express;
  /** Loopback URL of the MCP runtime's HTTP transport, for example http://127.0.0.1:3100. */
  mcpUpstream: URL;
  /** Built dashboard (static files); served only when the directory exists. */
  dashboardDir?: string;
  env?: NodeJS.ProcessEnv;
}
/** Headers that must not be forwarded hop to hop, plus the origin secret itself. */
const DROPPED_REQUEST_HEADERS = new Set(['connection', 'keep-alive', 'proxy-connection', 'transfer-encoding', 'upgrade', ORIGIN_HEADER]);
/** Streams one request to the runtime and its answer back; 502 if the runtime is unreachable. */
export function forwardTo(upstream: URL) {
  return (req: Request, res: Response): void => {
    const headers: http.OutgoingHttpHeaders = {};
    for (const [name, value] of Object.entries(req.headers)) {
      if (!DROPPED_REQUEST_HEADERS.has(name.toLowerCase())) headers[name] = value;
    }
    headers.host = upstream.host;
    const proxied = http.request(
      { hostname: upstream.hostname, port: upstream.port, path: MCP_PATH, method: req.method, headers },
      (answer) => {
        res.status(answer.statusCode ?? 502);
        for (const [name, value] of Object.entries(answer.headers)) {
          if (value !== undefined && name.toLowerCase() !== 'connection') res.setHeader(name, value);
        }
        answer.pipe(res);
      }
    );
    proxied.on('error', () => {
      if (!res.headersSent) {
        res.status(502).json({ jsonrpc: '2.0', error: { code: -32603, message: 'MCP runtime unavailable.' }, id: null });
      } else {
        res.end();
      }
    });
    res.on('close', () => proxied.destroy());
    req.pipe(proxied);
  };
}
export function createGateway(options: GatewayOptions): express.Express {
  const env = options.env ?? process.env;
  const app = express();
  app.disable('x-powered-by');
  if (env.SEANCE_TRUST_PROXY === '1') app.set('trust proxy', 1);
  app.use(securityHeaders);
  app.get('/healthz', healthRoute);
  const secret = resolveOriginSecret(env);
  if (secret !== '') app.use(requireOriginSecret(secret));

  const limited = env.SEANCE_RATE_LIMIT === '1';
  const mcpLimit: (req: Request, res: Response, next: NextFunction) => void = limited
    ? new RateLimiter({ ...DEFAULT_RATE_LIMITS, postLimit: MCP_POST_LIMIT }).middleware()
    : (_req, _res, next) => next();
  app.all(MCP_PATH, mcpLimit, forwardTo(options.mcpUpstream));

  if (limited) app.use(new RateLimiter(DEFAULT_RATE_LIMITS).middleware());
  if (options.dashboardDir && existsSync(options.dashboardDir)) {
    app.use(express.static(options.dashboardDir, { index: 'index.html', maxAge: '5m' }));
  }
  app.use(options.legacy);
  return app;
}
