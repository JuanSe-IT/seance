/**
 * Reads a page's structure in one evaluation and returns plain data.
 *
 * The in-page code is a plain JavaScript string, not a TypeScript function:
 * transpilers can add helper calls to functions, and those helpers do not
 * exist inside the page. Page scripts are disabled; this code only reads the
 * DOM and never evaluates page content.
 */

import type { Page } from 'playwright';

export interface RawField {
  tag: string;
  type: string;
  name: string;
  id: string;
  label: string;
  required: boolean;
  maxLength: number | null;
  minLength: number | null;
  pattern: string | null;
  min: string | null;
  max: string | null;
  step: string | null;
  placeholder: string | null;
  options: { value: string; text: string; selected: boolean }[];
}

export interface RawForm {
  method: string;
  /** The `action` attribute as written in the page ('' when absent). */
  action: string;
  fields: RawField[];
  hidden: number;
  /** Names and values of hidden or read-only fields (at most 50, each capped at 100 characters). */
  hiddenFields: { name: string; value: string }[];
  submit: { text: string; id: string } | null;
  heading: string;
}

export interface RawTable {
  kind: 'rows' | 'fields';
  labels: string[];
  id: string;
  classes: string[];
  depth: number;
}

export interface RawSnapshot {
  title: string;
  headings: string[];
  links: { href: string; text: string }[];
  forms: RawForm[];
  tables: RawTable[];
}

const SNAPSHOT_SCRIPT = `(() => {
  const MAX = 2000;
  const clean = (value) => String(value == null ? '' : value).replace(/\\s+/g, ' ').trim().slice(0, MAX);
  const attr = (el, name) => (el.hasAttribute(name) ? el.getAttribute(name) : null);
  const intAttr = (el, name) => {
    const value = attr(el, name);
    return value !== null && /^\\d+$/.test(value.trim()) ? Number(value) : null;
  };
  const visible = (el) => el.getClientRects().length > 0;
  const headings = Array.from(document.querySelectorAll('h1, h2, h3, h4, h5, h6')).filter(visible);
  const labelOf = (el) => {
    if (el.labels && el.labels.length > 0) return clean(el.labels[0].textContent);
    const by = attr(el, 'aria-labelledby');
    if (by) {
      const parts = by.split(/\\s+/).map((id) => document.getElementById(id)).filter(Boolean);
      if (parts.length > 0) return clean(parts.map((p) => p.textContent).join(' '));
    }
    return clean(attr(el, 'aria-label') || attr(el, 'title') || '');
  };
  const headingBefore = (el) => {
    let found = '';
    for (const heading of headings) {
      if (heading.compareDocumentPosition(el) & Node.DOCUMENT_POSITION_FOLLOWING) found = clean(heading.textContent);
    }
    return found;
  };
  const NOT_FIELDS = new Set(['hidden', 'submit', 'button', 'reset', 'image']);
  const forms = Array.from(document.forms).map((form) => {
    const fields = [];
    let hidden = 0;
    const hiddenFields = [];
    for (const el of Array.from(form.elements)) {
      const tag = el.tagName.toLowerCase();
      if (tag !== 'input' && tag !== 'select' && tag !== 'textarea') continue;
      const type = tag === 'input' ? (attr(el, 'type') || 'text').toLowerCase() : tag;
      if (type === 'hidden' || el.readOnly || !visible(el)) {
        hidden++;
        if (hiddenFields.length < 50) hiddenFields.push({ name: clean(attr(el, 'name') || '').slice(0, 100), value: clean(el.value).slice(0, 100) });
        continue;
      }
      if (NOT_FIELDS.has(type) || el.disabled) continue;
      fields.push({
        tag,
        type,
        name: clean(attr(el, 'name') || ''),
        id: clean(attr(el, 'id') || ''),
        label: labelOf(el),
        required: el.required === true,
        maxLength: intAttr(el, 'maxlength'),
        minLength: intAttr(el, 'minlength'),
        pattern: attr(el, 'pattern'),
        min: attr(el, 'min'),
        max: attr(el, 'max'),
        step: attr(el, 'step'),
        placeholder: attr(el, 'placeholder'),
        options: tag === 'select'
          ? Array.from(el.options).slice(0, 500).map((o) => ({ value: o.value, text: clean(o.textContent), selected: o.defaultSelected }))
          : []
      });
    }
    const button = form.querySelector('input[type=submit], button[type=submit], button:not([type])');
    const submit = button
      ? { text: clean(button.tagName === 'INPUT' ? (button.value || 'Submit') : button.textContent), id: clean(attr(button, 'id') || '') }
      : null;
    return {
      method: (attr(form, 'method') || 'get').toLowerCase(),
      action: clean(attr(form, 'action') || ''),
      fields,
      hidden,
      hiddenFields,
      submit,
      heading: headingBefore(form)
    };
  });
  const tables = [];
  for (const table of Array.from(document.querySelectorAll('table'))) {
    if (table.querySelector('table, input, select, textarea, button') || !visible(table)) continue;
    let depth = 0;
    for (let up = table.parentElement; up; up = up.parentElement) if (up.tagName === 'TABLE') depth++;
    const rows = Array.from(table.rows);
    if (rows.length === 0) continue;
    const headRow = table.tHead && table.tHead.rows.length > 0 ? table.tHead.rows[0] : null;
    const firstAllTh = rows[0].cells.length > 0 && Array.from(rows[0].cells).every((c) => c.tagName === 'TH');
    const base = { id: clean(attr(table, 'id') || ''), classes: Array.from(table.classList).slice(0, 5), depth };
    if (headRow || firstAllTh) {
      const header = headRow || rows[0];
      tables.push({ kind: 'rows', labels: Array.from(header.cells).map((c) => clean(c.textContent)), ...base });
    } else if (rows.every((row) => row.cells.length === 2)) {
      tables.push({ kind: 'fields', labels: rows.map((row) => clean(row.cells[0].textContent)), ...base });
    }
  }
  const links = Array.from(document.querySelectorAll('a[href]')).slice(0, 1000).map((a) => ({ href: a.href, text: clean(a.textContent) }));
  return { title: clean(document.title), headings: headings.map((h) => clean(h.textContent)), links, forms, tables };
})()`;

export async function readSnapshot(page: Page): Promise<RawSnapshot> {
  return (await page.evaluate(SNAPSHOT_SCRIPT)) as RawSnapshot;
}
