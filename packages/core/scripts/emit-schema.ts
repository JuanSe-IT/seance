/**
 * Writes the manifest's JSON Schema to schema/spirit-manifest.schema.json.
 * Run with `npm run schema -w @seance/core`. A test fails when the committed
 * file differs from a fresh emission.
 */

import { mkdirSync, writeFileSync } from 'node:fs';
import { canonicalJson, spiritManifestJsonSchema } from '../src/index.js';

const directory = new URL('../schema/', import.meta.url);
mkdirSync(directory, { recursive: true });
writeFileSync(new URL('spirit-manifest.schema.json', directory), canonicalJson(spiritManifestJsonSchema()));
console.log('wrote schema/spirit-manifest.schema.json');
