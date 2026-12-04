/**
 * Pattern safety: the static check rejects constructs that make backtracking
 * explode, and every pattern it accepts matches adversarial input quickly.
 */

import { describe, expect, it } from 'vitest';
import { fc, test } from '@fast-check/vitest';
import { patternProblem } from './pattern-safety.js';
import { DATE_MASKS } from '../scanner/probe-values.js';

describe('pattern safety examples', () => {
  it.each([
    ['(a+)+$', 'nested-quantifier'],
    ['^(a|aa)+$', 'nested-quantifier'],
    ['(a*)*', 'nested-quantifier'],
    ['((ab)*c)+', 'nested-quantifier'],
    ['(\\d+){2,}', 'nested-quantifier'],
    ['(?:x+y?)*', 'nested-quantifier'],
    ['(?<w>a+)+', 'nested-quantifier'],
    ['(a)\\1', 'backreference'],
    ['(?<x>a)\\k<x>', 'backreference'],
    ['a*b*c*d*', 'too-many-quantifiers'],
    // Found by the timing property below: three adjacent overlapping quantifiers backtrack in cubic time.
    ['a*[^x]*\\w{2}\\w*', 'too-many-quantifiers'],
    ['\\w{1,50}\\w{1,50}\\w{1,50}', 'too-many-quantifiers'],
    // Short ranges multiply too: seven `\w{0,10}` then `!` take seconds on 70 characters.
    [`^${'\\w{0,10}'.repeat(7)}!$`, 'too-many-quantifiers'],
    ['^\\d{1,10}-\\d{1,10}-\\d{1,10}$', 'too-many-quantifiers'],
    ['a?b?c?', 'too-many-quantifiers'],
    ['(a', 'unbalanced'],
    ['a)', 'unbalanced'],
    ['[abc', 'unbalanced']
  ])('rejects %s (%s)', (pattern, problem) => {
    expect(patternProblem(pattern)).toBe(problem);
  });

  it.each([
    '^[A-Za-z0-9-]+$',
    "^[\\p{L} '’-]+$",
    '^\\d{2}/\\d{2}/\\d{4}$',
    '^(?:[a-z]+)$',
    '^(ab){3}$',
    '^(a|b)?c+$',
    '^[(+*)]+$',
    '\\(\\d+\\)',
    '^\\d{3}-\\d{4}$',
    'x{2,5}y*',
    '^\\d{1,10}-\\d{1,10}$',
    '^\\d{3}\\.\\d{3}\\.\\d{3}-\\d{2}$',
    '^[^@]+@[^@]+$',
    '(?:a|b)'
  ])('accepts %s', (pattern) => {
    expect(patternProblem(pattern)).toBeNull();
  });

  it('accepts every date mask pattern the scanner writes', () => {
    for (const { pattern } of DATE_MASKS) expect(patternProblem(pattern), pattern).toBeNull();
  });
});

const atom = fc.constantFrom('a', 'b', '\\d', '[a-z]', '.', '\\w', '[^x]');
const quantifier = fc.constantFrom('', '', '*', '+', '?', '{2}', '{1,3}', '{0,10}', '{2,}');
/** Quantifiers whose repeat count varies; each one counts toward the cap. */
const variableQuantifier = fc.constantFrom('*', '+', '?', '{1,3}', '{0,10}', '{2,}', '*?', '{0,10}?');

/** Small random regular expressions built from atoms, groups, alternations and quantifiers. */
const patternArb: fc.Arbitrary<string> = fc.letrec((tie) => ({
  term: fc.oneof(
    { depthSize: 'small', withCrossShrink: true },
    fc.tuple(atom, quantifier).map(([a, q]) => a + q),
    fc.tuple(tie('alt'), quantifier, fc.boolean()).map(([body, q, capture]) => `(${capture ? '' : '?:'}${body})${q}`)
  ),
  seq: fc.array(tie('term') as fc.Arbitrary<string>, { minLength: 1, maxLength: 4 }).map((terms) => terms.join('')),
  alt: fc.array(tie('seq') as fc.Arbitrary<string>, { minLength: 1, maxLength: 2 }).map((parts) => parts.join('|'))
})).alt as fc.Arbitrary<string>;

describe('pbt pattern safety', () => {
  // Inputs of the maximum allowed length that almost match: the worst case for backtracking.
  const ADVERSARIAL_UNITS = ['a', 'b', 'ab', '1', '1a', 'x', '_', ' '];
  const adversarial = (unit: string) => `${unit.repeat(Math.ceil(199 / unit.length)).slice(0, 199)}!`;

  /** Best of three runs, so a busy machine does not cause a false alarm. */
  const bestTime = (regex: RegExp, input: string) =>
    Math.min(
      ...[0, 1, 2].map(() => {
        const started = performance.now();
        regex.test(input);
        return performance.now() - started;
      })
    );

  test.prop([patternArb], { numRuns: 400 })(
    'every accepted pattern matches 200-character adversarial inputs quickly',
    (body) => {
      fc.pre(patternProblem(body) === null);
      const regex = new RegExp(`^(?:${body})$`, 'u');
      for (const unit of ADVERSARIAL_UNITS) {
        expect(bestTime(regex, adversarial(unit)), `${body} on "${unit}"`).toBeLessThan(50);
      }
    }
  );

  test.prop([fc.array(fc.tuple(atom, variableQuantifier), { minLength: 3, maxLength: 15 }), fc.constantFrom('', '!', '$')], {
    numRuns: 400
  })('a chain of three or more variable quantifiers is always rejected, whatever their ranges', (terms, tail) => {
    const pattern = `^${terms.map(([a, q]) => a + q).join('')}${tail}`;
    expect(patternProblem(pattern)).toBe('too-many-quantifiers');
  });

  test.prop([patternArb], { numRuns: 400 })('a repeated group that contains a quantifier is always rejected', (body) => {
    // `(?:`, `(?=`, `(?<name>` start with `?` but are not quantifiers; remove them before looking.
    const quantifiers = body.replace(/\(\?(?:<[A-Za-z_][A-Za-z0-9_]*>|<?[:=!])/g, '(');
    fc.pre(/[*+?{]/.test(quantifiers) && patternProblem(`(${body})`) === null);
    expect(patternProblem(`(${body})+`)).toBe('nested-quantifier');
  });
});
