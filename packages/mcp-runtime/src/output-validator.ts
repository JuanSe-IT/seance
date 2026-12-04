/**
 * Output validation. Page content is untrusted, so the caps are checked before
 * the schema, and a result over a cap is rejected, never truncated.
 */
import type { SpiritManifest } from '@seance/core';
import type { RuntimeConfig } from './config.js';
import { RuntimeError } from './errors.js';
import type { CompiledSchema, SchemaCompiler } from './schema-validator.js';

export type OutputCaps = Pick<RuntimeConfig, 'maxExtractedStringLength' | 'maxRows' | 'maxResultBytes'>;

function withinCaps(value: unknown, caps: OutputCaps): boolean {
  if (typeof value === 'string') return value.length <= caps.maxExtractedStringLength;
  if (Array.isArray(value)) return value.length <= caps.maxRows && value.every((item) => withinCaps(item, caps));
  if (value !== null && typeof value === 'object') return Object.values(value).every((item) => withinCaps(item, caps));
  return true;
}

export class OutputValidator {
  private readonly schemas = new Map<string, CompiledSchema>();

  constructor(
    manifest: SpiritManifest,
    compiler: SchemaCompiler,
    private readonly caps: OutputCaps
  ) {
    for (const tool of manifest.tools) this.schemas.set(tool.name, compiler.compile(tool.outputSchema));
  }

  /** Throws `RuntimeError('OUTPUT_INVALID')` when the output is over a cap or does not match the schema. */
  check(toolName: string, output: unknown): void {
    const schema = this.schemas.get(toolName);
    if (!schema || !withinCaps(output, this.caps)) throw new RuntimeError('OUTPUT_INVALID');
    if (Buffer.byteLength(JSON.stringify(output), 'utf8') > this.caps.maxResultBytes) {
      throw new RuntimeError('OUTPUT_INVALID');
    }
    if (schema.validate(output).length > 0) throw new RuntimeError('OUTPUT_INVALID');
  }
}
