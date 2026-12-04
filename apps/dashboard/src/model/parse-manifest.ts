import type { SpiritManifest } from '@seance/core';
import { DISPLAY_LIMITS } from '../limits.js';
import { failure, success, type LoadResult } from './load-result.js';

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isStringArray(value: unknown): boolean {
  return Array.isArray(value) && value.every((item) => typeof item === 'string');
}

/** A schema whose `properties` is an object of objects with a string `type`; `required` is optional. */
function isRenderableSchema(value: unknown): boolean {
  if (!isRecord(value) || !isRecord(value.properties)) return false;
  for (const property of Object.values(value.properties)) {
    if (!isRecord(property) || typeof property.type !== 'string') return false;
  }
  return value.required === undefined || isStringArray(value.required);
}

function isRenderableTool(value: unknown): boolean {
  return (
    isRecord(value) &&
    typeof value.name === 'string' &&
    typeof value.description === 'string' &&
    typeof value.mutating === 'boolean' &&
    isRenderableSchema(value.inputSchema) &&
    isRenderableSchema(value.outputSchema)
  );
}

/** Checks only what the page reads. Full validation belongs to `@seance/core`. */
export function isRenderableManifest(value: unknown): value is SpiritManifest {
  if (!isRecord(value)) return false;
  if (value.manifestVersion !== '1' || typeof value.generatedAt !== 'string') return false;
  if (!isRecord(value.target)) return false;
  if (typeof value.target.name !== 'string' || typeof value.target.baseUrl !== 'string') return false;
  return Array.isArray(value.tools) && value.tools.length > 0 && value.tools.every(isRenderableTool);
}

/** Never throws. Check order: MISSING, TOO_LARGE, INVALID_JSON, INVALID_SHAPE. */
export function parseManifestText(text: string | undefined): LoadResult<SpiritManifest> {
  if (text === undefined) return failure('manifest', 'MISSING');
  if (new TextEncoder().encode(text).length > DISPLAY_LIMITS.maxDataBytes) {
    return failure('manifest', 'TOO_LARGE');
  }
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return failure('manifest', 'INVALID_JSON');
  }
  if (!isRenderableManifest(value)) return failure('manifest', 'INVALID_SHAPE');
  return success(value);
}
