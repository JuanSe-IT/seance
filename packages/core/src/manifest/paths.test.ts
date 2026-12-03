import { describe, expect, it } from 'vitest';
import { PathSubstitutionError } from './errors.js';
import { checkPathTemplate, extractPlaceholders, substitutePath } from './paths.js';

describe('path templates', () => {
  it.each([
    '/records/create',
    '/records/{documentNumber}',
    '/records/{documentNumber}/change-status/confirm?newStatus={newStatus}',
    '/a/b.c_d~e-f?x=1&y=2'
  ])('accepts %s', (path) => {
    expect(checkPathTemplate(path)).toBeNull();
  });

  it.each([
    ['no leading slash', 'records'],
    ['scheme', 'http://evil.example/x'],
    ['protocol-relative', '//evil.example/x'],
    ['backslash', '/a\\b'],
    ['dot segment', '/a/../b'],
    ['single dot segment', '/a/./b'],
    ['whitespace', '/a b'],
    ['control character', '/a\u0000b'],
    ['encoded dot', '/%2e%2e/x'],
    ['encoded slash', '/a%2Fb'],
    ['encoded backslash', '/a%5Cb'],
    ['bad percent-encoding', '/a%zz'],
    ['unclosed placeholder', '/a/{x'],
    ['placeholder with digit start', '/a/{1x}'],
    ['empty placeholder', '/a/{}'],
    ['fragment', '/a#b'],
    ['quote', '/a"b']
  ])('rejects %s', (_label, path) => {
    expect(checkPathTemplate(path)).not.toBeNull();
  });

  it('rejects paths over the length cap', () => {
    expect(checkPathTemplate('/' + 'a'.repeat(400))).not.toBeNull();
  });
});

describe('extractPlaceholders', () => {
  it('returns distinct names in order of first appearance', () => {
    expect(extractPlaceholders('/a/{x}/{y}?q={x}')).toEqual(['x', 'y']);
  });

  it('returns an empty list when there are none', () => {
    expect(extractPlaceholders('/records/create')).toEqual([]);
  });
});

describe('substitutePath', () => {
  it('percent-encodes values so they cannot add segments or parameters', () => {
    expect(substitutePath('/records/{id}', { id: 'a/b?c=d&e#f' })).toBe(
      '/records/a%2Fb%3Fc%3Dd%26e%23f'
    );
  });

  it('keeps ordinary values readable', () => {
    expect(substitutePath('/records/{id}/x?s={status}', { id: 'DOC-001', status: 'ACTIVE' })).toBe(
      '/records/DOC-001/x?s=ACTIVE'
    );
  });

  it('accepts numbers and booleans', () => {
    expect(substitutePath('/p/{n}/{b}', { n: 5, b: true })).toBe('/p/5/true');
  });

  it.each(['.', '..'])('rejects the value %j, which a browser would resolve as a dot segment', (value) => {
    expect(() => substitutePath('/records/{id}', { id: value })).toThrowError(PathSubstitutionError);
    try {
      substitutePath('/records/{id}', { id: value });
    } catch (error) {
      expect((error as PathSubstitutionError).code).toBe('DOT_SEGMENT');
    }
  });

  it('treats an encoded dot in a value as literal text', () => {
    expect(substitutePath('/records/{id}', { id: '%2e%2e' })).toBe('/records/%252e%252e');
  });

  it('rejects missing and empty values', () => {
    expect(() => substitutePath('/records/{id}', {})).toThrow(/no value/);
    expect(() => substitutePath('/records/{id}', { id: '' })).toThrow(/empty value/);
  });

  it('rejects an invalid template', () => {
    expect(() => substitutePath('//evil.example/{id}', { id: 'x' })).toThrowError(PathSubstitutionError);
  });
});
