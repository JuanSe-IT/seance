/** Limits and timeouts, in one place. Every value has a default and an upper bound. */
import { StartupError } from './errors.js';

export interface RuntimeConfig {
  maxConcurrentCalls: number;
  maxQueueLength: number;
  stepTimeoutMs: number;
  callTimeoutMs: number;
  /** Cap on any string argument, applied before any `pattern` runs. */
  maxStringLength: number;
  maxExtractedStringLength: number;
  maxRows: number;
  maxResultBytes: number;
  /** Cap on one HTTP response the browser receives from the legacy application. */
  maxResponseBytes: number;
}

export const DEFAULT_CONFIG: RuntimeConfig = {
  maxConcurrentCalls: 2,
  maxQueueLength: 8,
  stepTimeoutMs: 10_000,
  // Below the 60 s origin read timeout of the CDN in front of the hosted /mcp, so the
  // runtime always answers (STEP_TIMEOUT or BUSY) before the CDN gives up with a 504.
  callTimeoutMs: 45_000,
  maxStringLength: 1_000,
  maxExtractedStringLength: 2_000,
  maxRows: 1_000,
  maxResultBytes: 256 * 1024,
  maxResponseBytes: 5 * 1024 * 1024
};

/** Upper bounds a caller may not exceed. */
export const CONFIG_MAXIMUMS: Partial<Record<keyof RuntimeConfig, number>> = {
  maxConcurrentCalls: 8,
  maxQueueLength: 100,
  stepTimeoutMs: 30_000,
  callTimeoutMs: 120_000
};

/** Merges overrides into the defaults. Throws a `USAGE` error for a value out of range. */
export function resolveConfig(overrides: Partial<RuntimeConfig> = {}): RuntimeConfig {
  const config = { ...DEFAULT_CONFIG };
  for (const key of Object.keys(overrides) as (keyof RuntimeConfig)[]) {
    const value = overrides[key];
    if (value === undefined) continue;
    const max = CONFIG_MAXIMUMS[key];
    if (!Number.isSafeInteger(value) || value < 1 || (max !== undefined && value > max)) {
      throw new StartupError('USAGE', `${key} must be an integer between 1 and ${max ?? 'the safe maximum'}`);
    }
    config[key] = value;
  }
  return config;
}