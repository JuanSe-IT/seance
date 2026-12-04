/**
 * Compiles one observed form and its Submission into one tool. Pure.
 */

import type { InputSchema, OutputSchema, ScalarProperty } from '../../manifest/json-schema-subset.js';
import type { Tool } from '../../manifest/schema.js';
import type { Step } from '../../manifest/steps.js';
import type { Target } from '../../manifest/target.js';
import type { ScanWarning } from '../errors.js';
import { FILLABLE_INPUT_TYPES } from '../observation.js';
import type { Observation, ObservedField, ObservedSubmission, SubmissionStep } from '../observation.js';
import { normalizeText, redactPath } from '../text.js';
import { inferProperty } from './input-schema.js';
import {
  baseOutputName,
  basePropertyName,
  baseToolName,
  guessMutating,
  listPropertyName,
  uniquePropertyName
} from './naming.js';
import { templatePath } from './templates.js';

const MAX_QUOTED = 80;

/** A compiled tool may still carry warnings, such as a page pattern that was dropped. */
export type ToolOutcome = { ok: true; tool: Tool; warnings: ScanWarning[] } | { ok: false; warning: ScanWarning };

export interface ToolContext {
  observation: Observation;
  /** Normalized label -> input property name, over every form of the Scan. */
  inputsByLabel: ReadonlyMap<string, string>;
}

export function isFillable(field: ObservedField): boolean {
  return field.kind === 'select' || field.kind === 'textarea' || FILLABLE_INPUT_TYPES.has(field.inputType);
}

function fail(code: ScanWarning['code'], message: string, path: string, probeId: string): ToolOutcome {
  return { ok: false, warning: { code, message, path: redactPath(path, probeId) } };
}

/** Page text for a description: dropped if it contains the Probe ID, capped otherwise. */
function quoted(raw: string, probeId: string): string {
  const text = normalizeText(raw, 2000);
  if (text === '' || text.toLowerCase().includes(probeId.toLowerCase())) return '';
  const chars = Array.from(text);
  return `"${chars.length <= MAX_QUOTED ? text : `${chars.slice(0, MAX_QUOTED).join('')}...`}"`;
}

/** The wait step after a navigation, or null when no reliable wait exists. */
function waitStep(
  step: SubmissionStep,
  previousHeadings: readonly string[],
  attributable: ReadonlyMap<string, string>,
  unattributable: ReadonlySet<string>,
  probeId: string
): Step | null {
  if (step.navigated) {
    const result = templatePath(step.path, attributable, unattributable, probeId);
    if (result.kind === 'template') return { action: 'waitForUrl', path: result.template };
  }
  const needle = probeId.toLowerCase();
  const heading = step.headings.find(
    (entry) => !previousHeadings.includes(entry.text) && !entry.text.toLowerCase().includes(needle)
  );
  return heading ? { action: 'waitForVisible', target: heading.target } : null;
}

export function compileTool(formIndex: number, submission: ObservedSubmission, context: ToolContext): ToolOutcome {
  const { observation } = context;
  const { probeId } = observation;
  const form = observation.forms[formIndex];
  const at = form.pagePath;

  if (form.submitTarget === null) return fail('UNADDRESSABLE_ELEMENT', 'the submit button has no unique locator', at, probeId);
  const unsupported = form.fields.find((field) => field.required && !isFillable(field));
  if (unsupported) return fail('UNSUPPORTED_FIELD', `a required ${unsupported.inputType} field cannot be filled`, at, probeId);
  const fields = form.fields.map((field, index) => ({ field, index })).filter(({ field }) => isFillable(field));
  if (fields.length === 0) return fail('NO_RESULT', 'the form has no fields to fill', at, probeId);
  if (fields.some(({ field }) => field.target === null)) {
    return fail('UNADDRESSABLE_ELEMENT', 'a field has no unique locator', at, probeId);
  }
  if (!submission.ok || submission.result.status >= 400) {
    return fail('SUBMISSION_FAILED', 'the form could not be submitted successfully', at, probeId);
  }
  const table = submission.result.table;
  if (table === null) return fail('NO_RESULT', 'the result page has no content table', at, probeId);

  // Inputs from the form page's address: values typed earlier in the Scan.
  const properties: Record<string, ScalarProperty> = {};
  const required: string[] = [];
  const used = new Set<string>();
  const addressAttribution = new Map<string, string>();
  for (const entry of observation.pool) {
    if (entry.formIndex === formIndex || !at.includes(encodeURIComponent(entry.value))) continue;
    if ([...addressAttribution.keys()].includes(entry.value)) continue;
    const source = observation.forms[entry.formIndex].fields[entry.fieldIndex];
    const name = uniquePropertyName(basePropertyName(source.name, source.label, entry.fieldIndex), used);
    used.add(name);
    properties[name] = inferProperty(source, 'Part of the page address.').property;
    required.push(name);
    addressAttribution.set(entry.value, name);
  }
  const formAddress = templatePath(at, addressAttribution, new Set(), probeId);
  if (formAddress.kind === 'dynamic') return fail('UNADDRESSABLE_FORM', `the form page address is dynamic: ${formAddress.reason}`, at, probeId);
  for (const name of [...required]) {
    if (!formAddress.placeholders.includes(name)) {
      delete properties[name];
      required.splice(required.indexOf(name), 1);
      used.delete(name);
      for (const [value, owner] of addressAttribution) if (owner === name) addressAttribution.delete(value);
    }
  }

  // Inputs from the form's fields.
  const paramOf = new Map<number, string>();
  const droppedPatterns: string[] = [];
  for (const { field, index } of fields) {
    const name = uniquePropertyName(basePropertyName(field.name, field.label, index), used);
    used.add(name);
    paramOf.set(index, name);
    const inferred = inferProperty(field);
    properties[name] = inferred.property;
    if (inferred.patternDropped) droppedPatterns.push(name);
    if (field.required) required.push(name);
  }

  // Which typed values may become placeholders in later addresses.
  const counts = new Map<string, number>();
  const typed = [...addressAttribution.keys(), ...Object.values(submission.values)];
  for (const value of typed) counts.set(value, (counts.get(value) ?? 0) + 1);
  const attributable = new Map<string, string>();
  const unattributable = new Set<string>();
  for (const [value, name] of addressAttribution) {
    if (counts.get(value) === 1) attributable.set(value, name);
    else unattributable.add(value);
  }
  for (const [key, value] of Object.entries(submission.values)) {
    const name = paramOf.get(Number(key));
    if (name !== undefined && required.includes(name) && counts.get(value) === 1) attributable.set(value, name);
    else unattributable.add(value);
  }

  const steps: Step[] = [{ action: 'goto', path: formAddress.template }];
  for (const { field, index } of fields) {
    steps.push({ action: field.kind === 'select' ? 'select' : 'fill', target: field.target as Target, param: paramOf.get(index)! });
  }
  steps.push({ action: 'click', target: form.submitTarget });
  const firstWait = waitStep(submission.submitStep, form.pageHeadings, attributable, unattributable, probeId);
  if (firstWait) steps.push(firstWait);
  let previous = submission.submitStep.headings.map((entry) => entry.text);
  for (const confirmation of submission.confirmations) {
    steps.push({ action: 'click', target: confirmation.buttonTarget });
    const wait = waitStep(confirmation.step, previous, attributable, unattributable, probeId);
    if (wait) steps.push(wait);
    previous = confirmation.step.headings.map((entry) => entry.text);
  }

  // Name and data-change guess, before outputs (the list name depends on the tool name).
  const name = baseToolName([form.submitText, form.heading], form.method, formAddress.template);
  const mutating = guessMutating(name, form.method);

  const labels = [...new Set(table.labels.map((label) => normalizeText(label)).filter((label) => label !== '' && !label.toLowerCase().includes(probeId.toLowerCase())))];
  if (labels.length === 0) return fail('NO_RESULT', 'the result table has no usable labels', at, probeId);
  const outputNames = new Set<string>();
  const mapped = labels.map((label) => {
    const into = uniquePropertyName(baseOutputName(label, context.inputsByLabel), outputNames);
    outputNames.add(into);
    return { label, into };
  });
  const scalar = (label: string): ScalarProperty => ({ type: 'string', description: `Value shown as "${label}" on the result page.` });

  let outputSchema: OutputSchema;
  if (table.kind === 'fields') {
    steps.push({ action: 'extractFields', target: table.target, fields: mapped.map(({ label, into }) => ({ label, into })) });
    outputSchema = {
      type: 'object',
      properties: Object.fromEntries(mapped.map(({ label, into }) => [into, scalar(label)])),
      required: mapped.map(({ into }) => into),
      additionalProperties: false
    };
  } else {
    const list = listPropertyName(name);
    steps.push({
      action: 'extractTable',
      target: table.target,
      into: list,
      columns: mapped.map(({ label, into }) => ({ header: label, into })),
      ...(mutating ? {} : { onMissing: 'empty' as const })
    });
    outputSchema = {
      type: 'object',
      properties: {
        [list]: {
          type: 'array',
          description: mutating ? 'Rows of the result table.' : 'Rows of the result table; empty when nothing matches.',
          items: {
            type: 'object',
            properties: Object.fromEntries(mapped.map(({ label, into }) => [into, scalar(label)])),
            required: mapped.map(({ into }) => into),
            additionalProperties: false
          }
        }
      },
      required: [list],
      additionalProperties: false
    };
  }

  const formName = quoted(form.heading, probeId) || quoted(form.pageHeadings[0] ?? '', probeId);
  const button = quoted(form.submitText, probeId);
  const resultName = quoted(submission.result.headings[0]?.text ?? '', probeId);
  const confirmations = submission.confirmations.length;
  const description = [
    `Fills and submits the form${formName ? ` ${formName}` : ''}${button ? ` (button ${button})` : ''} at ${formAddress.template}`,
    confirmations > 0 ? `, confirms ${confirmations === 1 ? 'once' : `${confirmations} times`}` : '',
    `, and returns the ${table.kind === 'rows' ? 'rows of the result table' : 'fields of the result page'}`,
    resultName ? ` ${resultName}` : '',
    '.',
    mutating ? ' Changes data in the application.' : ' Reads data only.'
  ].join('');

  const inputSchema: InputSchema = {
    type: 'object',
    properties,
    ...(required.length > 0 ? { required } : {}),
    additionalProperties: false
  };

  const tool: Tool = { name, description, mutating, inputSchema, outputSchema, steps };
  if (JSON.stringify(tool).toLowerCase().includes(probeId.toLowerCase())) {
    return fail('PROBE_VALUE_LEAK', 'the tool would contain a synthetic value', at, probeId);
  }
  // The page's pattern text is not quoted: it is untrusted and the property name is enough to find it.
  const warnings: ScanWarning[] = droppedPatterns.map((property) => ({
    code: 'PATTERN_DROPPED',
    message: `the pattern of input "${property}" was dropped: it does not compile, is too long or could make matching slow; maxLength is kept`,
    path: redactPath(at, probeId)
  }));
  return { ok: true, tool, warnings };
}

