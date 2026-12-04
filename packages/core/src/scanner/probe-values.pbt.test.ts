/**
 * Feature: scanner, Property 6: Probe values.
 */

import { describe, expect, it } from 'vitest';
import { fc, test } from '@fast-check/vitest';
import type { ObservedField } from './observation.js';
import { anchoredPattern, chooseOption, dateMaskOf, letterSuffix, probeValue } from './probe-values.js';

const probeIdArb = fc.stringOf(fc.constantFrom(...'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz'), { minLength: 6, maxLength: 12 });

const base: ObservedField = {
  name: 'f', kind: 'input', inputType: 'text', label: 'Field', required: true, options: [], target: null
};

const textFieldArb: fc.Arbitrary<ObservedField> = fc
  .record({
    inputType: fc.constantFrom('text', 'search', 'tel', 'email', 'url'),
    min: fc.option(fc.integer({ min: 0, max: 30 }), { nil: undefined }),
    extra: fc.option(fc.integer({ min: 0, max: 40 }), { nil: undefined }),
    pattern: fc.option(fc.constantFrom('[A-Za-z]+', '[A-Za-z0-9-]+', '\\d{5}', '[a-z]+', '[A-Z][a-z]+', '.{2,}'), { nil: undefined }),
    label: fc.constantFrom('Name', 'Birth Date (dd/mm/yyyy)', 'Code', 'Fecha (dd/mm/aaaa)')
  })
  .map(({ inputType, min, extra, pattern, label }) => ({
    ...base,
    inputType,
    label,
    minLength: min,
    maxLength: min !== undefined && extra !== undefined ? min + extra : extra,
    pattern
  }));

const selectArb: fc.Arbitrary<ObservedField> = fc
  .uniqueArray(fc.stringOf(fc.constantFrom(...'ABC01'), { minLength: 1, maxLength: 3 }), { minLength: 1, maxLength: 5 })
  .chain((values) =>
    fc.record({
      values: fc.constant(values),
      preselected: fc.option(fc.constantFrom(...values), { nil: undefined }),
      placeholder: fc.boolean()
    })
  )
  .map(({ values, preselected, placeholder }) => ({
    ...base,
    kind: 'select' as const,
    inputType: 'select',
    options: [
      ...(placeholder ? [{ value: '', text: '-- Select --', selected: preselected === undefined }] : []),
      ...values.map((value) => ({ value, text: value, selected: value === preselected }))
    ]
  }));

describe('pbt probe values', () => {
  test.prop([textFieldArb, probeIdArb, fc.nat(500)], { numRuns: 1000 })(
    'pbt 6a: text values are deterministic and meet length and pattern constraints',
    (field, probeId, index) => {
      const one = probeValue(field, probeId, index, new Set());
      expect(probeValue(field, probeId, index, new Set())).toEqual(one);
      if (!one.ok) return;
      const { value } = one;
      if (field.minLength !== undefined) expect(value.length).toBeGreaterThanOrEqual(field.minLength);
      if (field.maxLength !== undefined) expect(value.length).toBeLessThanOrEqual(field.maxLength);
      if (field.pattern !== undefined) expect(anchoredPattern(field.pattern)!.test(value)).toBe(true);
      const isPlainToken = field.inputType !== 'email' && field.inputType !== 'url' && dateMaskOf(field) === null && field.pattern === undefined;
      if (isPlainToken && (field.maxLength ?? 100) >= 6 + probeId.length + letterSuffix(index).length) {
        expect(value).toContain(probeId);
        expect(value).toMatch(/^[A-Za-z]+$/);
      }
    }
  );

  test.prop([probeIdArb, fc.nat(300), fc.nat(300)], { numRuns: 300 })('pbt 6b: tokens of different text fields differ', (probeId, a, b) => {
    fc.pre(a !== b);
    const one = probeValue(base, probeId, a, new Set());
    const two = probeValue(base, probeId, b, new Set());
    expect(one.ok && two.ok && one.value !== two.value).toBe(true);
  });

  test.prop([selectArb, fc.array(fc.constantFrom('A', 'B', 'C', '0', '1'), { maxLength: 3 })], { numRuns: 500 })(
    'pbt 6c: a select gets one of its non-empty options, preferring one that is new',
    (field, usedList) => {
      const used = new Set(usedList);
      const value = chooseOption(field, used)!;
      const nonEmpty = field.options.map((o) => o.value).filter((v) => v !== '');
      expect(nonEmpty).toContain(value);
      const preselected = field.options.find((o) => o.selected)?.value;
      const fresh = nonEmpty.filter((v) => v !== preselected && !used.has(v));
      if (fresh.length > 0) expect(fresh).toContain(value);
    }
  );
});

describe('probe value examples', () => {
  it('uses the date mask from the label', () => {
    expect(probeValue({ ...base, label: 'Birth Date (dd/mm/yyyy)' }, 'Abcdef', 0, new Set())).toEqual({ ok: true, value: '01/01/2000' });
    expect(probeValue({ ...base, label: 'Fecha', placeholder: 'aaaa-mm-dd' }, 'Abcdef', 0, new Set())).toEqual({ ok: true, value: '2000-01-01' });
  });

  it('respects number bounds', () => {
    expect(probeValue({ ...base, inputType: 'number', min: '5', max: '9' }, 'Abcdef', 0, new Set())).toEqual({ ok: true, value: '5' });
    expect(probeValue({ ...base, inputType: 'number', max: '0' }, 'Abcdef', 0, new Set())).toEqual({ ok: true, value: '0' });
  });

  it('reports a pattern it cannot satisfy', () => {
    expect(probeValue({ ...base, pattern: '[0-9]{3}-[0-9]{4}' }, 'Abcdef', 0, new Set())).toEqual({ ok: false, reason: 'pattern' });
  });

  it('builds letters-only suffixes', () => {
    expect([0, 1, 25, 26, 27].map(letterSuffix)).toEqual(['A', 'B', 'Z', 'BA', 'BB']);
  });
});
