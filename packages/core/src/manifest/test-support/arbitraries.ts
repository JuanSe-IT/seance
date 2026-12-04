/**
 * fast-check generators for valid manifests, built constructively from valid
 * parts. They deliberately do not reuse the validator's rules, so a property
 * that says "generated manifests are valid" is a real check of both sides.
 */

import fc from 'fast-check';

/* eslint-disable @typescript-eslint/no-explicit-any */

const LOWER = [...'abcdefghijklmnopqrstuvwxyz'];
const LETTERS = [...'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ'];
const ALNUM = [...'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789'];
const DIGITS = [...'0123456789'];
const TEXT_CHARS = [...'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789 .,:;!?()-_áéíñ'];

export const textArb = (max = 30) =>
  fc.stringOf(fc.constantFrom(...TEXT_CHARS), { minLength: 1, maxLength: max });

const wordArb = fc.stringOf(fc.constantFrom(...LOWER), { minLength: 1, maxLength: 7 });

export const toolNameArb = fc.array(wordArb, { minLength: 1, maxLength: 3 }).map((words) => words.join('_'));

export const propertyNameArb = fc
  .tuple(fc.constantFrom(...LETTERS), fc.stringOf(fc.constantFrom(...ALNUM), { maxLength: 8 }))
  .map(([first, rest]) => first + rest);

/** A scalar property schema together with a generator of values it accepts. */
export interface PropertyCase {
  schema: Record<string, unknown>;
  value: fc.Arbitrary<unknown>;
}

const alnumString = (min: number, max: number) =>
  fc.stringOf(fc.constantFrom(...ALNUM), { minLength: min, maxLength: max });

const PATTERNS: { pattern: string; value: fc.Arbitrary<string> }[] = [
  { pattern: '^[A-Za-z0-9-]+$', value: fc.stringOf(fc.constantFrom(...ALNUM, '-'), { minLength: 1, maxLength: 12 }) },
  {
    pattern: '^\\d{2}/\\d{2}/\\d{4}$',
    value: fc
      .tuple(
        fc.stringOf(fc.constantFrom(...DIGITS), { minLength: 2, maxLength: 2 }),
        fc.stringOf(fc.constantFrom(...DIGITS), { minLength: 2, maxLength: 2 }),
        fc.stringOf(fc.constantFrom(...DIGITS), { minLength: 4, maxLength: 4 })
      )
      .map(([d, m, y]) => `${d}/${m}/${y}`)
  },
  { pattern: '^[a-z]+$', value: wordArb }
];

const FORMATS: Record<string, string> = {
  email: 'user@example.org',
  uri: 'https://example.org/path',
  date: '2024-01-31',
  'date-time': '2024-01-31T10:00:00Z'
};

const stringCase: fc.Arbitrary<PropertyCase> = fc.oneof(
  fc.tuple(textArb(60), fc.uniqueArray(alnumString(1, 8), { minLength: 1, maxLength: 4 })).map(([description, values]) => ({
    schema: { type: 'string', description, enum: values },
    value: fc.constantFrom(...values)
  })),
  fc.tuple(textArb(60), fc.constantFrom(...PATTERNS)).map(([description, { pattern, value }]) => ({
    schema: { type: 'string', description, pattern, maxLength: 20 },
    value
  })),
  fc
    .tuple(textArb(60), fc.integer({ min: 0, max: 3 }), fc.integer({ min: 0, max: 10 }))
    .map(([description, min, extra]) => ({
      schema: { type: 'string', description, minLength: min, maxLength: min + extra },
      value: alnumString(min, min + extra)
    })),
  fc.tuple(textArb(60), fc.constantFrom(...Object.keys(FORMATS))).map(([description, format]) => ({
    schema: { type: 'string', description, format },
    value: fc.constant(FORMATS[format])
  }))
);

const numericCase = (type: 'integer' | 'number'): fc.Arbitrary<PropertyCase> =>
  fc.oneof(
    fc
      .tuple(textArb(60), fc.integer({ min: -1000, max: 1000 }), fc.integer({ min: 0, max: 1000 }))
      .map(([description, min, extra]) => ({
        schema: { type, description, minimum: min, maximum: min + extra },
        value: fc.integer({ min, max: min + extra })
      })),
    fc
      .tuple(textArb(60), fc.uniqueArray(fc.integer({ min: -50, max: 50 }), { minLength: 1, maxLength: 4 }))
      .map(([description, values]) => ({
        schema: { type, description, enum: values },
        value: fc.constantFrom(...values)
      }))
  );

const booleanCase: fc.Arbitrary<PropertyCase> = textArb(60).map((description) => ({
  schema: { type: 'boolean', description },
  value: fc.boolean()
}));

export const scalarCaseArb: fc.Arbitrary<PropertyCase> = fc.oneof(
  stringCase,
  numericCase('integer'),
  numericCase('number'),
  booleanCase
);

/** An input schema, the generator of valid input values, and which names are required. */
export interface InputCase {
  schema: Record<string, unknown>;
  names: string[];
  required: string[];
  value: fc.Arbitrary<Record<string, unknown>>;
}

export const inputCaseArb: fc.Arbitrary<InputCase> = fc
  .uniqueArray(propertyNameArb, { minLength: 1, maxLength: 4 })
  .chain((names) =>
    fc
      .tuple(
        fc.tuple(...names.map(() => scalarCaseArb)),
        fc.subarray(names),
        fc.option(fc.array(fc.subarray(names, { minLength: 1 }), { minLength: 1, maxLength: 2 }), {
          nil: undefined,
          freq: 2
        })
      )
      .map(([cases, required, anyOf]) => {
        const properties = Object.fromEntries(names.map((name, i) => [name, cases[i].schema]));
        const schema: Record<string, unknown> = { type: 'object', properties, additionalProperties: false };
        if (required.length > 0) schema.required = required;
        if (anyOf) schema.anyOf = anyOf.map((alternative) => ({ required: alternative }));

        // With anyOf every property is sent; otherwise required ones are always present
        const value = fc
          .tuple(...names.map((name, i) => fc.tuple(fc.boolean(), cases[i].value).map(([send, v]) => (anyOf || required.includes(name) || send ? [name, v] : null))))
          .map((entries) => Object.fromEntries(entries.filter((entry): entry is [string, unknown] => entry !== null)));
        return { schema, names, required, value };
      })
  );

interface OutputCase {
  schema: Record<string, unknown>;
  scalars: string[];
  list?: { name: string; columns: string[] };
}

const outputCaseArb: fc.Arbitrary<OutputCase> = fc
  .tuple(
    fc.uniqueArray(propertyNameArb, { minLength: 1, maxLength: 4 }),
    fc.boolean(),
    fc.uniqueArray(propertyNameArb, { minLength: 1, maxLength: 3 }),
    textArb(60)
  )
  .map(([names, withList, columns, description]) => {
    const hasList = withList && names.length >= 2;
    const scalars = hasList ? names.slice(0, -1) : names;
    const listName = hasList ? names[names.length - 1] : undefined;
    const scalarSchema = (label: string) => ({ type: 'string', description: label });
    const properties: Record<string, unknown> = Object.fromEntries(scalars.map((name) => [name, scalarSchema(description)]));
    if (listName) {
      properties[listName] = {
        type: 'array',
        description,
        items: {
          type: 'object',
          properties: Object.fromEntries(columns.map((column) => [column, scalarSchema(description)])),
          required: columns,
          additionalProperties: false
        }
      };
    }
    return {
      schema: {
        type: 'object',
        properties,
        required: [...scalars, ...(listName ? [listName] : [])],
        additionalProperties: false
      },
      scalars,
      list: listName ? { name: listName, columns } : undefined
    };
  });

const targetArb: fc.Arbitrary<Record<string, unknown>> = fc.oneof(
  textArb().map((value) => ({ strategy: 'label', value })),
  textArb().map((value) => ({ strategy: 'text', value })),
  textArb().map((value) => ({ strategy: 'css', value })),
  fc.tuple(fc.constantFrom('button', 'link', 'table', 'heading'), textArb()).map(([role, name]) => ({ strategy: 'role', role, name }))
);

const pathArb = (placeholders: string[]) =>
  fc
    .tuple(fc.array(wordArb, { minLength: 1, maxLength: 3 }), fc.subarray(placeholders))
    .map(([segments, used]) => '/' + segments.join('/') + used.map((name) => `/{${name}}`).join(''));

export interface ToolCase {
  tool: Record<string, unknown>;
  input: InputCase;
}

const toolCaseArb = (name: string): fc.Arbitrary<ToolCase> =>
  fc
    .tuple(inputCaseArb, outputCaseArb, textArb(100), fc.boolean(), fc.boolean())
    .chain(([input, output, description, mutating, withWait]) =>
      fc
        .tuple(
          pathArb(input.required),
          pathArb(input.required),
          fc.tuple(...input.names.map(() => targetArb)),
          targetArb,
          fc.tuple(...Array.from({ length: output.scalars.length + (output.list?.columns.length ?? 0) }, () => textArb(20))),
          textArb(20),
          fc.constantFrom<'fail' | 'empty' | undefined>('fail', 'empty', undefined)
        )
        .map(([gotoPath, waitPath, inputTargets, extractTarget, labels, buttonName, onMissing]) => {
          const steps: Record<string, unknown>[] = [{ action: 'goto', path: gotoPath }];
          input.names.forEach((param, i) => {
            const isEnum = Array.isArray((input.schema.properties as any)[param].enum);
            steps.push({ action: isEnum ? 'select' : 'fill', target: inputTargets[i], param });
          });
          steps.push({ action: 'click', target: { strategy: 'role', role: 'button', name: buttonName } });
          if (withWait) steps.push({ action: 'waitForUrl', path: waitPath });
          steps.push({
            action: 'extractFields',
            target: extractTarget,
            fields: output.scalars.map((into, i) => ({ label: labels[i], into }))
          });
          if (output.list) {
            steps.push({
              action: 'extractTable',
              target: { strategy: 'role', role: 'table' },
              into: output.list.name,
              columns: output.list.columns.map((into, i) => ({ header: labels[output.scalars.length + i], into })),
              ...(onMissing ? { onMissing } : {})
            });
          }
          return {
            input,
            tool: {
              name,
              description,
              mutating,
              inputSchema: input.schema,
              outputSchema: output.schema,
              steps
            }
          };
        })
    );

/** A valid manifest as plain JSON, with the input generators of each tool. */
export interface ManifestCase {
  manifest: any;
  inputs: InputCase[];
}

export const manifestCaseArb: fc.Arbitrary<ManifestCase> = fc
  .uniqueArray(toolNameArb, { minLength: 1, maxLength: 3 })
  .chain((names) => fc.tuple(...names.map((name) => toolCaseArb(name))))
  .chain((cases) =>
    fc
      .tuple(
        fc.integer({ min: 946684800000, max: 4102444800000 }).map((time) => new Date(time).toISOString()),
        textArb(30),
        fc.tuple(fc.nat(20), fc.nat(20), fc.nat(20)).map((parts) => parts.join('.')),
        textArb(30),
        fc.constantFrom('http://localhost:3000', 'https://example.org', 'https://legacy.example.org/app', 'http://127.0.0.1:8080')
      )
      .map(([generatedAt, scannerName, version, targetName, baseUrl]) => ({
        manifest: {
          manifestVersion: '1',
          generatedAt,
          scanner: { name: scannerName, version },
          target: { name: targetName, baseUrl },
          tools: cases.map((entry) => entry.tool)
        },
        inputs: cases.map((entry) => entry.input)
      }))
  );

export const manifestArb: fc.Arbitrary<any> = manifestCaseArb.map((entry) => entry.manifest);

/** Deterministic pseudo-random rotation of object keys at every depth (arrays untouched). */
export function shuffleKeys(value: any, seed: number): any {
  if (Array.isArray(value)) return value.map((item) => shuffleKeys(item, seed));
  if (typeof value === 'object' && value !== null) {
    const hash = (key: string) => {
      let h = seed | 0;
      for (const char of key) h = (Math.imul(h, 31) + char.codePointAt(0)!) | 0;
      return h;
    };
    return Object.fromEntries(
      Object.entries(value)
        .sort(([a], [b]) => hash(a) - hash(b))
        .map(([key, entry]) => [key, shuffleKeys(entry, seed)])
    );
  }
  return value;
}

/** Paths of every strict object (everything except the `properties` maps themselves). */
export function strictObjectPaths(value: any, path: (string | number)[] = []): (string | number)[][] {
  if (Array.isArray(value)) return value.flatMap((item, index) => strictObjectPaths(item, [...path, index]));
  if (typeof value !== 'object' || value === null) return [];
  const isPropertyMap = path[path.length - 1] === 'properties';
  const own = isPropertyMap ? [] : [path];
  return [
    ...own,
    ...Object.entries(value).flatMap(([key, entry]) => strictObjectPaths(entry, [...path, key]))
  ];
}

export function getAt(root: any, path: readonly (string | number)[]): any {
  return path.reduce((node, key) => node[key], root);
}

/** A name that is not used as a property name anywhere in the manifest. */
export function freshName(manifest: any): string {
  const text = JSON.stringify(manifest);
  let name = 'ghostName';
  while (text.includes(`"${name}"`)) name += 'x';
  return name;
}
