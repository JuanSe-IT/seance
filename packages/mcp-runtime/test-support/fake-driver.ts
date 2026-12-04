/**
 * A scriptable PageDriver that records every call. Tests describe the page with
 * plain data (navigation statuses, field rows, tables) and inject failures by
 * operation, so step semantics are checked without a browser.
 */
import type { Target } from '@seance/core';
import { RuntimeError, type RuntimeErrorCode } from '../src/errors.js';
import type { FieldRow, PageDriver, TableData } from '../src/page-driver.js';

export type Operation = 'goto' | 'fill' | 'select' | 'click' | 'waitForUrl' | 'waitForVisible' | 'readFields' | 'readTable';

export interface RecordedCall {
  op: Operation;
  arg?: string;
}

export interface FakePage {
  gotoStatus?: number;
  clickStatus?: number | null;
  fields?: FieldRow[];
  /** `null` means the table is absent. */
  table?: TableData | null;
  /** Failures to inject: the n-th call (0-based, counted across all operations) fails with the code. */
  failAt?: { call: number; code: RuntimeErrorCode };
}

export class FakeDriver implements PageDriver {
  readonly calls: RecordedCall[] = [];

  constructor(private readonly page: FakePage = {}) {}

  private record(op: Operation, arg?: string): void {
    const index = this.calls.length;
    this.calls.push({ op, arg });
    if (this.page.failAt?.call === index) throw new RuntimeError(this.page.failAt.code);
  }

  async goto(url: string) {
    this.record('goto', url);
    return { status: this.page.gotoStatus ?? 200 };
  }

  async fill(_target: Target, value: string) {
    this.record('fill', value);
  }

  async select(_target: Target, value: string) {
    this.record('select', value);
  }

  async click() {
    this.record('click');
    return { status: this.page.clickStatus === undefined ? 200 : this.page.clickStatus };
  }

  async waitForUrl(pathAndQuery: string) {
    this.record('waitForUrl', pathAndQuery);
  }

  async waitForVisible() {
    this.record('waitForVisible');
  }

  async readFields() {
    this.record('readFields');
    return this.page.fields ?? [];
  }

  async readTable(_target: Target, options: { optional: boolean }) {
    this.record('readTable');
    const table = this.page.table === undefined ? { headers: [], rows: [] } : this.page.table;
    if (table === null && !options.optional) throw new RuntimeError('TARGET_NOT_FOUND');
    return table;
  }
}

/** A page whose fields and table satisfy every extract step of a tool. */
export function pageFor(tool: { steps: readonly unknown[] }, rows: string[][] = []): FakePage {
  const fields: FieldRow[] = [];
  let headers: string[] = [];
  for (const step of tool.steps as { action: string; fields?: { label: string }[]; columns?: { header: string }[] }[]) {
    if (step.action === 'extractFields') for (const field of step.fields ?? []) fields.push({ label: `${field.label}:`, text: ` value ${field.label} ` });
    if (step.action === 'extractTable') headers = (step.columns ?? []).map((column) => column.header);
  }
  return { fields, table: { headers, rows } };
}
