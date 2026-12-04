/**
 * Input schema inference: one scalar property per field, from the field's
 * attributes only. Nothing is guessed from the field's wording except a date
 * mask, which is explicit in the label or placeholder.
 */

import type { ScalarProperty } from '../../manifest/json-schema-subset.js';
import { LIMITS } from '../../manifest/limits.js';
import type { ObservedField } from '../observation.js';
import { anchoredPattern, dateMaskOf } from '../probe-values.js';
import { normalizeText } from '../text.js';

const MAX_QUOTED = 120;

export interface InferredProperty {
  property: ScalarProperty;
  /** True when the field had a `pattern` attribute that could not be used. */
  patternDropped: boolean;
}

/** Page text for a description: normalized (no control characters) and capped. */
function quote(raw: string): string {
  const text = normalizeText(raw, 2000);
  const chars = Array.from(text);
  return chars.length <= MAX_QUOTED ? text : `${chars.slice(0, MAX_QUOTED).join('')}...`;
}

function capDescription(text: string): string {
  const chars = Array.from(text);
  return chars.length <= LIMITS.maxDescriptionLength ? text : chars.slice(0, LIMITS.maxDescriptionLength).join('');
}

function nonNegativeInt(value: number | undefined): number | undefined {
  return value !== undefined && Number.isSafeInteger(value) && value >= 0 ? value : undefined;
}

function safeIntegerAttr(text: string | undefined): number | undefined {
  if (text === undefined || !/^-?\d+$/.test(text.trim())) return undefined;
  const value = Number(text);
  return Number.isSafeInteger(value) ? value : undefined;
}

/** The field's label, or a neutral fallback built from its name. */
export function fieldTitle(field: ObservedField): string {
  const label = normalizeText(field.label);
  if (label !== '') return label;
  const name = normalizeText(field.name);
  if (name !== '') return `Field "${quote(name)}"`;
  return 'Unlabeled field';
}

/** Infers the JSON Schema of one field. `extra` is appended to the description. */
export function inferProperty(field: ObservedField, extra = ''): InferredProperty {
  const title = quote(fieldTitle(field));
  const cleanExtra = normalizeText(extra);
  const suffix = cleanExtra === '' ? '' : ` ${cleanExtra}`;

  if (field.kind === 'select') {
    const seen = new Set<string>();
    const options = field.options.filter((option) => {
      if (option.value === '' || seen.has(option.value)) return false;
      seen.add(option.value);
      return true;
    });
    const usable = options.length >= 1 && options.length <= LIMITS.maxEnumValues &&
      options.every((option) => Array.from(option.value).length <= LIMITS.maxTextLength);
    const listed = options
      .slice(0, 20)
      .map((option) => {
        const value = quote(option.value);
        const text = quote(option.text);
        return text !== '' && text !== value ? `${value} (${text})` : value;
      })
      .join(', ');
    const description = capDescription(
      `${title}.${options.length > 0 ? ` One of: ${listed}${options.length > 20 ? ', ...' : ''}.` : ''}${suffix}`
    );
    return {
      property: usable
        ? { type: 'string', description, enum: options.map((option) => option.value) }
        : { type: 'string', description },
      patternDropped: false
    };
  }

  if (field.inputType === 'number' || field.inputType === 'range') {
    const step = field.step?.trim().toLowerCase();
    const integer = step === undefined || step === '' || /^\d+$/.test(step);
    let minimum = safeIntegerAttr(field.min);
    let maximum = safeIntegerAttr(field.max);
    if (minimum !== undefined && maximum !== undefined && minimum > maximum) {
      minimum = undefined;
      maximum = undefined;
    }
    const property: ScalarProperty = {
      type: integer ? 'integer' : 'number',
      description: capDescription(`${title}.${suffix}`),
      ...(minimum !== undefined ? { minimum } : {}),
      ...(maximum !== undefined ? { maximum } : {})
    };
    return { property, patternDropped: false };
  }

  let minLength = nonNegativeInt(field.minLength);
  let maxLength = nonNegativeInt(field.maxLength);
  if (minLength !== undefined && maxLength !== undefined && minLength > maxLength) {
    minLength = undefined;
    maxLength = undefined;
  }

  let pattern: string | undefined;
  let patternDropped = false;
  if (field.pattern !== undefined && field.pattern !== '') {
    const anchored = `^(?:${field.pattern})$`;
    if (anchoredPattern(field.pattern) !== null && anchored.length <= LIMITS.maxPatternLength) {
      pattern = anchored;
    } else {
      patternDropped = true;
    }
  }

  const mask = dateMaskOf(field);
  if (pattern === undefined && mask !== null && field.inputType !== 'date') pattern = mask.pattern;

  // A pattern must come with a bounded maxLength (manifest rule), so matching stays cheap.
  if (pattern !== undefined) {
    const cap = mask !== null && field.pattern === undefined ? mask.mask.length : LIMITS.maxPatternInputLength;
    maxLength = Math.min(maxLength ?? cap, cap, LIMITS.maxPatternInputLength);
    if (minLength !== undefined && minLength > maxLength) minLength = undefined;
  }

  const format =
    field.inputType === 'email' ? 'email' : field.inputType === 'url' ? 'uri' : field.inputType === 'date' ? 'date' : undefined;

  const maskNote = mask !== null && field.inputType !== 'date' ? ` Format: ${mask.mask}.` : '';
  const property: ScalarProperty = {
    type: 'string',
    description: capDescription(`${title}.${maskNote}${suffix}`),
    ...(minLength !== undefined ? { minLength } : {}),
    ...(maxLength !== undefined ? { maxLength } : {}),
    ...(pattern !== undefined ? { pattern } : {}),
    ...(format !== undefined ? { format } : {})
  };
  return { property, patternDropped };
}
