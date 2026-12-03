import { readFileSync } from 'node:fs';
import Ajv2020 from 'ajv/dist/2020.js';
import { describe, expect, it } from 'vitest';
import { spiritManifestJsonSchema } from './json-schema.js';
import { validateManifest } from './parse.js';
import { canonicalJson } from './serialize.js';
import { referenceManifest } from './test-support/reference.js';

const artifactUrl = new URL('../../schema/spirit-manifest.schema.json', import.meta.url);

describe('emitted manifest JSON Schema', () => {
  it('matches the committed artifact (run `npm run schema -w @seance/core` after a schema change)', () => {
    expect(readFileSync(artifactUrl, 'utf8')).toBe(canonicalJson(spiritManifestJsonSchema()));
  });

  it('is a draft 2020-12 schema for a closed object', () => {
    const schema = spiritManifestJsonSchema();
    expect(schema.$schema).toBe('https://json-schema.org/draft/2020-12/schema');
    expect(schema.type).toBe('object');
    expect(schema.additionalProperties).toBe(false);
  });

  it('compiles under an independent validator and accepts the reference manifest', () => {
    const ajv = new Ajv2020({ strict: false, logger: false });
    const validate = ajv.compile(spiritManifestJsonSchema());
    expect(validate(referenceManifest())).toBe(true);
  });

  it('rejects an unknown key and a wrong version on structure alone', () => {
    const validate = new Ajv2020({ strict: false, logger: false }).compile(spiritManifestJsonSchema());
    const withExtra = referenceManifest();
    withExtra.extra = true;
    expect(validate(withExtra)).toBe(false);
    const wrongVersion = referenceManifest();
    wrongVersion.manifestVersion = '2';
    expect(validate(wrongVersion)).toBe(false);
  });

  describe('documented limits: rules the emitted schema cannot express', () => {
    const validate = new Ajv2020({ strict: false, logger: false }).compile(spiritManifestJsonSchema());

    it('duplicate tool names pass the JSON Schema but fail validateManifest', () => {
      const manifest = referenceManifest();
      manifest.tools[1].name = manifest.tools[0].name;
      expect(validate(manifest)).toBe(true);
      expect(validateManifest(manifest).ok).toBe(false);
    });

    it('an unknown param passes the JSON Schema but fails validateManifest', () => {
      const manifest = referenceManifest();
      manifest.tools[0].steps[1].param = 'ghost';
      expect(validate(manifest)).toBe(true);
      expect(validateManifest(manifest).ok).toBe(false);
    });

    it('an inconsistent minLength and maxLength pass the JSON Schema but fail validateManifest', () => {
      const manifest = referenceManifest();
      manifest.tools[0].inputSchema.properties.fullName.minLength = 50;
      manifest.tools[0].inputSchema.properties.fullName.maxLength = 5;
      expect(validate(manifest)).toBe(true);
      expect(validateManifest(manifest).ok).toBe(false);
    });
  });
});
