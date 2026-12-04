/**
 * The only surface the step runner may use. The Playwright driver and the test
 * fake both implement it, so step logic never imports a browser.
 *
 * Drivers report failures as `RuntimeError`s with a code and no location; the
 * step runner adds the step index and action.
 */
import type { Target } from '@seance/core';

export interface FieldRow {
  label: string;
  text: string;
}

export interface TableData {
  headers: string[];
  rows: string[][];
}

export interface PageDriver {
  /** Navigates and returns the HTTP status of the final main-frame response. */
  goto(url: string): Promise<{ status: number }>;
  fill(target: Target, value: string): Promise<void>;
  select(target: Target, value: string): Promise<void>;
  /** Clicks, waits for a navigation it starts, and returns that navigation's final status, or null if none. */
  click(target: Target): Promise<{ status: number | null }>;
  /** Waits until the page path and query equal `pathAndQuery`. */
  waitForUrl(pathAndQuery: string): Promise<void>;
  waitForVisible(target: Target): Promise<void>;
  /** Raw label and value text of each row of a two-column table. */
  readFields(target: Target): Promise<FieldRow[]>;
  /**
   * Raw header cells and body rows. With `optional`, an absent table returns null at
   * once instead of waiting. At most `maxRows + 1` body rows are read, so an oversized
   * table is detectable without reading all of it.
   */
  readTable(target: Target, options: { optional: boolean; maxRows: number }): Promise<TableData | null>;
}
