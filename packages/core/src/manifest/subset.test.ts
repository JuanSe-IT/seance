/**
 * One accepted and one rejected case per JSON Schema keyword, per target
 * strategy and per step action (the schemas are exercised directly).
 */

import { describe, expect, it } from 'vitest';
import { InputSchemaSchema, ScalarPropertySchema } from './json-schema-subset.js';
import { StepSchema } from './steps.js';
import { TargetSchema } from './target.js';

const ok = (schema: { safeParse: (value: unknown) => { success: boolean } }, value: unknown) =>
  expect(schema.safeParse(value).success).toBe(true);
const bad = (schema: { safeParse: (value: unknown) => { success: boolean } }, value: unknown) =>
  expect(schema.safeParse(value).success).toBe(false);

const d = 'a description';

describe('scalar property keywords', () => {
  it('string: minLength, maxLength, pattern, format, enum', () => {
    ok(ScalarPropertySchema, { type: 'string', description: d, minLength: 1, maxLength: 5 });
    bad(ScalarPropertySchema, { type: 'string', description: d, minLength: -1 });
    bad(ScalarPropertySchema, { type: 'string', description: d, maxLength: 1.5 });
    ok(ScalarPropertySchema, { type: 'string', description: d, pattern: '^[a-z]+$', maxLength: 20 });
    bad(ScalarPropertySchema, { type: 'string', description: d, pattern: '[', maxLength: 20 });
    bad(ScalarPropertySchema, { type: 'string', description: d, pattern: '^[a-z]+$' });
    bad(ScalarPropertySchema, { type: 'string', description: d, pattern: '^[a-z]+$', maxLength: 201 });
    bad(ScalarPropertySchema, { type: 'string', description: d, pattern: '(a+)+$', maxLength: 20 });
    ok(ScalarPropertySchema, { type: 'string', description: d, format: 'email' });
    bad(ScalarPropertySchema, { type: 'string', description: d, format: 'ipv4' });
    ok(ScalarPropertySchema, { type: 'string', description: d, enum: ['A', 'B'] });
    bad(ScalarPropertySchema, { type: 'string', description: d, enum: [] });
    bad(ScalarPropertySchema, { type: 'string', description: d, enum: [1] });
  });

  it.each(['integer', 'number'])('%s: minimum, maximum, enum', (type) => {
    ok(ScalarPropertySchema, { type, description: d, minimum: 0, maximum: 10 });
    bad(ScalarPropertySchema, { type, description: d, minimum: 10, maximum: 0 });
    bad(ScalarPropertySchema, { type, description: d, minimum: 0.5 });
    ok(ScalarPropertySchema, { type, description: d, enum: [1, 2, 3] });
    bad(ScalarPropertySchema, { type, description: d, enum: [1, 1] });
    bad(ScalarPropertySchema, { type, description: d, minLength: 1 });
  });

  it('boolean: only a description is allowed', () => {
    ok(ScalarPropertySchema, { type: 'boolean', description: d });
    bad(ScalarPropertySchema, { type: 'boolean', description: d, enum: [true] });
  });

  it('every property needs a description and a known type', () => {
    bad(ScalarPropertySchema, { type: 'string' });
    bad(ScalarPropertySchema, { type: 'object', description: d });
    bad(ScalarPropertySchema, { type: 'array', description: d });
  });

  it('input schemas allow at most 30 properties and no nesting', () => {
    const properties = (count: number) =>
      Object.fromEntries(Array.from({ length: count }, (_unused, i) => [`p${i}`, { type: 'string', description: d }]));
    ok(InputSchemaSchema, { type: 'object', properties: properties(30), additionalProperties: false });
    bad(InputSchemaSchema, { type: 'object', properties: properties(31), additionalProperties: false });
    bad(InputSchemaSchema, {
      type: 'object',
      properties: { nested: { type: 'object', description: d } },
      additionalProperties: false
    });
  });
});

describe('target strategies', () => {
  it('role', () => {
    ok(TargetSchema, { strategy: 'role', role: 'button', name: 'Save', exact: true });
    bad(TargetSchema, { strategy: 'role', role: 'banner' });
    bad(TargetSchema, { strategy: 'role' });
  });
  it('label', () => {
    ok(TargetSchema, { strategy: 'label', value: 'Name', exact: false });
    bad(TargetSchema, { strategy: 'label', value: '' });
  });
  it('text', () => {
    ok(TargetSchema, { strategy: 'text', value: 'Welcome' });
    bad(TargetSchema, { strategy: 'text', value: 'x'.repeat(201) });
  });
  it('css', () => {
    ok(TargetSchema, { strategy: 'css', value: 'form > input' });
    bad(TargetSchema, { strategy: 'css', value: 'a', exact: true });
    bad(TargetSchema, { strategy: 'xpath', value: '//a' });
  });
});

describe('step actions', () => {
  const target = { strategy: 'label', value: 'Name' };

  it('goto', () => {
    ok(StepSchema, { action: 'goto', path: '/a/{id}' });
    bad(StepSchema, { action: 'goto', path: 'http://x.example' });
  });
  it('fill', () => {
    ok(StepSchema, { action: 'fill', target, param: 'name' });
    bad(StepSchema, { action: 'fill', target });
  });
  it('select', () => {
    ok(StepSchema, { action: 'select', target, param: 'status' });
    bad(StepSchema, { action: 'select', param: 'status' });
  });
  it('click', () => {
    ok(StepSchema, { action: 'click', target });
    bad(StepSchema, { action: 'click', target, extra: 1 });
  });
  it('waitForUrl', () => {
    ok(StepSchema, { action: 'waitForUrl', path: '/done?x={y}' });
    bad(StepSchema, { action: 'waitForUrl', path: '/../etc' });
  });
  it('waitForVisible', () => {
    ok(StepSchema, { action: 'waitForVisible', target });
    bad(StepSchema, { action: 'waitForVisible', path: '/x' });
  });
  it('extractFields', () => {
    ok(StepSchema, { action: 'extractFields', target, fields: [{ label: 'Name', into: 'name' }] });
    bad(StepSchema, { action: 'extractFields', target, fields: [] });
  });
  it('extractTable', () => {
    ok(StepSchema, {
      action: 'extractTable',
      target,
      into: 'rows',
      columns: [{ header: 'Name', into: 'name' }],
      onMissing: 'empty'
    });
    bad(StepSchema, { action: 'extractTable', target, into: 'rows', columns: [] });
    bad(StepSchema, {
      action: 'extractTable',
      target,
      into: 'rows',
      columns: [{ header: 'Name', into: 'name' }],
      onMissing: 'ignore'
    });
  });
  it('rejects an unknown action', () => {
    bad(StepSchema, { action: 'evaluate', code: 'alert(1)' });
  });
});
