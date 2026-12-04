/**
 * Observation: the plain-data record of what a Scan saw. The browser phase
 * produces it; the compile phase turns it into a manifest. It holds no
 * browser handles, so the compile phase can be tested without a browser.
 *
 * Every text here is already normalized (see `normalizeText`). Paths are
 * the path and query of a Target-origin URL, without fragment.
 */

import type { Target } from '../manifest/target.js';

export type FieldKind = 'input' | 'select' | 'textarea';

/** Input types the manifest steps can fill (`fill` or `select`). */
export const FILLABLE_INPUT_TYPES: ReadonlySet<string> = new Set([
  'text', 'search', 'email', 'url', 'tel', 'number', 'range', 'date'
]);

export interface ObservedOption {
  value: string;
  text: string;
  selected: boolean;
}

export interface ObservedField {
  /** The `name` attribute ('' when absent). */
  name: string;
  kind: FieldKind;
  /** Lower-case `type` attribute for inputs ('text' when absent); 'select' or 'textarea' otherwise. */
  inputType: string;
  /** Accessible label, decorations (`*`, trailing colon) removed. */
  label: string;
  required: boolean;
  maxLength?: number;
  minLength?: number;
  pattern?: string;
  min?: string;
  max?: string;
  step?: string;
  placeholder?: string;
  options: ObservedOption[];
  /** Verified locator, or null when no candidate matched exactly one element. */
  target: Target | null;
}

export interface ObservedForm {
  /** Path of the page that contains the form. */
  pagePath: string;
  method: 'get' | 'post';
  /** Visible fields in document order, including unsupported ones. */
  fields: ObservedField[];
  hiddenFields: number;
  submitText: string;
  /** Verified locator of the submit button, or null. */
  submitTarget: Target | null;
  /** Nearest heading before the form, or ''. */
  heading: string;
  /** Texts of every heading of the form's page, in document order. */
  pageHeadings: string[];
}

export type TableKind = 'rows' | 'fields';

export interface ObservedTable {
  kind: TableKind;
  /** Column headers for a row table; row labels for a field table. */
  labels: string[];
  target: Target;
}

export interface ObservedPage {
  path: string;
  status: number;
  /** Headings with a verified, unique locator, in document order. */
  headings: { text: string; target: Target }[];
  /** First content table with a verified locator, or null. */
  table: ObservedTable | null;
}

export interface SubmissionStep {
  /** Path after this navigation (after redirects). */
  path: string;
  status: number;
  /** True when the address differs from the page before the navigation. */
  navigated: boolean;
  /** Headings with verified locators on the page reached. */
  headings: { text: string; target: Target }[];
}

export interface ObservedSubmission {
  /** Index into `Observation.forms`. */
  formIndex: number;
  /** Values typed or selected, keyed by field index; fields left empty are absent. */
  values: Record<number, string>;
  /** The page after the submit click. */
  submitStep: SubmissionStep;
  /** Each Confirmation page: its button target and the page reached after clicking it. */
  confirmations: { buttonTarget: Target; step: SubmissionStep }[];
  /** The page at the end of the Submission. */
  result: ObservedPage;
  ok: boolean;
}

/** A Probe value used earlier in the Scan and the field it was typed into. */
export interface PoolEntry {
  value: string;
  formIndex: number;
  fieldIndex: number;
}

export interface Observation {
  origin: string;
  probeId: string;
  /** Title of the start page, or ''. */
  startTitle: string;
  forms: ObservedForm[];
  submissions: ObservedSubmission[];
  /** Every text Probe value of the Scan, in the order it was first used. */
  pool: PoolEntry[];
}
