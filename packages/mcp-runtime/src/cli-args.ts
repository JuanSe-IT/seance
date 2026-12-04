/**
 * Command-line parsing for `seance serve` and `seance exorcise`. Pure: it turns
 * argv and the environment into options, or throws a `USAGE` error.
 */
import { parseArgs, type ParseArgsConfig } from 'node:util';
import { resolveConfig, type RuntimeConfig } from './config.js';
import { StartupError } from './errors.js';
import type { TargetAllowance } from './target-policy.js';

export const USAGE = `Usage:
  seance serve --manifest <file> [--http <port>] [--host <interface>] [options]
  seance exorcise --manifest <file> [--fixtures <file>] [--report <file>] [--include-mutating] [options]

Options:
  --allow-local-target <host>   accept a target host that resolves to a non-public address (repeatable)
  --max-concurrent <n>          calls running at once (default 2, max 8)
  --max-queue <n>               calls waiting for a slot (default 8, max 100)
  --step-timeout <ms>           per-step timeout (default 10000, max 30000)
  --call-timeout <ms>           per-call budget, queue time included (default 45000, max 120000)

Environment:
  SEANCE_ALLOWED_TARGETS        comma-separated target origins accepted like --allow-local-target
  SEANCE_ALLOWED_ORIGINS        comma-separated browser origins allowed to call /mcp
  SEANCE_CHROMIUM_SANDBOX=0     disable Chromium's sandbox (only where the container requires it)`;

export interface CommonOptions {
  manifest: string;
  config: RuntimeConfig;
  allowance: TargetAllowance;
  sandbox: boolean;
}

export interface ServeOptions extends CommonOptions {
  command: 'serve';
  http?: { port: number; host?: string; allowedOrigins: string[] };
}

export interface ExorciseOptions extends CommonOptions {
  command: 'exorcise';
  fixtures: string;
  report: string;
  includeMutating: boolean;
  /** The serve flags the exorcism passes on to the child server. */
  serveArgs: string[];
}

export type CliOptions = ServeOptions | ExorciseOptions;

const SHARED = {
  manifest: { type: 'string' },
  'allow-local-target': { type: 'string', multiple: true },
  'max-concurrent': { type: 'string' },
  'max-queue': { type: 'string' },
  'step-timeout': { type: 'string' },
  'call-timeout': { type: 'string' }
} as const;

function usage(reason: string): never {
  throw new StartupError('USAGE', `${reason}\n${USAGE}`);
}

function integer(flag: string, value: string | undefined): number | undefined {
  if (value === undefined) return undefined;
  if (!/^\d{1,9}$/.test(value)) usage(`--${flag} must be a positive integer.`);
  return Number(value);
}

function list(value: string | undefined): string[] {
  return (value ?? '').split(',').map((item) => item.trim()).filter((item) => item !== '');
}

export function parseCli(argv: readonly string[], env: NodeJS.ProcessEnv): CliOptions {
  const [command, ...rest] = argv;
  if (command !== 'serve' && command !== 'exorcise') usage('Unknown or missing command.');
  const extra: ParseArgsConfig['options'] =
    command === 'serve'
      ? { http: { type: 'string' }, host: { type: 'string' } }
      : { fixtures: { type: 'string' }, report: { type: 'string' }, 'include-mutating': { type: 'boolean' } };

  let values: Record<string, unknown>;
  try {
    ({ values } = parseArgs({ args: [...rest], options: { ...SHARED, ...extra }, strict: true, allowPositionals: false }));
  } catch {
    usage('Unknown option or missing value.');
  }
  const manifest = values.manifest as string | undefined;
  if (!manifest) usage('--manifest is required.');

  const config = resolveConfig({
    maxConcurrentCalls: integer('max-concurrent', values['max-concurrent'] as string | undefined),
    maxQueueLength: integer('max-queue', values['max-queue'] as string | undefined),
    stepTimeoutMs: integer('step-timeout', values['step-timeout'] as string | undefined),
    callTimeoutMs: integer('call-timeout', values['call-timeout'] as string | undefined)
  });
  const allowedHosts = (values['allow-local-target'] as string[] | undefined) ?? [];
  const common: CommonOptions = {
    manifest,
    config,
    allowance: { allowedHosts, allowedOrigins: list(env.SEANCE_ALLOWED_TARGETS) },
    sandbox: env.SEANCE_CHROMIUM_SANDBOX !== '0'
  };

  if (command === 'serve') {
    const port = integer('http', values.http as string | undefined);
    if (port !== undefined && (port < 1 || port > 65_535)) usage('--http must be a port between 1 and 65535.');
    const host = values.host as string | undefined;
    if (host !== undefined && port === undefined) usage('--host requires --http.');
    return {
      command,
      ...common,
      http: port === undefined ? undefined : { port, host, allowedOrigins: list(env.SEANCE_ALLOWED_ORIGINS) }
    };
  }

  const serveArgs = allowedHosts.flatMap((host) => ['--allow-local-target', host]);
  for (const flag of ['max-concurrent', 'max-queue', 'step-timeout', 'call-timeout']) {
    const value = values[flag];
    if (typeof value === 'string') serveArgs.push(`--${flag}`, value);
  }
  return {
    command,
    ...common,
    fixtures: (values.fixtures as string | undefined) ?? usage('--fixtures is required.'),
    report: (values.report as string | undefined) ?? 'exorcism-report.json',
    includeMutating: values['include-mutating'] === true,
    serveArgs
  };
}
