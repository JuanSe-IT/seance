/**
 * Static safety check for `pattern` keywords.
 *
 * The runtime matches patterns against caller input with JavaScript's
 * backtracking engine. Nested quantifiers such as `(a+)+$` take exponential
 * time on short inputs and would block the event loop. The check rejects the
 * constructs that cause super-linear backtracking, and the schema requires a
 * `maxLength` of at most 200 next to every pattern, so the remaining cost is
 * bounded by the input length.
 *
 * Rejected:
 * - a quantified group (`*`, `+`, `{n,}`, `{n,m}` with m > 1) whose body contains a quantifier or `|`;
 * - backreferences (`\1`, `\k<name>`);
 * - more than two variable quantifiers (`?`, `*`, `+`, `{n,}`, or `{n,m}` with m > n) in one
 *   pattern. Each variable quantifier over overlapping characters multiplies the ways a failing
 *   input can be split: k unbounded ones cost about n^k steps (k = 3 already reaches millions at
 *   200 characters, found by the property test with `a*[^x]*\w{2}\w*`), and k short ranges cost
 *   about r^k (`\w{0,10}` seven times, then `!`, takes seconds; fifteen times never finishes).
 *   Every variable quantifier counts toward one cap, whatever its range, so neither kind of chain
 *   can grow. Fixed counts (`{n}`) do not vary and are not counted.
 */

export type PatternProblem = 'nested-quantifier' | 'backreference' | 'too-many-quantifiers' | 'unbalanced';

/** At most this many variable quantifiers per pattern. */
export const MAX_VARIABLE_QUANTIFIERS = 2;

interface Group {
  /** The group body contains a quantifier or an alternation. */
  risky: boolean;
}

/**
 * Reads a `{...}` quantifier at `index`; returns its length, whether it repeats more than once,
 * and whether its count varies (m > n, or no upper bound).
 */
function braceQuantifier(pattern: string, index: number): { length: number; repeats: boolean; variable: boolean } | null {
  const match = /^\{(\d+)(,(\d*))?\}/.exec(pattern.slice(index));
  if (!match) return null;
  const min = Number(match[1]);
  const hasComma = match[2] !== undefined;
  const max = !hasComma ? min : match[3] === '' ? Number.POSITIVE_INFINITY : Number(match[3]);
  return { length: match[0].length, repeats: max > 1, variable: max > min };
}

/** Returns the first problem found, or null when the pattern is safe to match. */
export function patternProblem(pattern: string): PatternProblem | null {
  const stack: Group[] = [{ risky: false }];
  let variable = 0;
  let inClass = false;
  /** True when the last thing read can take a quantifier, and whether it was a risky group. */
  let previous: { quantifiable: boolean; riskyGroup: boolean } = { quantifiable: false, riskyGroup: false };

  for (let i = 0; i < pattern.length; i++) {
    const char = pattern[i];

    if (char === '\\') {
      const next = pattern[i + 1] ?? '';
      if (/[1-9]/.test(next) || next === 'k') return 'backreference';
      i++;
      if (!inClass) previous = { quantifiable: true, riskyGroup: false };
      continue;
    }
    if (inClass) {
      if (char === ']') {
        inClass = false;
        previous = { quantifiable: true, riskyGroup: false };
      }
      continue;
    }

    switch (char) {
      case '[':
        inClass = true;
        if (pattern[i + 1] === '^') i++;
        if (pattern[i + 1] === ']') i++;
        break;
      case '(': {
        stack.push({ risky: false });
        if (pattern[i + 1] === '?') {
          // (?: (?= (?! (?<= (?<! (?<name>
          const named = /^\?<([A-Za-z_][A-Za-z0-9_]*)>/.exec(pattern.slice(i + 1));
          i += named ? named[0].length : pattern[i + 2] === '<' ? 3 : 2;
        }
        previous = { quantifiable: false, riskyGroup: false };
        break;
      }
      case ')': {
        if (stack.length === 1) return 'unbalanced';
        const group = stack.pop()!;
        if (group.risky) stack[stack.length - 1].risky = true;
        previous = { quantifiable: true, riskyGroup: group.risky };
        break;
      }
      case '|':
        stack[stack.length - 1].risky = true;
        previous = { quantifiable: false, riskyGroup: false };
        break;
      case '*':
      case '+':
      case '?':
      case '{': {
        let repeats: boolean;
        let isVariable: boolean;
        let length = 1;
        if (char === '{') {
          const brace = braceQuantifier(pattern, i);
          if (!brace) {
            previous = { quantifiable: true, riskyGroup: false };
            break;
          }
          ({ repeats, variable: isVariable, length } = brace);
        } else {
          repeats = char !== '?';
          isVariable = true;
        }
        if (!previous.quantifiable) {
          i += length - 1;
          break;
        }
        if (repeats && previous.riskyGroup) return 'nested-quantifier';
        if (isVariable && ++variable > MAX_VARIABLE_QUANTIFIERS) return 'too-many-quantifiers';
        stack[stack.length - 1].risky = true;
        i += length - 1;
        if (pattern[i + 1] === '?') i++; // lazy modifier
        previous = { quantifiable: false, riskyGroup: false };
        break;
      }
      default:
        previous = { quantifiable: true, riskyGroup: false };
    }
  }
  if (stack.length !== 1 || inClass) return 'unbalanced';
  return null;
}
