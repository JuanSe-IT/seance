/**
 * Property-based tests: structure, round trip, canonical form, versioning.
 * Properties 1, 2, 3, 10 and 12 of the design.
 */

import { describe, expect } from 'vitest';
import { fc, test } from '@fast-check/vitest';
import { ManifestError } from './errors.js';
import { parseManifest, validateManifest } from './parse.js';
import { pointer } from './rules.js';
import { serializeManifest } from './serialize.js';
import {
  freshName,
  getAt,
  manifestArb,
  shuffleKeys,
  strictObjectPaths
} from './test-support/arbitraries.js';
import { referenceText } from './test-support/reference.js';

function validOrFail(value: unknown) {
  const result = validateManifest(value);
  if (!result.ok) {
    throw new Error('generated manifest was rejected: ' + JSON.stringify(result.issues.slice(0, 3)));
  }
  return result.manifest;
}

describe('pbt manifest structure and canonical form', () => {
  test.prop([manifestArb], { numRuns: 150 })(
    'pbt 1: every generated manifest is valid and survives serialize then parse',
    (generated) => {
      const manifest = validOrFail(generated);
      expect(() => parseManifest(serializeManifest(manifest))).not.toThrow();
    }
  );

  test.prop([manifestArb], { numRuns: 150 })('pbt 2: round trip gives an equal manifest', (generated) => {
    const manifest = validOrFail(generated);
    expect(parseManifest(serializeManifest(manifest))).toEqual(manifest);
  });

  test.prop([manifestArb, fc.integer()], { numRuns: 150 })(
    'pbt 3: canonical text is a fixed point and does not depend on key order',
    (generated, seed) => {
      const canonical = serializeManifest(validOrFail(generated));
      expect(serializeManifest(parseManifest(canonical))).toBe(canonical);

      const scrambled = JSON.stringify(shuffleKeys(generated, seed));
      expect(serializeManifest(parseManifest(scrambled))).toBe(canonical);
    }
  );

  test.prop(
    [
      manifestArb,
      fc.oneof(
        fc.string().filter((value) => value !== '1'),
        fc.integer(),
        fc.boolean(),
        fc.constant(null)
      )
    ],
    { numRuns: 100 }
  )('pbt 10a: any version other than "1" is rejected with its own code', (generated, version) => {
    const text = JSON.stringify({ ...generated, manifestVersion: version });
    try {
      parseManifest(text);
      expect.unreachable('parseManifest should have thrown');
    } catch (error) {
      expect(error).toBeInstanceOf(ManifestError);
      expect((error as ManifestError).code).toBe('MANIFEST_UNSUPPORTED_VERSION');
    }
  });

  test.prop([manifestArb, fc.nat()], { numRuns: 150 })(
    'pbt 10b: an unknown key at any depth is rejected at that exact path',
    (generated, pick) => {
      const paths = strictObjectPaths(generated);
      const path = paths[pick % paths.length];
      const ghost = freshName(generated);
      getAt(generated, path)[ghost] = 1;

      const result = validateManifest(generated);
      expect(result.ok).toBe(false);
      if (!result.ok) {
        expect(result.issues).toContainEqual(
          expect.objectContaining({ code: 'SCHEMA', path: pointer([...path, ghost]) })
        );
      }
    }
  );

  test.prop([fc.integer()], { numRuns: 50 })(
    'pbt 12: the reference manifest is canonical whatever the key order of its source',
    (seed) => {
      const scrambled = JSON.stringify(shuffleKeys(JSON.parse(referenceText), seed));
      expect(serializeManifest(parseManifest(scrambled))).toBe(referenceText);
    }
  );
});
