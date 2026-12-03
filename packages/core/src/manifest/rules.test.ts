import { describe, expect, it } from 'vitest';
import { issuesAfter } from './test-support/reference.js';

/** Tool indexes in the reference manifest. */
const CREATE = 0;
const SEARCH = 1;
const CHANGE = 2;

describe('cross-field rules', () => {
  it('accepts the unmodified reference manifest', () => {
    expect(issuesAfter(() => {})).toEqual([]);
  });

  it('DUPLICATE_TOOL_NAME: a name used twice is reported on the second tool', () => {
    expect(issuesAfter((m) => (m.tools[SEARCH].name = m.tools[CREATE].name))).toEqual([
      { code: 'DUPLICATE_TOOL_NAME', path: '/tools/1/name' }
    ]);
  });

  it('UNKNOWN_PARAM: fill and select must name a declared input', () => {
    expect(issuesAfter((m) => (m.tools[CREATE].steps[1].param = 'ghost'))).toEqual([
      { code: 'UNKNOWN_PARAM', path: '/tools/0/steps/1/param' }
    ]);
    expect(issuesAfter((m) => (m.tools[CHANGE].steps[1].param = 'ghost'))).toEqual([
      { code: 'UNKNOWN_PARAM', path: '/tools/2/steps/1/param' }
    ]);
  });

  describe('UNKNOWN_PLACEHOLDER', () => {
    it('rejects a placeholder that is not a declared input', () => {
      expect(issuesAfter((m) => (m.tools[CREATE].steps[7].path = '/records/{ghost}'))).toEqual([
        { code: 'UNKNOWN_PLACEHOLDER', path: '/tools/0/steps/7/path' }
      ]);
    });

    it('rejects a placeholder that names an optional input', () => {
      expect(issuesAfter((m) => (m.tools[SEARCH].steps[0].path = '/records/{documentNumber}'))).toEqual([
        { code: 'UNKNOWN_PLACEHOLDER', path: '/tools/1/steps/0/path' }
      ]);
    });
  });

  describe('output closure', () => {
    it('UNKNOWN_OUTPUT: an extracted field must be a declared output', () => {
      expect(issuesAfter((m) => (m.tools[CREATE].steps[8].fields[0].into = 'ghost'))).toContainEqual({
        code: 'UNKNOWN_OUTPUT',
        path: '/tools/0/steps/8/fields/0/into'
      });
    });

    it('UNKNOWN_OUTPUT: a table column must be a property of the row type', () => {
      expect(issuesAfter((m) => (m.tools[SEARCH].steps[5].columns[0].into = 'ghost'))).toContainEqual({
        code: 'UNKNOWN_OUTPUT',
        path: '/tools/1/steps/5/columns/0/into'
      });
    });

    it('OUTPUT_NOT_PRODUCED: a required output without a producer', () => {
      expect(issuesAfter((m) => m.tools[CHANGE].steps[6].fields.pop())).toEqual([
        { code: 'OUTPUT_NOT_PRODUCED', path: '/tools/2/outputSchema/required/1' }
      ]);
    });

    it('OUTPUT_NOT_PRODUCED: a required row property without a column', () => {
      expect(issuesAfter((m) => m.tools[SEARCH].steps[5].columns.pop())).toEqual([
        { code: 'OUTPUT_NOT_PRODUCED', path: '/tools/1/steps/5/columns' }
      ]);
    });

    it('OUTPUT_PRODUCED_TWICE: two fields write the same output', () => {
      expect(
        issuesAfter((m) => m.tools[CHANGE].steps[6].fields.push({ label: 'Document Number', into: 'documentNumber' }))
      ).toEqual([{ code: 'OUTPUT_PRODUCED_TWICE', path: '/tools/2/steps/6/fields/2/into' }]);
    });

    it('OUTPUT_PRODUCED_TWICE: two columns write the same row property', () => {
      expect(
        issuesAfter((m) => m.tools[SEARCH].steps[5].columns.push({ header: 'Other', into: 'status' }))
      ).toEqual([{ code: 'OUTPUT_PRODUCED_TWICE', path: '/tools/1/steps/5/columns/5/into' }]);
    });

    it('TYPE_MISMATCH: extractFields into a list', () => {
      expect(
        issuesAfter((m) => {
          const table = m.tools[SEARCH].steps[5];
          m.tools[SEARCH].steps[5] = {
            action: 'extractFields',
            target: table.target,
            fields: [{ label: 'x', into: 'records' }]
          };
        })
      ).toContainEqual({ code: 'TYPE_MISMATCH', path: '/tools/1/steps/5/fields/0/into' });
    });

    it('TYPE_MISMATCH: extractTable into a scalar', () => {
      expect(
        issuesAfter((m) => {
          const fields = m.tools[CREATE].steps[8];
          m.tools[CREATE].steps[8] = {
            action: 'extractTable',
            target: fields.target,
            into: 'documentNumber',
            columns: [{ header: 'h', into: 'x' }]
          };
        })
      ).toContainEqual({ code: 'TYPE_MISMATCH', path: '/tools/0/steps/8/into' });
    });
  });

  it('MUTATING_WITHOUT_STEPS: a mutating tool needs a click', () => {
    expect(
      issuesAfter((m) => (m.tools[CREATE].steps = m.tools[CREATE].steps.filter((s: any) => s.action !== 'click')))
    ).toEqual([{ code: 'MUTATING_WITHOUT_STEPS', path: '/tools/0/mutating' }]);
  });

  describe('STEP_ORDER', () => {
    it('the first step must be goto', () => {
      expect(issuesAfter((m) => m.tools[CREATE].steps.shift())).toContainEqual({
        code: 'STEP_ORDER',
        path: '/tools/0/steps/0'
      });
    });

    it('an extract step must come after the last click', () => {
      expect(
        issuesAfter((m) => {
          const steps = m.tools[CREATE].steps;
          steps.splice(1, 0, steps.pop());
        })
      ).toContainEqual({ code: 'STEP_ORDER', path: '/tools/0/steps/1' });
    });
  });

  it('reports every rule violation, not only the first', () => {
    const issues = issuesAfter((m) => {
      m.tools[SEARCH].name = m.tools[CREATE].name;
      m.tools[CREATE].steps[1].param = 'ghost';
      m.tools[CHANGE].steps[6].fields.pop();
    });
    expect(issues.map((i) => i.code).sort()).toEqual(['DUPLICATE_TOOL_NAME', 'OUTPUT_NOT_PRODUCED', 'UNKNOWN_PARAM']);
  });

  it('does not run cross-field rules on a structurally invalid manifest', () => {
    const issues = issuesAfter((m) => {
      m.generatedAt = 'nope';
      m.tools[CREATE].steps[1].param = 'ghost';
    });
    expect(issues.every((issue) => issue.code === 'SCHEMA')).toBe(true);
  });
});
