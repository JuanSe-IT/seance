/**
 * Property-based tests against an independent JSON Schema validator (Ajv).
 * Properties 4 and 11 of the design. Ajv is a test-only dev dependency.
 */

import Ajv2020 from 'ajv/dist/2020.js';
import { describe, expect } from 'vitest';
import { fc, test } from '@fast-check/vitest';
import { spiritManifestJsonSchema } from './json-schema.js';
import { toMcpInputSchema } from './mcp.js';
import { parseManifest } from './parse.js';
import { serializeManifest } from './serialize.js';
import {
  freshName,
  getAt,
  manifestArb,
  manifestCaseArb,
  strictObjectPaths
} from './test-support/arbitraries.js';

/* eslint-disable @typescript-eslint/no-explicit-any */

// `format` is annotation-only here: no format plugin is loaded, so these tests check
// structure, types, bounds, patterns and enums, not the content of formatted strings.
const ajv = new Ajv2020({ strict: false, logger: false });

/** A generated manifest together with one valid input value per tool. */
const manifestWithInputs = manifestCaseArb.chain((entry) =>
  fc.tuple(fc.constant(entry), fc.tuple(...entry.inputs.map((input) => input.value)))
);

describe('pbt input schemas behave as JSON Schema', () => {
  test.prop([manifestWithInputs], { numRuns: 100 })(
    'pbt 4: a valid value is accepted; an extra or a missing required property is rejected',
    ([entry, values]) => {
      const manifest = parseManifest(serializeManifest(parseManifest(JSON.stringify(entry.manifest))));

      manifest.tools.forEach((tool, index) => {
        const validate = ajv.compile(toMcpInputSchema(tool));
        const value = values[index] as Record<string, unknown>;

        expect(validate(value), JSON.stringify({ schema: tool.inputSchema, value })).toBe(true);
        expect(validate({ ...value, [freshName(entry.manifest)]: 'extra' })).toBe(false);

        for (const required of tool.inputSchema.required ?? []) {
          const { [required]: _removed, ...rest } = value;
          expect(validate(rest), `without ${required}`).toBe(false);
        }
      });
    }
  );
});

describe('pbt emitted manifest JSON Schema', () => {
  const validate = ajv.compile(spiritManifestJsonSchema());

  test.prop([manifestArb], { numRuns: 100 })(
    'pbt 11a: every generated manifest validates against the emitted schema',
    (manifest) => {
      expect(validate(manifest), JSON.stringify(validate.errors?.slice(0, 2))).toBe(true);
    }
  );

  test.prop([manifestArb, fc.nat()], { numRuns: 100 })(
    'pbt 11b: an unknown key at any depth fails the emitted schema',
    (manifest, pick) => {
      const paths = strictObjectPaths(manifest);
      getAt(manifest, paths[pick % paths.length])[freshName(manifest)] = 1;
      expect(validate(manifest)).toBe(false);
    }
  );
});
