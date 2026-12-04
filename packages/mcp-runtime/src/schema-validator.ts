/**
 * JSON Schema validation (draft 2020-12) behind a two-method interface, so the
 * engine can be swapped. Ajv is used because Zod cannot consume the manifest's
 * runtime JSON Schemas.
 *
 * Issues name declared properties and rule keywords only. A property name the
 * caller invented is reported as `(undeclared)`, and values are never reported.
 */
import { Ajv2020, type ErrorObject } from 'ajv/dist/2020.js';
import { FORMATS } from './formats.js';

export interface SchemaIssue {
  property: string;
  rule: string;
}

export interface CompiledSchema {
  /** Returns the failed rules; an empty list means the value is valid. */
  validate(value: unknown): SchemaIssue[];
}

export interface SchemaCompiler {
  compile(schema: object): CompiledSchema;
}

export const UNDECLARED = '(undeclared)';
export const WHOLE_VALUE = '(arguments)';

function declaredNames(schema: object): Set<string> {
  const properties = (schema as { properties?: Record<string, unknown> }).properties ?? {};
  return new Set(Object.keys(properties));
}

function issueFor(error: ErrorObject, declared: Set<string>): SchemaIssue {
  const name = (candidate: string) => (declared.has(candidate) ? candidate : UNDECLARED);
  const top = error.instancePath.split('/').filter((segment) => segment !== '')[0];
  if (top !== undefined) return { property: name(top), rule: error.keyword };
  if (error.keyword === 'required') {
    return { property: name(String((error.params as { missingProperty: unknown }).missingProperty)), rule: 'required' };
  }
  if (error.keyword === 'additionalProperties') return { property: UNDECLARED, rule: 'additionalProperties' };
  return { property: WHOLE_VALUE, rule: error.keyword };
}

export function createAjvCompiler(): SchemaCompiler {
  const ajv = new Ajv2020({
    allErrors: true,
    strictSchema: true,
    strictNumbers: true,
    strictTypes: false,
    strictRequired: false,
    unicodeRegExp: true,
    validateFormats: true,
    logger: false
  });
  for (const [name, check] of Object.entries(FORMATS)) ajv.addFormat(name, { type: 'string', validate: check });

  return {
    compile(schema) {
      const validate = ajv.compile(schema);
      const declared = declaredNames(schema);
      return {
        validate(value) {
          if (validate(value)) return [];
          const seen = new Set<string>();
          const issues: SchemaIssue[] = [];
          for (const error of validate.errors ?? []) {
            const issue = issueFor(error, declared);
            const key = `${issue.property}|${issue.rule}`;
            if (seen.has(key)) continue;
            seen.add(key);
            issues.push(issue);
          }
          return issues;
        }
      };
    }
  };
}
