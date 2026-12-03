/**
 * Parsing and validation. `parseManifest` and `validateManifest` share one routine,
 * so the dashboard and the runtime can never disagree.
 */

import { z } from 'zod';
import { ManifestError } from './errors.js';
import type { ManifestIssue, ManifestIssueCode } from './errors.js';
import { LIMITS } from './limits.js';
import { checkRules, pointer } from './rules.js';
import { SpiritManifestSchema } from './schema.js';
import type { SpiritManifest } from './schema.js';

export type ValidationResult =
  | { ok: true; manifest: SpiritManifest }
  | { ok: false; issues: ManifestIssue[] };

const RULE_CODES: ReadonlySet<string> = new Set<ManifestIssueCode>([
  'REQUIRED_NOT_DECLARED'
]);

/** Converts Zod issues into manifest issues; custom issues carry their code in `params`. */
function toManifestIssues(issues: readonly z.core.$ZodIssue[]): ManifestIssue[] {
  const result: ManifestIssue[] = [];

  for (const issue of issues) {
    const path = issue.path.filter((part): part is string | number => typeof part !== 'symbol');

    if (issue.code === 'unrecognized_keys') {
      for (const key of issue.keys) {
        result.push({ path: pointer([...path, key]), code: 'SCHEMA', message: `unknown key "${key}"` });
      }
      continue;
    }

    const params = (issue as { params?: { code?: string } }).params;
    const code: ManifestIssueCode =
      issue.code === 'custom' && params?.code && RULE_CODES.has(params.code)
        ? (params.code as ManifestIssueCode)
        : 'SCHEMA';
    result.push({ path: pointer(path), code, message: issue.message });
  }

  return result;
}

/** Validates an already-parsed value. Never throws. */
export function validateManifest(value: unknown): ValidationResult {
  if (typeof value === 'object' && value !== null && !Array.isArray(value)) {
    const version = (value as Record<string, unknown>).manifestVersion;
    if (version !== undefined && version !== '1') {
      return {
        ok: false,
        issues: [
          {
            path: '/manifestVersion',
            code: 'UNSUPPORTED_VERSION',
            message: `manifestVersion ${JSON.stringify(version)} is not supported; expected "1"`
          }
        ]
      };
    }
  }

  const structure = SpiritManifestSchema.safeParse(value);
  if (!structure.success) {
    return { ok: false, issues: toManifestIssues(structure.error.issues) };
  }

  const ruleIssues = checkRules(structure.data);
  if (ruleIssues.length > 0) return { ok: false, issues: ruleIssues };

  return { ok: true, manifest: structure.data };
}

/** Parses manifest JSON text. Throws ManifestError with a stable code. */
export function parseManifest(json: string): SpiritManifest {
  if (json.length > LIMITS.maxJsonBytes || new TextEncoder().encode(json).byteLength > LIMITS.maxJsonBytes) {
    throw new ManifestError('MANIFEST_TOO_LARGE', `manifest exceeds ${LIMITS.maxJsonBytes} bytes`);
  }

  let value: unknown;
  try {
    value = JSON.parse(json);
  } catch {
    throw new ManifestError('MANIFEST_INVALID_JSON', 'manifest is not valid JSON');
  }

  const result = validateManifest(value);
  if (result.ok) return result.manifest;

  if (result.issues.some((issue) => issue.code === 'UNSUPPORTED_VERSION')) {
    throw new ManifestError('MANIFEST_UNSUPPORTED_VERSION', result.issues[0].message, result.issues);
  }
  throw new ManifestError(
    'MANIFEST_INVALID',
    `manifest is invalid (${result.issues.length} issue${result.issues.length === 1 ? '' : 's'})`,
    result.issues
  );
}
