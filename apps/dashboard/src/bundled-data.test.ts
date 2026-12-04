import { readFileSync } from 'node:fs';
import { parseManifest } from '@seance/core';

const read = (relative: string): string => readFileSync(new URL(relative, import.meta.url), 'utf8');

describe('bundled data consistency', () => {
  const bundled = read('../data/manifest.json');
  const reference = read('../../../packages/core/examples/legacy-manifest.json');

  it('bundles a manifest equal to the core reference manifest', () => {
    expect(JSON.parse(bundled)).toEqual(JSON.parse(reference));
  });

  it('bundles a manifest that core accepts', () => {
    expect(() => parseManifest(bundled)).not.toThrow();
  });

  it('names only manifest tools in the bundled exorcism report', () => {
    const toolNames = new Set(parseManifest(bundled).tools.map((tool) => tool.name));
    const parsed: unknown = JSON.parse(read('../data/exorcism-report.json'));
    const entries = Array.isArray(parsed) ? parsed : (parsed as { entries: unknown[] }).entries;
    expect(entries.length).toBeGreaterThan(0);
    for (const entry of entries as { tool: string }[]) {
      expect(toolNames.has(entry.tool)).toBe(true);
    }
  });
});