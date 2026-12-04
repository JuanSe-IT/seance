/**
 * Runs a validated call's steps against a PageDriver, in manifest order, and stops
 * at the first failure. Pure step semantics: no browser code lives here.
 *
 * Selectors and paths come only from the manifest (paths arrive already
 * substituted by the input validator). Tool arguments are only values to type or
 * select. Text read from the page is only ever stored as an output value.
 */
import type { ListProperty, ScalarProperty, Step, Tool } from '@seance/core';
import { RuntimeError } from './errors.js';
import type { ValidatedCall } from './input-validator.js';
import type { PageDriver } from './page-driver.js';
import { convertText, normalizeLabel, normalizeText } from './text.js';

type Output = Record<string, unknown>;
type ExtractFieldsStep = Extract<Step, { action: 'extractFields' }>;
type ExtractTableStep = Extract<Step, { action: 'extractTable' }>;

export interface RunContext {
  driver: PageDriver;
  /** `target.baseUrl` of the manifest, with no trailing slash. */
  baseUrl: string;
  maxRows: number;
  /** Aborts when the call budget elapses. */
  signal?: AbortSignal;
}

function convert(text: string, property: ScalarProperty | ListProperty | undefined): string | number | boolean {
  if (!property || property.type === 'array') throw new RuntimeError('EXTRACT_MISMATCH');
  const value = convertText(text, property.type);
  if (value === undefined) throw new RuntimeError('EXTRACT_MISMATCH');
  return value;
}

async function extractFields(step: ExtractFieldsStep, tool: Tool, ctx: RunContext, output: Output): Promise<void> {
  const rows = await ctx.driver.readFields(step.target);
  const byLabel = new Map<string, string>();
  for (const row of rows) {
    const label = normalizeLabel(row.label);
    if (!byLabel.has(label)) byLabel.set(label, normalizeText(row.text));
  }
  for (const field of step.fields) {
    const text = byLabel.get(normalizeLabel(field.label));
    if (text === undefined) throw new RuntimeError('EXTRACT_MISMATCH');
    output[field.into] = convert(text, tool.outputSchema.properties[field.into]);
  }
}

async function extractTable(step: ExtractTableStep, tool: Tool, ctx: RunContext, output: Output): Promise<void> {
  const optional = step.onMissing === 'empty';
  const table = await ctx.driver.readTable(step.target, { optional, maxRows: ctx.maxRows });
  if (table === null) {
    if (!optional) throw new RuntimeError('TARGET_NOT_FOUND');
    output[step.into] = [];
    return;
  }
  if (table.rows.length > ctx.maxRows) throw new RuntimeError('OUTPUT_INVALID');
  const list = tool.outputSchema.properties[step.into];
  if (!list || list.type !== 'array') throw new RuntimeError('EXTRACT_MISMATCH');
  const headers = table.headers.map(normalizeLabel);
  const columns = step.columns.map((column) => {
    const index = headers.indexOf(normalizeLabel(column.header));
    if (index < 0) throw new RuntimeError('EXTRACT_MISMATCH');
    return { index, into: column.into, property: list.items.properties[column.into] };
  });
  output[step.into] = table.rows.map((cells) => {
    const row: Output = {};
    for (const column of columns) {
      const cell = cells[column.index];
      if (cell === undefined) throw new RuntimeError('EXTRACT_MISMATCH');
      row[column.into] = convert(normalizeText(cell), column.property);
    }
    return row;
  });
}

function failOnErrorStatus(status: number | null): void {
  if (status !== null && status >= 400) throw new RuntimeError('HTTP_ERROR');
}

async function runStep(step: Step, index: number, call: ValidatedCall, ctx: RunContext, output: Output): Promise<void> {
  const { driver } = ctx;
  switch (step.action) {
    case 'goto':
      failOnErrorStatus((await driver.goto(ctx.baseUrl + call.paths[index])).status);
      return;
    case 'fill':
    case 'select': {
      const value = call.input[step.param];
      if (value === undefined) return; // an optional input the caller omitted
      if (step.action === 'fill') await driver.fill(step.target, String(value));
      else await driver.select(step.target, String(value));
      return;
    }
    case 'click':
      failOnErrorStatus((await driver.click(step.target)).status);
      return;
    case 'waitForUrl':
      await driver.waitForUrl(call.paths[index]);
      return;
    case 'waitForVisible':
      await driver.waitForVisible(step.target);
      return;
    case 'extractFields':
      return extractFields(step, call.tool, ctx, output);
    case 'extractTable':
      return extractTable(step, call.tool, ctx, output);
  }
}

/** Runs every step and returns the output object. Throws a `RuntimeError` located at the failing step. */
export async function runSteps(call: ValidatedCall, ctx: RunContext): Promise<Output> {
  const output: Output = {};
  for (const [index, step] of call.tool.steps.entries()) {
    try {
      if (ctx.signal?.aborted) throw new RuntimeError('STEP_TIMEOUT');
      await runStep(step, index, call, ctx, output);
    } catch (error) {
      const known = error instanceof RuntimeError ? error : new RuntimeError('NAVIGATION_FAILED');
      throw known.located(index, step.action);
    }
  }
  return output;
}
