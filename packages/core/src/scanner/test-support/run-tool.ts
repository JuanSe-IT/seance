/**
 * Test support: a minimal step runner that executes a scanned tool with
 * Playwright, to prove that scanned manifests work. It is a test harness, not
 * the runtime: no validation, no isolation guarantees, no error mapping.
 */

import type { Page } from 'playwright';
import { substitutePath } from '../../manifest/paths.js';
import type { Tool } from '../../manifest/schema.js';
import { toLocator } from '../locators.js';

/** The part of a table row the harness reads (the project does not include DOM types). */
interface RowLike {
  cells: ArrayLike<{ textContent: string | null }>;
}

const clean = (text: string) => text.replace(/\s+/g, ' ').trim();
const label = (text: string) => clean(text).replace(/\s*:\s*$/, '');

async function clickAndWait(page: Page, run: () => Promise<void>): Promise<number> {
  let status = 0;
  const onResponse = (response: import('playwright').Response) => {
    if (response.request().isNavigationRequest() && response.request().frame() === page.mainFrame()) status = response.status();
  };
  page.on('response', onResponse);
  try {
    const loaded = page.waitForEvent('load');
    await run();
    await loaded;
  } finally {
    page.off('response', onResponse);
  }
  return status;
}

export async function runTool(page: Page, origin: string, tool: Tool, input: Record<string, string>): Promise<Record<string, unknown>> {
  const output: Record<string, unknown> = {};
  for (const step of tool.steps) {
    switch (step.action) {
      case 'goto': {
        const response = await page.goto(`${origin}${substitutePath(step.path, input)}`);
        if (!response || response.status() >= 400) throw new Error(`goto failed with ${response?.status()}`);
        break;
      }
      case 'fill':
        if (input[step.param] !== undefined) await toLocator(page, step.target).fill(input[step.param]);
        break;
      case 'select':
        if (input[step.param] !== undefined) await toLocator(page, step.target).selectOption({ value: input[step.param] });
        break;
      case 'click': {
        const status = await clickAndWait(page, () => toLocator(page, step.target).click());
        if (status >= 400) throw new Error(`click led to status ${status}`);
        break;
      }
      case 'waitForUrl': {
        const expected = substitutePath(step.path, input);
        await page.waitForURL((url) => `${url.pathname}${url.search}` === expected, { timeout: 5000 });
        break;
      }
      case 'waitForVisible':
        await toLocator(page, step.target).waitFor({ state: 'visible', timeout: 5000 });
        break;
      case 'extractFields': {
        const rows = await toLocator(page, step.target).locator('tr').evaluateAll((trs) =>
          trs.map((tr) => Array.from((tr as unknown as RowLike).cells, (cell) => cell.textContent ?? ''))
        );
        const byLabel = new Map(rows.filter((cells) => cells.length === 2).map((cells) => [label(cells[0]), clean(cells[1])]));
        for (const field of step.fields) {
          if (!byLabel.has(field.label)) throw new Error(`missing field ${field.label}`);
          output[field.into] = byLabel.get(field.label);
        }
        break;
      }
      case 'extractTable': {
        const table = toLocator(page, step.target);
        if ((await table.count()) === 0) {
          if (step.onMissing === 'empty') {
            output[step.into] = [];
            break;
          }
          throw new Error('missing table');
        }
        const rows = await table.locator('tr').evaluateAll((trs) =>
          trs.map((tr) => Array.from((tr as unknown as RowLike).cells, (cell) => cell.textContent ?? ''))
        );
        const headers = rows[0].map(label);
        output[step.into] = rows.slice(1).map((cells) =>
          Object.fromEntries(step.columns.map((column) => [column.into, clean(cells[headers.indexOf(column.header)] ?? '')]))
        );
        break;
      }
    }
  }
  return output;
}
