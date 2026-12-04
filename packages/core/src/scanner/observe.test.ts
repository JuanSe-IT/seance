import { describe, expect, it } from 'vitest';
import { isDestructiveForm } from './observe.js';
import type { RawField, RawForm } from './snapshot.js';

const field = (name: string): RawField => ({
  tag: 'input',
  type: 'text',
  name,
  id: '',
  label: 'Value',
  required: true,
  maxLength: null,
  minLength: null,
  pattern: null,
  min: null,
  max: null,
  step: null,
  placeholder: null,
  options: []
});

const form = (overrides: Partial<RawForm> = {}): RawForm => ({
  method: 'post',
  action: '/records/save',
  fields: [field('note')],
  hidden: 0,
  hiddenFields: [],
  submit: { text: 'Send', id: '' },
  heading: 'Message',
  ...overrides
});

describe('isDestructiveForm', () => {
  it('accepts a harmless form', () => {
    expect(isDestructiveForm(form())).toBe(false);
  });

  it.each<[string, Partial<RawForm>]>([
    ['submit text', { submit: { text: 'Eliminar registro', id: '' } }],
    ['heading', { heading: 'Sign out' }],
    ['action path', { action: '/records/5/delete' }],
    ['percent-encoded action path', { action: '/records/5/%64elete' }],
    ['field name in snake_case', { fields: [field('confirm_delete')] }],
    ['field name in camelCase', { fields: [field('purgeAll')] }],
    ['hidden field name', { hiddenFields: [{ name: 'logout', value: '1' }] }],
    ['hidden field value', { hiddenFields: [{ name: '_method', value: 'DELETE' }] }]
  ])('rejects a form that says so in its %s', (_where, overrides) => {
    expect(isDestructiveForm(form(overrides))).toBe(true);
  });

  it('does not read select option texts: a status list may name a deleted state', () => {
    const status = { ...field('status'), tag: 'select', type: 'select', options: [{ value: 'D', text: 'Deleted', selected: false }] };
    expect(isDestructiveForm(form({ fields: [status] }))).toBe(false);
  });

  it('survives a malformed percent escape in the action', () => {
    expect(isDestructiveForm(form({ action: '/records/%E0%A4%A' }))).toBe(false);
  });
});
