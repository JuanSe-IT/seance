/**
 * Input validation. Everything here runs before a browser or a concurrency slot
 * is acquired.
 *
 * Stage 1: string lengths and undeclared keys, with no regular expression involved.
 *   A `pattern` runs on a backtracking engine, so every string is bounded first.
 * Stage 2: JSON Schema validation of the whole input.
 * Stage 3: substitution of every path template, so a value that cannot be placed
 *   safely in a path is rejected here as well.
 */
import { PathSubstitutionError, substitutePath, type SpiritManifest, type Tool } from '@seance/core';
import type { RuntimeConfig } from './config.js';
import { RuntimeError } from './errors.js';
import { UNDECLARED, WHOLE_VALUE, type CompiledSchema, type SchemaCompiler, type SchemaIssue } from './schema-validator.js';

export type InputValue = string | number | boolean;

/** A call that passed validation: the only thing an executor accepts. */
export interface ValidatedCall {
  tool: Tool;
  input: Readonly<Record<string, InputValue>>;
  /** Substituted path of each `goto` and `waitForUrl` step, keyed by step index. */
  paths: Readonly<Record<number, string>>;
}

function reject(issues: readonly SchemaIssue[]): never {
  throw new RuntimeError('INPUT_INVALID', { issues });
}

export class InputValidator {
  private readonly tools = new Map<string, { tool: Tool; schema: CompiledSchema }>();

  constructor(
    manifest: SpiritManifest,
    compiler: SchemaCompiler,
    private readonly config: Pick<RuntimeConfig, 'maxStringLength'>
  ) {
    for (const tool of manifest.tools) {
      this.tools.set(tool.name, { tool, schema: compiler.compile(tool.inputSchema) });
    }
  }

  has(toolName: string): boolean {
    return this.tools.has(toolName);
  }

  /** Returns the validated call, or throws `RuntimeError('INPUT_INVALID')`. */
  prepare(toolName: string, args: unknown): ValidatedCall {
    const entry = this.tools.get(toolName);
    if (!entry) throw new RuntimeError('INPUT_INVALID');
    const { tool, schema } = entry;

    const candidate = args ?? {};
    if (typeof candidate !== 'object' || Array.isArray(candidate)) reject([{ property: WHOLE_VALUE, rule: 'type' }]);
    const input = candidate as Record<string, unknown>;

    const bounded = this.checkLengthsAndKeys(tool, input);
    if (bounded.length > 0) reject(bounded);

    const issues = schema.validate(input);
    if (issues.length > 0) reject(issues);

    const values = input as Record<string, InputValue>;
    return { tool, input: values, paths: substitutePaths(tool, values) };
  }

  private checkLengthsAndKeys(tool: Tool, input: Record<string, unknown>): SchemaIssue[] {
    const declared = tool.inputSchema.properties;
    const issues: SchemaIssue[] = [];
    for (const key of Object.keys(input)) {
      if (!Object.prototype.hasOwnProperty.call(declared, key)) {
        issues.push({ property: UNDECLARED, rule: 'additionalProperties' });
        continue;
      }
      const value = input[key];
      if (typeof value !== 'string') continue;
      const property = declared[key];
      const own = property.type === 'string' ? property.maxLength : undefined;
      const limit = own === undefined ? this.config.maxStringLength : Math.min(own, this.config.maxStringLength);
      if (value.length > limit) issues.push({ property: key, rule: 'maxLength' });
    }
    return issues;
  }
}

function substitutePaths(tool: Tool, input: Record<string, InputValue>): Record<number, string> {
  const paths: Record<number, string> = {};
  tool.steps.forEach((step, index) => {
    if (step.action !== 'goto' && step.action !== 'waitForUrl') return;
    try {
      paths[index] = substitutePath(step.path, input);
    } catch (error) {
      if (error instanceof PathSubstitutionError) {
        throw new RuntimeError('INPUT_INVALID', { issues: [{ property: `path of step ${index}`, rule: error.code }] });
      }
      throw error;
    }
  });
  return paths;
}
