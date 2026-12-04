/**
 * @seance/core/scanner: turns a legacy web application into a Spirit Manifest.
 * This entry point imports Node and Playwright; `@seance/core` does not.
 */

import { scan } from './scan.js';
import type { ScanOptions, ScanResult } from './types.js';

export interface Scanner {
  scan(options: ScanOptions): Promise<ScanResult>;
}

/** The Playwright-based scanner. */
export const scanner: Scanner = { scan };

export { scan };
export { toLocator } from './locators.js';
export { classifyAddress } from './address.js';
export type { AddressClass } from './address.js';
export { resolveTarget, normalizeOrigin } from './target-policy.js';
export type { ResolvedTarget } from './target-policy.js';
export { ScanError } from './errors.js';
export type { ScanErrorCode, ScanWarning, ScanWarningCode } from './errors.js';
export { DEFAULT_LIMITS } from './types.js';
export type { ScanEvent, ScanLimits, ScanOptions, ScanResult, ScanStats, TargetPolicy } from './types.js';
export { compile, SCANNER_NAME, SCANNER_VERSION } from './compile/compile.js';
export type { Observation } from './observation.js';
