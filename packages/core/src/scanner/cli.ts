/**
 * `summon`: scans a web application and writes its Spirit Manifest.
 * The manifest goes to standard output or a file; progress goes to standard error.
 */

import { writeFile } from 'node:fs/promises';
import { parseCliArgs, USAGE } from './cli-args.js';
import { ScanError } from './errors.js';
import { scan } from './scan.js';
import type { ScanEvent } from './types.js';

function describe(event: ScanEvent): string | null {
  switch (event.type) {
    case 'scan-started':
      return `summoning ${event.origin}`;
    case 'page-visited':
      return `  visited ${event.path} (${event.status})`;
    case 'form-found':
      return `  form at ${event.path} (${event.fields} fields)`;
    case 'form-submitted':
      return `  submitted ${event.path} (${event.status}${event.confirmations > 0 ? `, ${event.confirmations} confirmation(s)` : ''})`;
    case 'tool-emitted':
      return `  tool ${event.name}${event.mutating ? ' (changes data)' : ''}`;
    case 'warning':
      return `  warning ${event.warning.code}: ${event.warning.message}${event.warning.path ? ` [${event.warning.path}]` : ''}`;
    case 'scan-finished':
      return `done: ${event.tools} tool(s), ${event.pages} page(s), ${event.submissions} submission(s), ${event.warnings} warning(s)`;
  }
}

export async function main(argv: readonly string[], env: NodeJS.ProcessEnv): Promise<number> {
  const parsed = parseCliArgs(argv, env);
  if (parsed.ok === 'help') {
    process.stdout.write(`${USAGE}\n`);
    return 0;
  }
  if (!parsed.ok) {
    process.stderr.write(`summon: ${parsed.message}\n\n${USAGE}\n`);
    return 2;
  }
  const options = parsed.options;
  if (!options.submitForms) {
    process.stderr.write('summon: --submit-forms is not set; forms will be listed but no tool can be emitted\n');
  }

  const controller = new AbortController();
  const stop = () => controller.abort();
  process.once('SIGINT', stop);
  process.once('SIGTERM', stop);
  try {
    const result = await scan({
      startUrl: options.startUrl,
      policy: { allowedOrigins: options.allowedOrigins, allowPublicHosts: options.allowPublicHosts },
      submitForms: options.submitForms,
      generatedAt: options.generatedAt,
      targetName: options.targetName,
      chromiumSandbox: options.sandbox,
      signal: controller.signal,
      ...(options.maxPages !== undefined ? { limits: { maxPages: options.maxPages } } : {}),
      onProgress: (event) => {
        const line = describe(event);
        if (line !== null) process.stderr.write(`${line}\n`);
      }
    });
    if (options.out !== undefined) {
      await writeFile(options.out, result.json, 'utf8');
      process.stderr.write(`wrote ${options.out}\n`);
    } else {
      process.stdout.write(result.json);
    }
    return 0;
  } catch (error) {
    if (error instanceof ScanError) {
      process.stderr.write(`summon: ${error.code}: ${error.message}\n`);
      for (const warning of error.warnings) process.stderr.write(`  warning ${warning.code}: ${warning.message}\n`);
      return 1;
    }
    process.stderr.write(`summon: unexpected error: ${(error as Error).message}\n`);
    return 1;
  } finally {
    process.off('SIGINT', stop);
    process.off('SIGTERM', stop);
  }
}

main(process.argv.slice(2), process.env).then((code) => {
  process.exitCode = code;
});
