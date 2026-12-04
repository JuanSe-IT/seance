/**
 * Exorcism fixtures: one valid input per tool, keyed by tool name. Values may
 * contain the unique token, replaced by one fresh value per run, so mutating tools
 * can run again and again against the same application.
 *
 * Fixtures are required: a pattern such as `^\d{2}/\d{2}/\d{4}$` describes a shape,
 * and a value derived from it would not be a real date the application accepts.
 */
import { readFile } from 'node:fs/promises';
import { StartupError } from '../errors.js';

export const UNIQUE_PLACEHOLDER = '{{unique}}';

export type Fixtures = Readonly<Record<string, Record<string, unknown>>>;

const MAX_FIXTURE_BYTES = 256 * 1024;

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

export function parseFixtures(text: string): Fixtures {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    throw new StartupError('FIXTURE_INVALID_JSON', 'The fixture file is not valid JSON.');
  }
  if (!isPlainObject(value) || !Object.values(value).every(isPlainObject)) {
    throw new StartupError('FIXTURE_INVALID_JSON', 'The fixture file must map each tool name to an input object.');
  }
  return value as Fixtures;
}

export async function loadFixtures(path: string): Promise<Fixtures> {
  let text: string;
  try {
    text = await readFile(path, 'utf8');
  } catch {
    throw new StartupError('FIXTURE_UNREADABLE', 'The fixture file cannot be read.');
  }
  if (Buffer.byteLength(text, 'utf8') > MAX_FIXTURE_BYTES) {
    throw new StartupError('FIXTURE_INVALID_JSON', 'The fixture file is too large.');
  }
  return parseFixtures(text);
}

/** A fresh numeric string for the unique token: milliseconds plus a random suffix. */
export function freshUnique(now: number = Date.now(), random: number = Math.random()): string {
  return `${now}${Math.floor(random * 1000)
    .toString()
    .padStart(3, '0')}`;
}

/** Replaces the unique token in every string value of an input (inputs are flat). */
export function applyUnique(input: Record<string, unknown>, unique: string): Record<string, unknown> {
  return Object.fromEntries(
    Object.entries(input).map(([key, value]) => [key, typeof value === 'string' ? value.split(UNIQUE_PLACEHOLDER).join(unique) : value])
  );
}
