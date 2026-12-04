import { describe, expect, it } from 'vitest';
import { fc, test } from '@fast-check/vitest';
import { camelCase, cssEscapeIdentifier, cssString, normalizeText, redactPath, stripLabelDecorations, words } from './text.js';

describe('normalizeText', () => {
  it('collapses whitespace and removes control and invisible characters', () => {
    expect(normalizeText('  Full\n\tName\u0000\u200B  ')).toBe('Full Name');
    expect(normalizeText('a\u202Eb')).toBe('ab');
  });

  it('caps by characters, not code units', () => {
    expect(Array.from(normalizeText('😀'.repeat(300), 10))).toHaveLength(10);
  });

  test.prop([fc.fullUnicodeString({ maxLength: 400 })], { numRuns: 300 })('never returns control characters or more than 200 characters', (text) => {
    const result = normalizeText(text);
    expect(Array.from(result).length).toBeLessThanOrEqual(200);
    // eslint-disable-next-line no-control-regex
    expect(result).not.toMatch(/[\u0000-\u001F\u007F-\u009F]/u);
    expect(result).toBe(result.trim());
  });
});

describe('labels and words', () => {
  it('strips label decorations', () => {
    expect(stripLabelDecorations('Document Number: *')).toBe('Document Number');
    expect(stripLabelDecorations('* Name:')).toBe('Name');
  });

  it('reduces text to ASCII words', () => {
    expect(words('Bogotá D.C. — Número 1')).toEqual(['bogota', 'd', 'c', 'numero', '1']);
  });

  it.each([
    ['Document Number', 'documentNumber'],
    ['Birth Date (dd/mm/yyyy)', 'birthDateDdMmYyyy'],
    ['Número de cédula', 'numeroDeCedula'],
    ['2nd address', 'ndAddress'],
    ['¿?', '']
  ])('camelCase(%j) is %j', (text, expected) => {
    expect(camelCase(text)).toBe(expected);
  });
});

describe('CSS escaping', () => {
  it.each([
    ['documentNumber', 'documentNumber'],
    ['1abc', '\\31 abc'],
    ['-1a', '-\\31 a'],
    ['-', '\\-'],
    ['a.b#c', 'a\\.b\\#c'],
    ['x"]{}', 'x\\"\\]\\{\\}'],
    ['ñandú', 'ñandú']
  ])('escapes identifier %j', (value, expected) => {
    expect(cssEscapeIdentifier(value)).toBe(expected);
  });

  it('quotes attribute values', () => {
    expect(cssString('a"b\\c')).toBe('"a\\"b\\\\c"');
    expect(cssString('line\nbreak')).toBe('"line\\a break"');
  });

  test.prop([fc.fullUnicodeString({ maxLength: 40 })], { numRuns: 500 })('an escaped identifier has no unescaped selector syntax', (value) => {
    const escaped = cssEscapeIdentifier(value);
    const withoutEscapes = escaped.replace(/\\[0-9a-f]+ /g, '').replace(/\\./gu, '');
    // CSS whitespace is only space, tab, newline, carriage return and form feed; code points
    // from U+0080 up (including U+00A0) are valid identifier characters and need no escape.
    expect(withoutEscapes).not.toMatch(/[ \t\n\r\f.#\[\]()"'>+~,:;{}=*^$|!@%&/\\]/u);
  });

  it('leaves non-ASCII spaces unescaped, as CSS allows', () => {
    expect(cssEscapeIdentifier('a\u00a0b')).toBe('a\u00a0b');
  });
});

describe('redactPath', () => {
  it('hides every segment and query value that contains the Probe ID', () => {
    expect(redactPath('/records/SeanceAbcdefA/change-status?newStatus=X&who=seanceabcdefb', 'Abcdef')).toBe(
      '/records/{probe}/change-status?newStatus=X&who={probe}'
    );
  });

  it('leaves other paths unchanged', () => {
    expect(redactPath('/records/search', 'Abcdef')).toBe('/records/search');
  });
});
