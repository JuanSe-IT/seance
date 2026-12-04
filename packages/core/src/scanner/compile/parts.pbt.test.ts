/**
 * Feature: scanner, Property 7: Input schema inference.
 * Feature: scanner, Property 8: Templates round-trip.
 * Feature: scanner, Property 9: Names.
 */

import { describe, expect, it } from 'vitest';
import { fc, test } from '@fast-check/vitest';
import { ScalarPropertySchema } from '../../manifest/json-schema-subset.js';
import { substitutePath } from '../../manifest/paths.js';
import type { ObservedField } from '../observation.js';
import { pageText } from '../test-support/observation-arbitrary.js';
import { VERBS } from '../vocabulary.js';
import { inferProperty } from './input-schema.js';
import { baseOutputName, basePropertyName, baseToolName, listPropertyName, uniquePropertyName, uniqueToolName } from './naming.js';
import { templatePath } from './templates.js';

const anyText = fc.oneof(pageText(false), pageText(true), fc.fullUnicodeString({ maxLength: 300 }));

const fieldArb: fc.Arbitrary<ObservedField> = fc.record({
  name: fc.string({ maxLength: 20 }),
  kind: fc.constantFrom<ObservedField['kind']>('input', 'select', 'textarea'),
  inputType: fc.constantFrom('text', 'email', 'url', 'number', 'range', 'date', 'search', 'tel'),
  label: anyText,
  required: fc.boolean(),
  maxLength: fc.option(fc.integer({ min: -5, max: 1000 }), { nil: undefined }),
  minLength: fc.option(fc.integer({ min: -5, max: 1000 }), { nil: undefined }),
  pattern: fc.option(fc.oneof(fc.string({ maxLength: 30 }), fc.constantFrom('[a-z]+', '(', '\\p{L}+', 'a'.repeat(300))), { nil: undefined }),
  min: fc.option(fc.oneof(fc.integer().map(String), fc.string({ maxLength: 5 })), { nil: undefined }),
  max: fc.option(fc.oneof(fc.integer().map(String), fc.string({ maxLength: 5 })), { nil: undefined }),
  step: fc.option(fc.constantFrom('1', 'any', '0.01', '', '2'), { nil: undefined }),
  placeholder: fc.option(anyText, { nil: undefined }),
  options: fc.array(fc.record({ value: fc.string({ maxLength: 250 }), text: anyText, selected: fc.boolean() }), { maxLength: 120 }),
  target: fc.constant(null)
});

describe('input schema regressions', () => {
  it('normalizes its own input: a label made only of a control character still yields a valid property', () => {
    // Found by Property 7 (seed -1724476184): the description was "\u0000." and failed validation.
    const field: ObservedField = { name: '', kind: 'input', inputType: 'text', label: '\u0000', required: false, options: [], target: null };
    const { property } = inferProperty(field);
    expect(ScalarPropertySchema.safeParse(property).success).toBe(true);
    expect(property.description).toBe('Unlabeled field.');
  });

  it('removes control characters from option texts in the description', () => {
    const field: ObservedField = {
      name: 's', kind: 'select', inputType: 'select', label: 'Pick', required: true, target: null,
      options: [{ value: 'A\u0007', text: 'Alpha\u0000', selected: false }]
    };
    const { property } = inferProperty(field);
    expect(ScalarPropertySchema.safeParse(property).success).toBe(true);
  });
});

describe('pbt input schema inference', () => {
  test.prop([fieldArb], { numRuns: 1000 })('pbt 7: every inferred property is a valid manifest property; selects become enums of their options', (field) => {
    const { property } = inferProperty(field);
    const parsed = ScalarPropertySchema.safeParse(property);
    expect(parsed.success, JSON.stringify(parsed.error?.issues?.slice(0, 2))).toBe(true);
    if (field.kind === 'select' && 'enum' in property && property.enum) {
      const values = [...new Set(field.options.map((option) => option.value).filter((value) => value !== ''))];
      expect(property.enum).toEqual(values);
    }
  });
});

const VALUE_CHARS = [...'abcXYZ019 -_./?&=%#+'];
const valueArb = fc.stringOf(fc.constantFrom(...VALUE_CHARS), { minLength: 1, maxLength: 12 });

describe('pbt address templates', () => {
  test.prop(
    [
      fc.array(fc.constantFrom('records', 'edit', 'v2', 'a-b', 'x_y', 'z.html'), { minLength: 1, maxLength: 3 }),
      fc.uniqueArray(valueArb, { minLength: 1, maxLength: 3 }),
      fc.boolean(),
      fc.constantFrom('PROBEID', 'Zqxjkv')
    ],
    { numRuns: 1000 }
  )('pbt 8: a template reproduces the address with the same values, or the address is dynamic', (segments, values, inQuery, probeId) => {
    const names = values.map((_value, i) => `input${i}`);
    const pathPart = `/${segments.join('/')}/${values.map(encodeURIComponent).join('/')}`;
    const address = inQuery ? `${pathPart}?first=${encodeURIComponent(values[0])}&keep=1` : pathPart;
    const attributable = new Map(values.map((value, i) => [value, names[i]]));

    const result = templatePath(address, attributable, new Set(), probeId);
    if (result.kind === 'dynamic') return;
    for (const placeholder of result.placeholders) expect(names).toContain(placeholder);
    const byName = Object.fromEntries(values.map((value, i) => [names[i], value]));
    expect(substitutePath(result.template, byName)).toBe(address);
    expect(result.template).not.toMatch(/PROBEID|Zqxjkv/i);
  });

  it('templates the legacy application addresses', () => {
    const attributable = new Map([['SeanceQwA', 'documentNumber'], ['SUSPENDED', 'newStatus']]);
    expect(templatePath('/records/SeanceQwA/change-status/confirm?newStatus=SUSPENDED', attributable, new Set(), 'Qw')).toEqual({
      kind: 'template',
      template: '/records/{documentNumber}/change-status/confirm?newStatus={newStatus}',
      placeholders: ['documentNumber', 'newStatus']
    });
  });

  it.each([
    ['/records/12345', 'a number'],
    ['/records/550e8400-e29b-41d4-a716-446655440000', 'a UUID'],
    ['/records/deadbeef01', 'a long hexadecimal string'],
    ['/records/SeanceQwB', 'an unmapped Probe value'],
    ['/records/ACTIVE', 'an ambiguous value']
  ])('treats %s as dynamic (%s)', (address) => {
    expect(templatePath(address, new Map(), new Set(['ACTIVE']), 'Qw').kind).toBe('dynamic');
  });

  it('keeps plain words', () => {
    expect(templatePath('/records/search', new Map(), new Set(), 'Qw')).toEqual({ kind: 'template', template: '/records/search', placeholders: [] });
  });
});

describe('pbt names', () => {
  test.prop([fc.array(anyText, { maxLength: 3 }), fc.constantFrom<'get' | 'post'>('get', 'post'), fc.constantFrom('/records/create', '/{id}/edit', '/', '/a/b/c/d/e/f/g')], { numRuns: 1000 })(
    'pbt 9a: tool names are snake_case, verb first, at most 64 characters, and unique',
    (candidates, method, template) => {
      const used = new Set<string>();
      for (let i = 0; i < 4; i++) {
        const name = uniqueToolName(baseToolName(candidates, method, template), used);
        expect(name).toMatch(/^[a-z][a-z0-9]*(_[a-z0-9]+)*$/);
        expect(name.length).toBeLessThanOrEqual(64);
        expect(VERBS.has(name.split('_')[0])).toBe(true);
        expect(used.has(name)).toBe(false);
        used.add(name);
      }
    }
  );

  test.prop([fc.array(fc.tuple(fc.string({ maxLength: 70 }), anyText), { minLength: 1, maxLength: 8 })], { numRuns: 1000 })(
    'pbt 9b: property names are valid identifiers and unique within a tool',
    (fields) => {
      const used = new Set<string>();
      fields.forEach(([name, label], index) => {
        const property = uniquePropertyName(basePropertyName(name, label, index), used);
        expect(property).toMatch(/^[A-Za-z][A-Za-z0-9]*$/);
        expect(property.length).toBeLessThanOrEqual(64);
        expect(used.has(property)).toBe(false);
        used.add(property);
        expect(baseOutputName(label, new Map())).toMatch(/^[A-Za-z][A-Za-z0-9]*$/);
      });
    }
  );

  it.each([
    [['Create Record', 'Create New Record'], 'post', 'create_record'],
    [['Search', 'Search Records'], 'post', 'search_records'],
    [['Continue', 'Change Record Status'], 'post', 'change_record_status'],
    [['Buscar', 'Consultar cédula'], 'post', 'consultar_cedula'],
    [['OK', 'Information'], 'post', 'submit_records_edit'],
    [['OK', 'Please view the list'], 'get', 'view_list'],
    [['OK', 'View'], 'get', 'view_records_edit']
  ])('names %j (%s) as %s', (candidates, method, expected) => {
    expect(baseToolName(candidates, method as 'get' | 'post', '/records/{id}/edit')).toBe(expected);
  });

  it.each([
    ['search_records', 'records'],
    ['change_record_status', 'rows'],
    ['list_address', 'rows'],
    ['view_items', 'items']
  ])('the list of %s is %s', (tool, expected) => {
    expect(listPropertyName(tool)).toBe(expected);
  });
});
