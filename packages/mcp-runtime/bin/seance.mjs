#!/usr/bin/env node
// Entry point of the `seance` command. The workspace packages ship TypeScript
// sources, so the tsx loader is registered before the command line is imported.
import { register } from 'tsx/esm/api';

register();
const { main } = await import('../src/cli.ts');
await main(process.argv.slice(2));
