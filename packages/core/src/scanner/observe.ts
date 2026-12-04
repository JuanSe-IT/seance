/**
 * Turns a raw snapshot of a live page into observed forms, headings and tables,
 * each with a locator verified to match exactly one element.
 */

import type { Page } from 'playwright';
import type { Target } from '../manifest/target.js';
import { buttonCandidates, fieldCandidates, firstUnique, headingCandidates, tableCandidates } from './locators.js';
import { FILLABLE_INPUT_TYPES } from './observation.js';
import type { FieldKind, ObservedField, ObservedForm, ObservedTable } from './observation.js';
import type { RawField, RawForm, RawSnapshot } from './snapshot.js';
import { normalizeText, stripLabelDecorations, words } from './text.js';
import { containsDestructive } from './vocabulary.js';

/** Page text usable as a label or locator: normalized, and '' when longer than 200 characters. */
export function pageText(raw: string): string {
  const text = normalizeText(raw, 2000);
  return Array.from(text).length > 200 ? '' : text;
}

/** A table label as the runtime compares it: normalized, one trailing colon removed. */
export function tableLabel(raw: string): string {
  return pageText(raw).replace(/\s*:\s*$/u, '');
}

function kindOf(field: RawField): FieldKind {
  return field.tag === 'select' ? 'select' : field.tag === 'textarea' ? 'textarea' : 'input';
}

export function isFillableRaw(field: RawField): boolean {
  return field.tag === 'select' || field.tag === 'textarea' || FILLABLE_INPUT_TYPES.has(field.type);
}

/** A form whose only purpose is to confirm: no field a person fills in, and a submit button. */
export function isConfirmationForm(form: RawForm): boolean {
  return form.submit !== null && !form.fields.some(isFillableRaw);
}

/** Words of a name or address, with camelCase split (`deleteRecord` -> delete, record) and percent-escapes decoded. */
function identifierWords(text: string): string[] {
  let decoded = text;
  try {
    decoded = decodeURIComponent(text);
  } catch {
    // Not a valid escape sequence: check the text as written.
  }
  return words(decoded.replace(/([a-z0-9])([A-Z])/g, '$1 $2'));
}

/**
 * True when a form may delete data or end a session. The check reads every
 * place a legacy form can say so: the submit text, the heading before the
 * form, the `action` address (`/records/5/delete` behind a "Send" button),
 * the field names, and the names and values of hidden fields (`op=delete`,
 * `_method=DELETE`). Option texts of selects are not read: a status list may
 * name a state such as "Deleted" without the form deleting anything.
 */
export function isDestructiveForm(form: RawForm): boolean {
  const parts = [
    form.submit?.text ?? '',
    form.heading,
    form.action,
    ...form.fields.map((field) => field.name),
    ...form.hiddenFields.flatMap((field) => [field.name, field.value])
  ];
  return parts.some((part) => containsDestructive(identifierWords(part)));
}

/** Method, field names and submit text: two forms with the same signature are the same flow. */
export function formSignature(form: RawForm): string {
  return JSON.stringify([form.method, form.fields.map((field) => field.name), form.submit?.text ?? '']);
}

async function observeField(page: Page, raw: RawField): Promise<ObservedField> {
  const kind = kindOf(raw);
  const label = stripLabelDecorations(pageText(raw.label));
  const field: ObservedField = {
    name: pageText(raw.name),
    kind,
    inputType: kind === 'input' ? raw.type : kind,
    label,
    required: raw.required,
    options: raw.options.map((option) => ({ value: option.value, text: pageText(option.text), selected: option.selected })),
    target: null,
    ...(raw.maxLength !== null ? { maxLength: raw.maxLength } : {}),
    ...(raw.minLength !== null ? { minLength: raw.minLength } : {}),
    ...(raw.pattern !== null ? { pattern: raw.pattern } : {}),
    ...(raw.min !== null ? { min: raw.min } : {}),
    ...(raw.max !== null ? { max: raw.max } : {}),
    ...(raw.step !== null ? { step: raw.step } : {}),
    ...(raw.placeholder !== null ? { placeholder: pageText(raw.placeholder) } : {})
  };
  if (isFillableRaw(raw)) {
    field.target = await firstUnique(page, fieldCandidates({ tag: raw.tag, label, id: raw.id, name: raw.name }));
  }
  return field;
}

export async function observeForm(page: Page, raw: RawForm, pagePath: string, snapshot: RawSnapshot): Promise<ObservedForm> {
  const fields: ObservedField[] = [];
  for (const field of raw.fields) fields.push(await observeField(page, field));
  const submitText = raw.submit ? pageText(raw.submit.text) : '';
  const submitTarget = raw.submit ? await firstUnique(page, buttonCandidates(submitText, raw.submit.id)) : null;
  return {
    pagePath,
    method: raw.method === 'get' ? 'get' : 'post',
    fields,
    hiddenFields: raw.hidden,
    submitText,
    submitTarget,
    heading: pageText(raw.heading),
    pageHeadings: snapshot.headings.map(pageText)
  };
}

/** Headings with a verified unique locator, in document order. */
export async function observeHeadings(page: Page, snapshot: RawSnapshot): Promise<{ text: string; target: Target }[]> {
  const result: { text: string; target: Target }[] = [];
  for (const raw of snapshot.headings) {
    const text = pageText(raw);
    const target = await firstUnique(page, headingCandidates(text));
    if (target) result.push({ text, target });
  }
  return result;
}

/** The first content table with labels and a verified unique locator, or null. */
export async function observeTable(page: Page, snapshot: RawSnapshot): Promise<ObservedTable | null> {
  for (const raw of snapshot.tables) {
    const labels = raw.labels.map(tableLabel);
    if (!labels.some((label) => label !== '')) continue;
    const target = await firstUnique(page, tableCandidates({ id: raw.id, classes: raw.classes, depth: raw.depth }));
    if (target) return { kind: raw.kind, labels, target };
  }
  return null;
}
