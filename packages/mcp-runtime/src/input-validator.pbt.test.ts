/**
 * Property-based tests of input validation.
 * Feature: mcp-runtime, Properties 2 (validator part), 3, 4 and 17.
 */
import { describe, expect } from 'vitest';
import { fc, test } from '@fast-check/vitest';
import { parseManifest, type SpiritManifest } from '@seance/core';
import { RuntimeError } from './errors.js';
import { InputValidator } from './input-validator.js';
import { createAjvCompiler, type CompiledSchema, type SchemaCompiler } from './schema-validator.js';
import { argsArb, manifestArb, referenceManifest } from '../test-support/manifests.js';

const compiler = createAjvCompiler();
const CAP = 1000;

function validatorFor(manifest: SpiritManifest, using: SchemaCompiler = compiler) {
  return new InputValidator(manifest, using, { maxStringLength: CAP });
}

function rejection(run: () => unknown): RuntimeError {
  try {
    run();
  } catch (error) {
    if (error instanceof RuntimeError) return error;
    throw error;
  }
  throw new Error('expected a rejection');
}

const caseArb = manifestArb.chain((manifest) =>
  fc.nat({ max: manifest.tools.length - 1 }).chain((index) =>
    argsArb(manifest.tools[index]).map((args) => ({ manifest, tool: manifest.tools[index], args }))
  )
);

/** Breaks a valid argument object in one way. Returns null when the mutation does not apply. */
const MUTATIONS: Record<string, (tool: SpiritManifest['tools'][number], args: Record<string, unknown>, junk: string) => Record<string, unknown> | null> = {
  extraKey: (_tool, args, junk) => ({ ...args, [`zz${junk.length}x`]: junk }),
  missingRequired: (tool, args) => {
    const name = tool.inputSchema.required?.[0];
    if (!name) return null;
    const copy = { ...args };
    delete copy[name];
    return copy;
  },
  wrongType: (tool, args) => {
    const name = Object.keys(tool.inputSchema.properties)[0];
    if (!name) return null;
    const property = tool.inputSchema.properties[name];
    return { ...args, [name]: property.type === 'string' ? 42 : 'not-a-number' };
  },
  oversized: (tool, args, junk) => {
    const name = Object.keys(tool.inputSchema.properties).find((key) => tool.inputSchema.properties[key].type === 'string');
    if (!name) return null;
    return { ...args, [name]: `${junk}${'x'.repeat(CAP + 1)}` };
  }
};

describe('pbt input validation', () => {
  test.prop([caseArb], { numRuns: 200 })('pbt valid arguments pass and keep their values', ({ manifest, tool, args }) => {
    const call = validatorFor(manifest).prepare(tool.name, args);
    expect(call.input).toEqual(args);
  });

  test.prop([caseArb, fc.constantFrom(...Object.keys(MUTATIONS)), fc.string({ minLength: 1, maxLength: 12 })], { numRuns: 300 })(
    'pbt Feature: mcp-runtime, Property 2 (validator): invalid arguments are rejected with INPUT_INVALID',
    ({ manifest, tool, args }, kind, junk) => {
      const broken = MUTATIONS[kind](tool, args, junk);
      fc.pre(broken !== null);
      expect(rejection(() => validatorFor(manifest).prepare(tool.name, broken)).code).toBe('INPUT_INVALID');
    }
  );

  test.prop([caseArb, fc.string({ minLength: 4, maxLength: 12 }).map((s) => `SECRET-${s}`)], { numRuns: 200 })(
    'pbt Feature: mcp-runtime, Property 4: rejected values never appear in the error',
    ({ manifest, tool, args }, secret) => {
      for (const kind of Object.keys(MUTATIONS)) {
        const broken = MUTATIONS[kind](tool, args, secret);
        if (broken === null) continue;
        const error = rejection(() => validatorFor(manifest).prepare(tool.name, broken));
        const text = `${error.message} ${JSON.stringify(error.issues)}`;
        expect(text).not.toContain(secret);
      }
    }
  );

  test.prop([fc.integer({ min: CAP + 1, max: CAP * 20 })], { numRuns: 100 })(
    'pbt Feature: mcp-runtime, Property 3: an oversized string is rejected without evaluating any pattern',
    (length) => {
      let compiled = 0;
      let evaluated = 0;
      const spy: SchemaCompiler = {
        compile(schema) {
          compiled += 1;
          const real: CompiledSchema = compiler.compile(schema);
          return {
            validate(value) {
              evaluated += 1;
              return real.validate(value);
            }
          };
        }
      };
      const manifest = referenceManifest();
      const validator = validatorFor(manifest, spy);
      const error = rejection(() => validator.prepare('search_records', { nameSubstring: 'a'.repeat(length) }));
      expect(error.code).toBe('INPUT_INVALID');
      expect(error.issues).toEqual([{ property: 'nameSubstring', rule: 'maxLength' }]);
      expect(compiled).toBe(manifest.tools.length);
      expect(evaluated).toBe(0);
    }
  );

  test.prop([fc.constantFrom('.', '..')], { numRuns: 10 })(
    'pbt Feature: mcp-runtime, Property 17: a value that breaks a path template is INPUT_INVALID before any browser work',
    (value) => {
      const manifest = parseManifest(
        JSON.stringify({
          ...JSON.parse(JSON.stringify(referenceManifest())),
          tools: [
            {
              name: 'open_record',
              description: 'Open a record by code.',
              mutating: false,
              inputSchema: {
                type: 'object',
                additionalProperties: false,
                properties: { code: { type: 'string', description: 'Record code.', maxLength: 20 } },
                required: ['code']
              },
              outputSchema: {
                type: 'object',
                additionalProperties: false,
                properties: { name: { type: 'string', description: 'Name.' } },
                required: ['name']
              },
              steps: [
                { action: 'goto', path: '/records/{code}' },
                { action: 'extractFields', target: { strategy: 'css', value: 'table' }, fields: [{ label: 'Name', into: 'name' }] }
              ]
            }
          ]
        })
      );
      const error = rejection(() => validatorFor(manifest).prepare('open_record', { code: value }));
      expect(error.code).toBe('INPUT_INVALID');
      expect(error.issues[0].rule).toBe('DOT_SEGMENT');
    }
  );
});

describe('input validation examples', () => {
  const validator = validatorFor(referenceManifest());

  test('omitted arguments are validated as an empty object', () => {
    const error = rejection(() => validator.prepare('search_records', undefined));
    expect(error.code).toBe('INPUT_INVALID');
    expect(error.issues.map((issue) => issue.rule)).toContain('anyOf');
  });

  test('anyOf, enum and pattern are enforced', () => {
    expect(validator.prepare('search_records', { documentNumber: 'DOC001' }).input).toEqual({ documentNumber: 'DOC001' });
    expect(rejection(() => validator.prepare('change_record_status', { documentNumber: 'DOC001', newStatus: 'GONE' })).issues).toEqual([
      { property: 'newStatus', rule: 'enum' }
    ]);
    expect(rejection(() => validator.prepare('search_records', { documentNumber: 'DOC 001' })).issues).toEqual([
      { property: 'documentNumber', rule: 'pattern' }
    ]);
  });

  test('an undeclared key is named generically, never by the caller-supplied name', () => {
    const error = rejection(() => validator.prepare('search_records', { documentNumber: 'DOC001', '<script>': 1 }));
    expect(error.issues).toEqual([{ property: '(undeclared)', rule: 'additionalProperties' }]);
  });

  test('arrays and primitives are not argument objects', () => {
    for (const args of [[], 'text', 7, true]) {
      expect(rejection(() => validator.prepare('search_records', args)).issues).toEqual([{ property: '(arguments)', rule: 'type' }]);
    }
  });

  test('path templates are substituted with percent-encoding', () => {
    const call = validator.prepare('change_record_status', { documentNumber: 'DOC-001', newStatus: 'ARCHIVED' });
    expect(Object.values(call.paths)).toEqual([
      '/records/DOC-001/change-status',
      '/records/DOC-001/change-status/confirm?newStatus=ARCHIVED',
      '/records/DOC-001'
    ]);
  });
});
