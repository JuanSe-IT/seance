/**
 * Targets on a live page. `toLocator` is the single mapping from a manifest
 * target to Playwright, shared with the runtime. Every target the scanner
 * emits is proven unique by counting it on the page.
 */

import type { Locator, Page } from 'playwright';
import type { Target } from '../manifest/target.js';
import { cssEscapeIdentifier, cssString } from './text.js';

type AriaRole = Extract<Target, { strategy: 'role' }>['role'];

/** Maps a manifest target to a Playwright locator, exactly as the runtime does. */
export function toLocator(page: Page, target: Target): Locator {
  switch (target.strategy) {
    case 'role':
      return page.getByRole(target.role, {
        ...(target.name !== undefined ? { name: target.name } : {}),
        ...(target.exact !== undefined ? { exact: target.exact } : {})
      });
    case 'label':
      return page.getByLabel(target.value, target.exact !== undefined ? { exact: target.exact } : {});
    case 'text':
      return page.getByText(target.value, target.exact !== undefined ? { exact: target.exact } : {});
    case 'css':
      return page.locator(target.value);
  }
}

/** The first candidate that matches exactly one element on the page, or null. */
export async function firstUnique(page: Page, candidates: readonly Target[]): Promise<Target | null> {
  for (const candidate of candidates) {
    try {
      if ((await toLocator(page, candidate).count()) === 1) return candidate;
    } catch {
      // an invalid candidate (for example a CSS selector the page cannot parse) is skipped
    }
  }
  return null;
}

const usable = (text: string) => text !== '' && Array.from(text).length <= 200;

const role = (name: AriaRole, text: string, exact: boolean): Target =>
  exact ? { strategy: 'role', role: name, name: text, exact: true } : { strategy: 'role', role: name, name: text };

export interface FieldHandle {
  tag: string;
  label: string;
  id: string;
  name: string;
}

export function fieldCandidates(field: FieldHandle): Target[] {
  const candidates: Target[] = [];
  if (usable(field.label)) {
    candidates.push({ strategy: 'label', value: field.label });
    candidates.push({ strategy: 'label', value: field.label, exact: true });
    const fieldRole: AriaRole = field.tag === 'select' ? 'combobox' : 'textbox';
    candidates.push(role(fieldRole, field.label, true));
  }
  if (field.id !== '') candidates.push({ strategy: 'css', value: `#${cssEscapeIdentifier(field.id)}` });
  if (field.name !== '') candidates.push({ strategy: 'css', value: `${field.tag}[name=${cssString(field.name)}]` });
  return candidates.filter((candidate) => candidate.strategy !== 'css' || candidate.value.length <= 200);
}

export function buttonCandidates(text: string, id: string): Target[] {
  const candidates: Target[] = [];
  if (usable(text)) candidates.push(role('button', text, false), role('button', text, true));
  if (id !== '') candidates.push({ strategy: 'css', value: `#${cssEscapeIdentifier(id)}` });
  return candidates.filter((candidate) => candidate.strategy !== 'css' || candidate.value.length <= 200);
}

export function headingCandidates(text: string): Target[] {
  return usable(text) ? [role('heading', text, false), role('heading', text, true)] : [];
}

export interface TableHandle {
  id: string;
  classes: string[];
  /** Number of tables that contain this one. */
  depth: number;
}

export function tableCandidates(table: TableHandle): Target[] {
  const nesting = Array.from({ length: table.depth + 1 }, () => 'table').join(' ');
  const candidates: Target[] = [{ strategy: 'role', role: 'table' }];
  if (table.id !== '') candidates.push({ strategy: 'css', value: `#${cssEscapeIdentifier(table.id)}` });
  for (const name of table.classes) candidates.push({ strategy: 'css', value: `table.${cssEscapeIdentifier(name)}` });
  if (table.depth > 0) candidates.push({ strategy: 'css', value: nesting });
  for (const name of table.classes) candidates.push({ strategy: 'css', value: `${nesting}.${cssEscapeIdentifier(name)}` });
  return candidates.filter((candidate) => candidate.strategy !== 'css' || candidate.value.length <= 200);
}
