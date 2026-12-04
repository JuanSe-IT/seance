/**
 * Synthetic values typed or selected during a Submission. Pure and deterministic.
 *
 * Text values are letters only and contain the Probe ID, so they pass name
 * fields that reject digits and can be recognized later in page addresses.
 */

import { patternProblem } from '../manifest/pattern-safety.js';
import type { ObservedField } from './observation.js';

export type ProbeValue = { ok: true; value: string } | { ok: false; reason: 'pattern' | 'bounds' };

/** Letters-only suffix for the n-th text field of a Scan: A, B, ..., Z, BA, BB, ... */
export function letterSuffix(index: number): string {
  let n = index;
  let result = '';
  do {
    result = String.fromCharCode(65 + (n % 26)) + result;
    n = Math.floor(n / 26);
  } while (n > 0);
  return result;
}

/** Recognized date masks in labels and placeholders, with the pattern they imply. */
export const DATE_MASKS: readonly { mask: string; pattern: string; sample: string }[] = [
  { mask: 'dd/mm/yyyy', pattern: '^\\d{2}/\\d{2}/\\d{4}$', sample: '01/01/2000' },
  { mask: 'mm/dd/yyyy', pattern: '^\\d{2}/\\d{2}/\\d{4}$', sample: '01/01/2000' },
  { mask: 'dd-mm-yyyy', pattern: '^\\d{2}-\\d{2}-\\d{4}$', sample: '01-01-2000' },
  { mask: 'yyyy-mm-dd', pattern: '^\\d{4}-\\d{2}-\\d{2}$', sample: '2000-01-01' },
  { mask: 'dd.mm.yyyy', pattern: '^\\d{2}\\.\\d{2}\\.\\d{4}$', sample: '01.01.2000' },
  { mask: 'yyyy/mm/dd', pattern: '^\\d{4}/\\d{2}/\\d{2}$', sample: '2000/01/01' }
];

/** The date mask named by a field's label or placeholder, if any. */
export function dateMaskOf(field: Pick<ObservedField, 'label' | 'placeholder'>): (typeof DATE_MASKS)[number] | null {
  const text = `${field.label} ${field.placeholder ?? ''}`.toLowerCase().replace(/aaaa/g, 'yyyy');
  return DATE_MASKS.find((entry) => text.includes(entry.mask)) ?? null;
}

/**
 * Converts an HTML `pattern` attribute into an anchored Unicode regular expression, or null when
 * it does not compile or could take super-linear time to match (page patterns are untrusted).
 */
export function anchoredPattern(htmlPattern: string): RegExp | null {
  if (htmlPattern.length > 200 || patternProblem(htmlPattern) !== null) return null;
  try {
    return new RegExp(`^(?:${htmlPattern})$`, 'u');
  } catch {
    return null;
  }
}

function fitLength(token: string, field: ObservedField): string | null {
  const min = field.minLength ?? 0;
  const max = field.maxLength ?? Number.POSITIVE_INFINITY;
  if (min > max || max < 1) return null;
  let value = token;
  while (value.length < min) value += 'x';
  if (value.length > max) value = value.slice(0, max);
  return value;
}

function numberValue(field: ObservedField): string | null {
  const min = field.min !== undefined ? Number(field.min) : undefined;
  const max = field.max !== undefined ? Number(field.max) : undefined;
  let value = min !== undefined && Number.isFinite(min) ? Math.ceil(min) : 1;
  if (max !== undefined && Number.isFinite(max) && value > max) value = Math.floor(max);
  if (min !== undefined && Number.isFinite(min) && value < min) return null;
  return String(value);
}

/**
 * Chooses the option for a select: the first non-empty option that is not
 * preselected and not already used by another field of the same Submission,
 * otherwise the first non-empty option.
 */
export function chooseOption(field: ObservedField, usedInSubmission: ReadonlySet<string>): string | null {
  const values = field.options.map((option) => option.value).filter((value) => value !== '');
  if (values.length === 0) return null;
  const preselected = new Set(field.options.filter((option) => option.selected).map((option) => option.value));
  return (
    values.find((value) => !preselected.has(value) && !usedInSubmission.has(value)) ??
    values.find((value) => !usedInSubmission.has(value)) ??
    values[0]
  );
}

/**
 * The value for one field.
 * @param textIndex index of this text field among all text fields of the Scan (makes tokens unique)
 */
export function probeValue(
  field: ObservedField,
  probeId: string,
  textIndex: number,
  usedInSubmission: ReadonlySet<string>
): ProbeValue {
  if (field.kind === 'select') {
    const value = chooseOption(field, usedInSubmission);
    return value === null ? { ok: false, reason: 'bounds' } : { ok: true, value };
  }

  let candidates: string[];
  const mask = dateMaskOf(field);
  switch (field.inputType) {
    case 'email':
      candidates = [`seance.${probeId.toLowerCase()}@example.org`];
      break;
    case 'url':
      candidates = [`https://example.org/${probeId.toLowerCase()}`];
      break;
    case 'number':
    case 'range': {
      const value = numberValue(field);
      return value === null ? { ok: false, reason: 'bounds' } : { ok: true, value };
    }
    case 'date':
      candidates = [field.min ?? '2000-01-01'];
      break;
    default: {
      const token = `Seance${probeId}${letterSuffix(textIndex)}`;
      candidates = mask ? [mask.sample] : [token, token.toLowerCase(), '12345', 'A1'];
    }
  }

  const pattern = field.pattern !== undefined ? anchoredPattern(field.pattern) : null;
  for (const candidate of candidates) {
    const fitted = fitLength(candidate, field);
    if (fitted === null) return { ok: false, reason: 'bounds' };
    if (pattern === null || pattern.test(fitted)) return { ok: true, value: fitted };
  }
  return { ok: false, reason: 'pattern' };
}
