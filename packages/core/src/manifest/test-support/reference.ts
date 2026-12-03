/**
 * Test support: the hand-written reference manifest for "Registro Civil 1999".
 */

import { readFileSync } from 'node:fs';
import { validateManifest } from '../parse.js';

export const referenceText = readFileSync(
  new URL('../../../examples/legacy-manifest.json', import.meta.url),
  'utf8'
);

/** A fresh, mutable copy of the reference manifest as plain JSON. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function referenceManifest(): any {
  return JSON.parse(referenceText);
}

/** Issue codes and paths produced by validating a mutated copy of the reference. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function issuesAfter(mutate: (manifest: any) => void): { code: string; path: string }[] {
  const manifest = referenceManifest();
  mutate(manifest);
  const result = validateManifest(manifest);
  return result.ok ? [] : result.issues.map(({ code, path }) => ({ code, path }));
}
