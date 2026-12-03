import { describe, expect, it } from 'vitest';
import { parseManifest } from './parse.js';
import { canonicalJson, serializeManifest } from './serialize.js';
import { referenceManifest, referenceText } from './test-support/reference.js';

/** Rebuilds a value with object keys in reverse order at every depth. */
function reverseKeys(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(reverseKeys);
  if (typeof value === 'object' && value !== null) {
    return Object.fromEntries(
      Object.entries(value as Record<string, unknown>)
        .reverse()
        .map(([key, entry]) => [key, reverseKeys(entry)])
    );
  }
  return value;
}

describe('serializeManifest', () => {
  it('sorts object keys at every depth', () => {
    const text = canonicalJson({ b: { z: 1, a: 2 }, a: [{ y: 1, x: 2 }] });
    expect(text).toBe('{\n  "a": [\n    {\n      "x": 2,\n      "y": 1\n    }\n  ],\n  "b": {\n    "a": 2,\n    "z": 1\n  }\n}\n');
  });

  it('keeps array order', () => {
    expect(canonicalJson({ a: [3, 1, 2] })).toContain('3,\n    1,\n    2');
  });

  it('sorts by Unicode code point, not by UTF-16 code unit', () => {
    // U+FFFF is below U+10000 by code point, but above it by UTF-16 code unit (0xD800 first)
    const text = canonicalJson({ '\u{10000}': 1, '\uFFFF': 2 });
    expect(text.indexOf('\uFFFF')).toBeLessThan(text.indexOf('\u{10000}'));
  });

  it('treats a "__proto__" key as plain data', () => {
    const parsed = JSON.parse('{"__proto__": 1, "a": 2}');
    expect(canonicalJson(parsed)).toBe('{\n  "__proto__": 1,\n  "a": 2\n}\n');
  });

  it('ends with exactly one newline and uses two-space indentation', () => {
    const text = serializeManifest(parseManifest(referenceText));
    expect(text.endsWith('}\n')).toBe(true);
    expect(text.endsWith('\n\n')).toBe(false);
    expect(text.split('\n')[1].startsWith('  "')).toBe(true);
  });

  it('does not depend on key insertion order', () => {
    const manifest = parseManifest(referenceText);
    const scrambled = parseManifest(JSON.stringify(reverseKeys(manifest)));
    expect(serializeManifest(scrambled)).toBe(serializeManifest(manifest));
  });

  it('is a fixed point: serialize(parse(serialize(m))) equals serialize(m)', () => {
    const once = serializeManifest(parseManifest(referenceText));
    const twice = serializeManifest(parseManifest(once));
    expect(twice).toBe(once);
  });

  it('round-trips to an equal manifest', () => {
    const manifest = parseManifest(referenceText);
    expect(parseManifest(serializeManifest(manifest))).toEqual(manifest);
  });

  it('does not add absent optional keys', () => {
    const manifest = referenceManifest();
    delete manifest.tools[1].steps[5].onMissing;
    const text = serializeManifest(parseManifest(JSON.stringify(manifest)));
    expect(text).not.toContain('onMissing');
  });
});
