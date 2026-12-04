/**
 * Argument parsing for the `summon` command. Pure, so it can be tested without a browser.
 */

import { parseArgs } from 'node:util';
import { normalizeOrigin } from './target-policy.js';

export interface CliOptions {
  startUrl: string;
  allowedOrigins: string[];
  allowPublicHosts: boolean;
  submitForms: boolean;
  out?: string;
  maxPages?: number;
  generatedAt?: string;
  targetName?: string;
  sandbox: boolean;
}

export type CliParse = { ok: true; options: CliOptions } | { ok: false; message: string } | { ok: 'help' };

export const USAGE = `Usage: summon <start-url> [options]

Scans a server-rendered web application and writes its Spirit Manifest.

Options:
  --allow-origin <origin>   Origin you trust to be scanned (repeatable). Also read from
                            SEANCE_ALLOWED_TARGETS (comma-separated).
  --allow-public            Also scan origins that are not listed, if their host is public.
  --submit-forms            Submit each form once with synthetic values. This changes data
                            in the target: use a test instance. Without it, no tool is emitted.
  --out <file>              Write the manifest to a file instead of standard output.
  --max-pages <n>           Page limit (default 30).
  --generated-at <instant>  Fixed creation time, for reproducible output.
  --name <text>             Target name in the manifest.
  --no-sandbox              Run Chromium without its sandbox (only where a container requires it).
  --help                    Show this help.

Exit status: 0 on success, 1 when the scan fails, 2 for invalid arguments.`;

export function parseCliArgs(argv: readonly string[], env: Readonly<Record<string, string | undefined>>): CliParse {
  let parsed;
  try {
    parsed = parseArgs({
      args: [...argv],
      allowPositionals: true,
      strict: true,
      options: {
        'allow-origin': { type: 'string', multiple: true },
        'allow-public': { type: 'boolean' },
        'submit-forms': { type: 'boolean' },
        out: { type: 'string' },
        'max-pages': { type: 'string' },
        'generated-at': { type: 'string' },
        name: { type: 'string' },
        'no-sandbox': { type: 'boolean' },
        help: { type: 'boolean' }
      }
    });
  } catch (error) {
    return { ok: false, message: (error as Error).message };
  }
  const { values, positionals } = parsed;
  if (values.help) return { ok: 'help' };
  if (positionals.length !== 1) return { ok: false, message: 'exactly one start URL is required' };

  const fromEnv = (env.SEANCE_ALLOWED_TARGETS ?? '').split(',').map((entry) => entry.trim()).filter(Boolean);
  const allowedOrigins: string[] = [];
  for (const origin of [...(values['allow-origin'] ?? []), ...fromEnv]) {
    const normalized = normalizeOrigin(origin);
    if (normalized === null) return { ok: false, message: `"${origin}" is not an http(s) origin` };
    if (!allowedOrigins.includes(normalized)) allowedOrigins.push(normalized);
  }
  if (allowedOrigins.length === 0 && !values['allow-public']) {
    return { ok: false, message: 'no target is allowed: pass --allow-origin <origin> (or set SEANCE_ALLOWED_TARGETS), or --allow-public' };
  }

  let maxPages: number | undefined;
  if (values['max-pages'] !== undefined) {
    if (!/^\d+$/.test(values['max-pages'])) return { ok: false, message: '--max-pages must be a whole number' };
    maxPages = Number(values['max-pages']);
  }

  return {
    ok: true,
    options: {
      startUrl: positionals[0],
      allowedOrigins,
      allowPublicHosts: values['allow-public'] === true,
      submitForms: values['submit-forms'] === true,
      sandbox: values['no-sandbox'] !== true,
      ...(values.out !== undefined ? { out: values.out } : {}),
      ...(maxPages !== undefined ? { maxPages } : {}),
      ...(values['generated-at'] !== undefined ? { generatedAt: values['generated-at'] } : {}),
      ...(values.name !== undefined ? { targetName: values.name } : {})
    }
  };
}
