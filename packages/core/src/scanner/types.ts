/**
 * Public types of the scanner: options, limits, results and progress events.
 */

import type { SpiritManifest } from '../manifest/schema.js';
import { ScanError } from './errors.js';
import type { ScanWarning } from './errors.js';

export interface ScanLimits {
  maxPages: number;
  maxDepth: number;
  maxSubmissions: number;
  maxConfirmations: number;
  actionTimeoutMs: number;
  scanTimeoutMs: number;
  maxPageBytes: number;
  maxResponseBytes: number;
  maxTransferBytes: number;
}

export const DEFAULT_LIMITS: Readonly<ScanLimits> = {
  maxPages: 30,
  maxDepth: 4,
  maxSubmissions: 20,
  maxConfirmations: 3,
  actionTimeoutMs: 10_000,
  scanTimeoutMs: 120_000,
  maxPageBytes: 2 * 1024 * 1024,
  maxResponseBytes: 5 * 1024 * 1024,
  maxTransferBytes: 50 * 1024 * 1024
};

const LIMIT_BOUNDS: Readonly<Record<keyof ScanLimits, readonly [number, number]>> = {
  maxPages: [1, 200],
  maxDepth: [0, 10],
  maxSubmissions: [0, 100],
  maxConfirmations: [0, 5],
  actionTimeoutMs: [1_000, 60_000],
  scanTimeoutMs: [5_000, 600_000],
  maxPageBytes: [1024, 20 * 1024 * 1024],
  maxResponseBytes: [1024, 50 * 1024 * 1024],
  maxTransferBytes: [1024, 500 * 1024 * 1024]
};

/** Merges caller limits with the defaults and checks every bound. */
export function resolveLimits(partial: Partial<ScanLimits> = {}): ScanLimits {
  const limits: ScanLimits = { ...DEFAULT_LIMITS };
  for (const [key, value] of Object.entries(partial) as [keyof ScanLimits, unknown][]) {
    if (!(key in LIMIT_BOUNDS)) {
      throw new ScanError('OPTIONS_INVALID', `unknown limit "${String(key)}"`);
    }
    if (value === undefined) continue;
    const [min, max] = LIMIT_BOUNDS[key];
    if (typeof value !== 'number' || !Number.isInteger(value) || value < min || value > max) {
      throw new ScanError('OPTIONS_INVALID', `limit "${key}" must be an integer between ${min} and ${max}`);
    }
    limits[key] = value;
  }
  return limits;
}

export interface TargetPolicy {
  /** Origins the caller trusts, for example `http://localhost:3000`. Scanned whatever their address. */
  allowedOrigins: readonly string[];
  /** Also scan origins that are not listed, if every address of the host is public. */
  allowPublicHosts?: boolean;
}

export type ScanEvent =
  | { type: 'scan-started'; origin: string }
  | { type: 'page-visited'; path: string; status: number; depth: number }
  | { type: 'form-found'; path: string; fields: number }
  | { type: 'form-submitted'; path: string; status: number; confirmations: number }
  | { type: 'tool-emitted'; name: string; mutating: boolean }
  | { type: 'warning'; warning: ScanWarning }
  | { type: 'scan-finished'; tools: number; pages: number; submissions: number; warnings: number };

export interface ScanOptions {
  startUrl: string;
  policy: TargetPolicy;
  /** Required on purpose: submitting forms changes data in the target. */
  submitForms: boolean;
  /** Canonical UTC instant for `generatedAt`; otherwise taken from `clock`. */
  generatedAt?: string;
  clock?: () => Date;
  /** 6 to 12 letters that make every synthetic value unique; random by default. */
  probeId?: string;
  targetName?: string;
  limits?: Partial<ScanLimits>;
  onProgress?: (event: ScanEvent) => void;
  signal?: AbortSignal;
  /** Resolves a host name to IP addresses. Defaults to the operating system resolver. */
  resolveHost?: (host: string) => Promise<string[]>;
  /** Keep the Chromium sandbox on (default). Turn it off only where a container cannot provide it. */
  chromiumSandbox?: boolean;
}

export interface ScanStats {
  pages: number;
  forms: number;
  submissions: number;
  tools: number;
}

export interface ScanResult {
  manifest: SpiritManifest;
  json: string;
  warnings: ScanWarning[];
  stats: ScanStats;
}
