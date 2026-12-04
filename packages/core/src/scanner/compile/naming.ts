/**
 * Deterministic names. No language model: tool names come from the page's
 * own words, reduced to ASCII snake_case, verb first.
 */

import { camelCase, words } from '../text.js';
import { READ_VERBS, STOP_WORDS, VERBS } from '../vocabulary.js';

const MAX_TOOL_NAME = 64;
const MAX_WORDS = 5;
const MAX_PROPERTY_NAME = 64;
const PROPERTY_NAME = /^[A-Za-z][A-Za-z0-9]*$/;

function contentWords(text: string): string[] {
  return words(text).filter((word) => !STOP_WORDS.has(word));
}

/** Joins words with `_`, keeping whole words within the length limit. */
function joinWithin(parts: readonly string[], limit: number): string {
  let result = '';
  for (const part of parts) {
    const next = result === '' ? part : `${result}_${part}`;
    if (next.length > limit) break;
    result = next;
  }
  return result;
}

/** Path words of a template, without placeholders, query and words already in `skip`. */
export function pathWords(template: string, skip: ReadonlySet<string> = new Set()): string[] {
  const pathname = template.split('?')[0].replace(/\{[^}]*\}/g, ' ');
  return words(pathname).filter((word) => !STOP_WORDS.has(word) && !skip.has(word) && /[a-z]/.test(word));
}

/**
 * Tool name: the first candidate text whose first content word is a known verb
 * and that has at least two content words; otherwise a verb plus path words.
 */
export function baseToolName(candidates: readonly string[], method: 'get' | 'post', template: string): string {
  for (const text of candidates) {
    const parts = contentWords(text);
    if (parts.length >= 2 && VERBS.has(parts[0])) {
      return joinWithin(parts.slice(0, MAX_WORDS), MAX_TOOL_NAME);
    }
  }
  const verb =
    candidates.flatMap(contentWords).find((word) => VERBS.has(word)) ?? (method === 'get' ? 'query' : 'submit');
  const objects = pathWords(template, new Set([verb]));
  const parts = [verb, ...(objects.length > 0 ? objects : ['form'])].slice(0, MAX_WORDS);
  return joinWithin(parts, MAX_TOOL_NAME);
}

/** Adds `_2`, `_3`, ... until the name is unused; keeps it within 64 characters. */
export function uniqueToolName(base: string, used: ReadonlySet<string>): string {
  if (!used.has(base)) return base;
  for (let n = 2; ; n++) {
    const suffix = `_${n}`;
    const head = base.length + suffix.length > MAX_TOOL_NAME
      ? base.slice(0, MAX_TOOL_NAME - suffix.length).replace(/_+$/, '')
      : base;
    const candidate = `${head}${suffix}`;
    if (!used.has(candidate)) return candidate;
  }
}

/** A tool is mutating unless its form uses GET or its name starts with a read verb. */
export function guessMutating(name: string, method: 'get' | 'post'): boolean {
  if (method === 'get') return false;
  return !READ_VERBS.has(name.split('_')[0]);
}

/** A valid property name from a field `name`, else its label, else `field<n>`. */
export function basePropertyName(fieldName: string, label: string, position: number): string {
  if (PROPERTY_NAME.test(fieldName) && fieldName.length <= MAX_PROPERTY_NAME) return fieldName;
  const fromLabel = camelCase(label).slice(0, MAX_PROPERTY_NAME);
  if (PROPERTY_NAME.test(fromLabel)) return fromLabel;
  const fromName = camelCase(fieldName).slice(0, MAX_PROPERTY_NAME);
  if (PROPERTY_NAME.test(fromName)) return fromName;
  return `field${position + 1}`;
}

/** Adds `2`, `3`, ... until the property name is unused. */
export function uniquePropertyName(base: string, used: ReadonlySet<string>): string {
  if (!used.has(base)) return base;
  for (let n = 2; ; n++) {
    const suffix = String(n);
    const candidate = `${base.slice(0, MAX_PROPERTY_NAME - suffix.length)}${suffix}`;
    if (!used.has(candidate)) return candidate;
  }
}

/** Key used to match a result label with an input label anywhere in the Scan. */
export function labelKey(label: string): string {
  return words(label).join(' ');
}

/** Output property name: the input name with the same label, else the label in camel case, else `value`. */
export function baseOutputName(label: string, inputsByLabel: ReadonlyMap<string, string>): string {
  const reused = inputsByLabel.get(labelKey(label));
  if (reused !== undefined) return reused;
  const fromLabel = camelCase(label).slice(0, MAX_PROPERTY_NAME);
  return PROPERTY_NAME.test(fromLabel) ? fromLabel : 'value';
}

/** Name of the list output of a row table: the plural last word of the tool name, else `rows`. */
export function listPropertyName(toolName: string): string {
  const last = toolName.split('_').pop() ?? '';
  const plural = last.length > 2 && last.endsWith('s') && !/(ss|us|is)$/.test(last) && /^[a-z][a-z0-9]*$/.test(last);
  return plural ? last : 'rows';
}
