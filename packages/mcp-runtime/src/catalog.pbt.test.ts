/**
 * Catalog and output caps.
 * Feature: mcp-runtime, Properties 1 and 13.
 */
import { describe, expect } from 'vitest';
import { fc, test } from '@fast-check/vitest';
import { toMcpInputSchema } from '@seance/core';
import { buildCatalog } from './catalog.js';
import { resolveConfig } from './config.js';
import { OutputValidator } from './output-validator.js';
import { createAjvCompiler } from './schema-validator.js';
import { manifestArb, referenceManifest } from '../test-support/manifests.js';

const compiler = createAjvCompiler();

describe('pbt catalog', () => {
  test.prop([manifestArb], { numRuns: 200 })(
    'pbt Feature: mcp-runtime, Property 1: tools/list mirrors the manifest exactly',
    (manifest) => {
      const catalog = buildCatalog(manifest);
      expect(catalog.map((tool) => tool.name)).toEqual(manifest.tools.map((tool) => tool.name));
      catalog.forEach((descriptor, index) => {
        const tool = manifest.tools[index];
        expect(descriptor.description).toBe(tool.description);
        expect(descriptor.inputSchema).toEqual(toMcpInputSchema(tool));
        expect(descriptor.outputSchema).toEqual(tool.outputSchema);
        expect(descriptor.annotations).toEqual({ readOnlyHint: !tool.mutating, destructiveHint: false, openWorldHint: false });
      });
    }
  );

  test('the reference manifest marks only search_records as read-only, and the list cannot be changed', () => {
    const catalog = buildCatalog(referenceManifest());
    expect(catalog.filter((tool) => tool.annotations.readOnlyHint).map((tool) => tool.name)).toEqual(['search_records']);
    expect(Object.isFrozen(catalog)).toBe(true);
    expect(Object.isFrozen(catalog[0].inputSchema)).toBe(true);
  });
});

describe('pbt output caps', () => {
  const config = resolveConfig();
  const validator = new OutputValidator(referenceManifest(), compiler, config);
  const row = (fullName: string) => ({ documentNumber: 'DOC001', fullName, birthDate: '01/01/1990', birthplace: 'X', status: 'ACTIVE' });

  test.prop([fc.integer({ min: 1, max: 500 }), fc.integer({ min: 1, max: 50 })], { numRuns: 50 })(
    'pbt Feature: mcp-runtime, Property 13: data above a cap is OUTPUT_INVALID, never truncated',
    (overString, overRows) => {
      const longText = { records: [row('x'.repeat(config.maxExtractedStringLength + overString))] };
      const manyRows = { records: Array.from({ length: config.maxRows + overRows }, () => row('Ana')) };
      expect(() => validator.check('search_records', longText)).toThrow(expect.objectContaining({ code: 'OUTPUT_INVALID' }));
      expect(() => validator.check('search_records', manyRows)).toThrow(expect.objectContaining({ code: 'OUTPUT_INVALID' }));
    }
  );

  test('the total result size is capped', () => {
    const small = new OutputValidator(referenceManifest(), compiler, { ...config, maxResultBytes: 300 });
    const records = Array.from({ length: 5 }, () => row('Ana Maria'));
    expect(() => small.check('search_records', { records })).toThrow(expect.objectContaining({ code: 'OUTPUT_INVALID' }));
    expect(() => validator.check('search_records', { records })).not.toThrow();
  });
});
