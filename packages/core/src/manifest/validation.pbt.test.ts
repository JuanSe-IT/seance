/**
 * Property-based tests: closure, names, hostile paths, inert substitution, bounds.
 * Properties 5, 6, 7, 8 and 9 of the design.
 *
 * Invalid manifests are made by mutating a generated valid one, so these tests
 * never re-implement the validation rules.
 */

import { describe, expect } from 'vitest';
import { fc, test } from '@fast-check/vitest';
import { ManifestError, PathSubstitutionError } from './errors.js';
import { parseManifest, validateManifest } from './parse.js';
import { checkPathTemplate, substitutePath } from './paths.js';
import { freshName, manifestArb } from './test-support/arbitraries.js';

/* eslint-disable @typescript-eslint/no-explicit-any */

type Mutation = (tool: any, ghost: string) => string | null;

const firstStep = (tool: any, action: string) => tool.steps.find((step: any) => step.action === action);
const listName = (tool: any): string | undefined =>
  Object.entries<any>(tool.outputSchema.properties).find(([, property]) => property.type === 'array')?.[0];

/** Each mutation breaks one rule and returns the issue code it must produce (null: not applicable). */
const MUTATIONS: Record<string, Mutation> = {
  unknownParam(tool, ghost) {
    const step = tool.steps.find((s: any) => s.action === 'fill' || s.action === 'select');
    if (!step) return null;
    step.param = ghost;
    return 'UNKNOWN_PARAM';
  },
  unknownPlaceholder(tool, ghost) {
    tool.steps[0].path = `/p/{${ghost}}`;
    return 'UNKNOWN_PLACEHOLDER';
  },
  optionalPlaceholder(tool) {
    const required: string[] = tool.inputSchema.required ?? [];
    const optional = Object.keys(tool.inputSchema.properties).find((name) => !required.includes(name));
    if (!optional) return null;
    tool.steps[0].path = `/p/{${optional}}`;
    return 'UNKNOWN_PLACEHOLDER';
  },
  unknownOutput(tool, ghost) {
    firstStep(tool, 'extractFields').fields[0].into = ghost;
    return 'UNKNOWN_OUTPUT';
  },
  unknownColumn(tool, ghost) {
    const table = firstStep(tool, 'extractTable');
    if (!table) return null;
    table.columns[0].into = ghost;
    return 'UNKNOWN_OUTPUT';
  },
  outputNotProduced(tool) {
    const fields = firstStep(tool, 'extractFields').fields;
    if (fields.length < 2) return null;
    fields.pop();
    return 'OUTPUT_NOT_PRODUCED';
  },
  outputProducedTwice(tool) {
    const fields = firstStep(tool, 'extractFields').fields;
    fields.push({ ...fields[0] });
    return 'OUTPUT_PRODUCED_TWICE';
  },
  typeMismatch(tool) {
    const list = listName(tool);
    if (!list) return null;
    firstStep(tool, 'extractFields').fields[0].into = list;
    return 'TYPE_MISMATCH';
  },
  mutatingWithoutClick(tool) {
    tool.mutating = true;
    tool.steps = tool.steps.filter((step: any) => step.action !== 'click');
    return 'MUTATING_WITHOUT_STEPS';
  },
  firstStepNotGoto(tool) {
    tool.steps.shift();
    return 'STEP_ORDER';
  },
  extractBeforeClick(tool) {
    const index = tool.steps.findIndex((step: any) => step.action === 'extractFields');
    const [step] = tool.steps.splice(index, 1);
    tool.steps.splice(1, 0, step);
    return 'STEP_ORDER';
  }
};

describe('pbt closure: breaking one reference is always rejected with the matching code', () => {
  for (const [kind, mutate] of Object.entries(MUTATIONS)) {
    test.prop([manifestArb, fc.nat()], { numRuns: 100 })(`pbt 5: ${kind}`, (manifest, pick) => {
      const toolIndex = pick % manifest.tools.length;
      const expected = mutate(manifest.tools[toolIndex], freshName(manifest));
      fc.pre(expected !== null);

      const result = validateManifest(manifest);
      expect(result.ok).toBe(false);
      if (!result.ok) {
        expect(result.issues.map((issue) => issue.code)).toContain(expected);
        expect(result.issues.some((issue) => issue.path.startsWith(`/tools/${toolIndex}`))).toBe(true);
      }
    });
  }
});

describe('pbt tool names', () => {
  test.prop([manifestArb], { numRuns: 100 })('pbt 6a: a duplicated name is rejected on the later tool', (manifest) => {
    manifest.tools.push(structuredClone(manifest.tools[0]));
    const result = validateManifest(manifest);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.issues).toContainEqual(
        expect.objectContaining({ code: 'DUPLICATE_TOOL_NAME', path: `/tools/${manifest.tools.length - 1}/name` })
      );
    }
  });

  test.prop(
    [
      manifestArb,
      fc.constantFrom<(name: string) => string>(
        (name) => name.toUpperCase(),
        (name) => `${name}-x`,
        (name) => `_${name}`,
        (name) => `${name}__a`,
        (name) => `1${name}`,
        (name) => `${name}_`,
        (name) => `${name} x`,
        () => ''
      )
    ],
    { numRuns: 100 }
  )('pbt 6b: a name outside snake_case is rejected', (manifest, corrupt) => {
    manifest.tools[0].name = corrupt(manifest.tools[0].name);
    const result = validateManifest(manifest);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.issues.some((issue) => issue.path === '/tools/0/name')).toBe(true);
  });
});

const word = fc.stringOf(fc.constantFrom(...'abcdefghij'), { minLength: 1, maxLength: 6 });

const HOSTILE_PATHS: ((a: string, b: string) => string)[] = [
  (a, b) => `http://${a}.example/${b}`,
  (a, b) => `//${a}.example/${b}`,
  (a, b) => `${a}/${b}`,
  (a, b) => `/${a}\\${b}`,
  (a, b) => `/${a}/../${b}`,
  (a, b) => `/${a}/./${b}`,
  (a, b) => `/${a}/%2e%2e/${b}`,
  (a, b) => `/${a}%2F${b}`,
  (a, b) => `/${a}%5C${b}`,
  (a, b) => `/${a} ${b}`,
  (a, b) => `/${a}\t${b}`,
  (a, b) => `/${a}\n${b}`,
  (a, b) => `/${a}\u0000${b}`,
  (a, b) => `/${a}#${b}`,
  (a, b) => `/${a}/{${b}`,
  (a, b) => `/${a}/{}/${b}`
];

describe('pbt paths cannot leave the target origin', () => {
  test.prop([manifestArb, word, word, fc.constantFrom(...HOSTILE_PATHS), fc.boolean()], { numRuns: 200 })(
    'pbt 7a: a hostile goto or waitForUrl path is rejected',
    (manifest, a, b, hostile, useGoto) => {
      const path = hostile(a, b);
      expect(checkPathTemplate(path)).not.toBeNull();
      const tool = manifest.tools[0];
      if (useGoto) tool.steps[0].path = path;
      else tool.steps.splice(tool.steps.length - 1, 0, { action: 'waitForUrl', path });
      expect(validateManifest(manifest).ok).toBe(false);
    }
  );

  // Built from path pieces so that a healthy share of candidates is accepted
  const PIECES = ['a', 'b1', '/', '/', '.', '..', '?', '&', '=', '%2e', '%41', '%', '{x}', '{', '}', '-', '_', '~', ' ', '\\'];
  const noisyPath = fc
    .tuple(fc.constantFrom('/', '/', '/', '//', ''), fc.array(fc.constantFrom(...PIECES), { maxLength: 8 }))
    .map(([prefix, pieces]) => prefix + pieces.join(''));

  test.prop([noisyPath], { numRuns: 500 })('pbt 7b: every accepted path starts with one "/" and has no escape hatch', (path) => {
    fc.pre(checkPathTemplate(path) === null);
    expect(path).toMatch(/^\/(?!\/)[A-Za-z0-9/?&=%._~{}-]*$/);
    const pathname = path.split('?')[0].replace(/\{[A-Za-z][A-Za-z0-9]*\}/g, '');
    for (const segment of pathname.split('/')) {
      expect(segment.replace(/%2e/gi, '.')).not.toMatch(/^\.{1,2}$/);
    }
  });
});

describe('pbt substitution is inert', () => {
  const templateArb = fc
    .tuple(fc.array(word, { minLength: 1, maxLength: 3 }), fc.boolean(), fc.boolean())
    .map(([segments, withB, withQuery]) => {
      let path = '/' + segments.join('/') + '/{a}';
      if (withB) path += '/{b}';
      if (withQuery) path += '?q={c}&r=1';
      return path;
    });

  test.prop(
    [templateArb, fc.fullUnicodeString(), fc.fullUnicodeString(), fc.fullUnicodeString()],
    { numRuns: 300 }
  )('pbt 8: a value never adds a segment or a parameter, or substitution is refused', (template, a, b, c) => {
    const count = (text: string, char: string) => text.split(char).length - 1;
    try {
      const result = substitutePath(template, { a, b, c });
      expect(count(result, '/')).toBe(count(template, '/'));
      expect(count(result, '?')).toBe(count(template, '?'));
      expect(count(result, '&')).toBe(count(template, '&'));
      expect(result).toMatch(/^\/[A-Za-z0-9/?&=%._~!'()*-]*$/);
    } catch (error) {
      expect(error).toBeInstanceOf(PathSubstitutionError);
      expect(['EMPTY_VALUE', 'DOT_SEGMENT']).toContain((error as PathSubstitutionError).code);
    }
  });
});

describe('pbt bounds', () => {
  test.prop([fc.integer({ min: 1, max: 5000 })], { numRuns: 25 })(
    'pbt 9a: text over 1 MiB is rejected before parsing',
    (extra) => {
      try {
        parseManifest(' '.repeat(1024 * 1024 + extra));
        expect.unreachable();
      } catch (error) {
        expect((error as ManifestError).code).toBe('MANIFEST_TOO_LARGE');
      }
    }
  );

  test.prop([manifestArb, fc.integer({ min: 995, max: 1005 })], { numRuns: 100 })(
    'pbt 9b: a description is valid up to exactly 1000 characters',
    (manifest, length) => {
      manifest.tools[0].description = 'a'.repeat(length);
      expect(validateManifest(manifest).ok).toBe(length <= 1000);
    }
  );

  test.prop([manifestArb, fc.integer({ min: 49, max: 52 })], { numRuns: 60 })(
    'pbt 9c: a manifest is valid up to exactly 50 tools',
    (manifest, total) => {
      const template = manifest.tools[0];
      manifest.tools = Array.from({ length: total }, (_unused, index) => ({ ...structuredClone(template), name: `tool_${index}` }));
      expect(validateManifest(manifest).ok).toBe(total <= 50);
    }
  );

  test.prop([manifestArb, fc.integer({ min: 0, max: 3 })], { numRuns: 60 })(
    'pbt 9d: a tool is valid up to exactly 50 steps',
    (manifest, over) => {
      const tool = manifest.tools[0];
      const filler = { action: 'waitForVisible', target: { strategy: 'css', value: 'body' } };
      const insertAt = tool.steps.findIndex((step: any) => step.action === 'click') + 1;
      const needed = 50 + over - tool.steps.length;
      fc.pre(needed >= 0);
      tool.steps.splice(insertAt, 0, ...Array.from({ length: needed }, () => ({ ...filler })));
      expect(tool.steps.length).toBe(50 + over);
      expect(validateManifest(manifest).ok).toBe(over === 0);
    }
  );
});
