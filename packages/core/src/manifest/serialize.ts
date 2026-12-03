/**
 * Canonical, deterministic serialization.
 *
 * Object keys are sorted by Unicode code point at every depth, arrays keep their
 * order (step order and enum order are meaningful), indentation is two spaces,
 * and the text ends with exactly one newline. The manifest uses only safe
 * integers, so there is no float formatting to normalize.
 */

import type { SpiritManifest } from './schema.js';

function compareCodePoints(a: string, b: string): number {
  const left = Array.from(a);
  const right = Array.from(b);
  const length = Math.min(left.length, right.length);
  for (let index = 0; index < length; index++) {
    const difference = left[index].codePointAt(0)! - right[index].codePointAt(0)!;
    if (difference !== 0) return difference;
  }
  return left.length - right.length;
}

function canonicalize(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonicalize);
  if (typeof value === 'object' && value !== null) {
    const entries = Object.entries(value as Record<string, unknown>)
      .sort(([a], [b]) => compareCodePoints(a, b))
      .map(([key, entry]): [string, unknown] => [key, canonicalize(entry)]);
    // fromEntries defines own properties, so a key such as "__proto__" stays data
    return Object.fromEntries(entries);
  }
  return value;
}

/** Canonical JSON text for any JSON-compatible value. */
export function canonicalJson(value: unknown): string {
  return JSON.stringify(canonicalize(value), null, 2) + '\n';
}

/** Canonical JSON text of a valid manifest. */
export function serializeManifest(manifest: SpiritManifest): string {
  return canonicalJson(manifest);
}
