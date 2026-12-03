import { describe, expect, it } from 'vitest';
import { parseManifest } from './parse.js';
import { serializeManifest } from './serialize.js';
import { toMcpInputSchema } from './mcp.js';
import { referenceText } from './test-support/reference.js';
import { substitutePath } from './paths.js';

describe('reference manifest for Registro Civil 1999', () => {
  const manifest = parseManifest(referenceText);

  it('is stored in canonical form', () => {
    expect(serializeManifest(manifest)).toBe(referenceText);
  });

  it('has no byte-order mark', () => {
    expect(referenceText.charCodeAt(0)).not.toBe(0xfeff);
  });

  it('describes the three flows, with the status change as ONE mutating tool', () => {
    const byName = Object.fromEntries(manifest.tools.map((tool) => [tool.name, tool]));
    expect(Object.keys(byName)).toEqual(['create_record', 'search_records', 'change_record_status']);
    expect(byName.create_record.mutating).toBe(true);
    expect(byName.search_records.mutating).toBe(false);
    expect(byName.change_record_status.mutating).toBe(true);
    expect(byName.change_record_status.steps.filter((step) => step.action === 'click')).toHaveLength(2);
  });

  it('expresses "at least one of" for search with anyOf', () => {
    const search = manifest.tools.find((tool) => tool.name === 'search_records')!;
    expect(search.inputSchema.anyOf).toEqual([{ required: ['documentNumber'] }, { required: ['nameSubstring'] }]);
  });

  it('returns search results as a typed list with an empty result allowed', () => {
    const search = manifest.tools.find((tool) => tool.name === 'search_records')!;
    const table = search.steps.find((step) => step.action === 'extractTable');
    expect(table).toMatchObject({ into: 'records', onMissing: 'empty' });
    expect(search.outputSchema.properties.records.type).toBe('array');
  });

  it('keeps every path inside the target origin once substituted', () => {
    const change = manifest.tools.find((tool) => tool.name === 'change_record_status')!;
    for (const step of change.steps) {
      if (step.action === 'goto' || step.action === 'waitForUrl') {
        const url = substitutePath(step.path, { documentNumber: 'DOC001', newStatus: 'ARCHIVED' });
        expect(url.startsWith('/records/DOC001')).toBe(true);
      }
    }
  });
});

describe('toMcpInputSchema', () => {
  const manifest = parseManifest(referenceText);

  it('returns an equal schema', () => {
    for (const tool of manifest.tools) {
      expect(toMcpInputSchema(tool)).toEqual(tool.inputSchema);
    }
  });

  it('returns a deep copy that can be mutated safely', () => {
    const tool = manifest.tools[0];
    const copy = toMcpInputSchema(tool);
    copy.properties.fullName.description = 'changed';
    delete copy.required;
    expect(tool.inputSchema.properties.fullName.description).not.toBe('changed');
    expect(tool.inputSchema.required).toBeDefined();
  });
});
