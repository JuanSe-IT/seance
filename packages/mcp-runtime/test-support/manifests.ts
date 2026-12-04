/**
 * Test manifests: the reference manifest of the legacy application, and a
 * fast-check generator of valid manifests built from simple parts. The generator
 * is a model simpler than the runtime: it only composes shapes the manifest
 * contract accepts, and every generated manifest is checked by `parseManifest`.
 */
import { readFileSync } from 'node:fs';
import fc from 'fast-check';
import { parseManifest, serializeManifest, type SpiritManifest } from '@seance/core';

export const referenceText = readFileSync(new URL('../../core/examples/legacy-manifest.json', import.meta.url), 'utf8');

export function referenceManifest(): SpiritManifest {
  return parseManifest(referenceText);
}

/** The reference manifest pointed at another origin (for a legacy app on a random port). */
export function referenceAt(baseUrl: string): SpiritManifest {
  const manifest = structuredClone(referenceManifest());
  manifest.target.baseUrl = baseUrl;
  return parseManifest(serializeManifest(manifest));
}

type Kind = 'text' | 'enum' | 'integer' | 'boolean';

interface InputSpec {
  name: string;
  kind: Kind;
  required: boolean;
  maxLength?: number;
}

const kindArb = fc.constantFrom<Kind>('text', 'enum', 'integer', 'boolean');

const inputsArb = fc
  .array(
    fc.record({ kind: kindArb, required: fc.boolean(), maxLength: fc.option(fc.integer({ min: 1, max: 40 }), { nil: undefined }) }),
    { minLength: 0, maxLength: 4 }
  )
  .map((specs) => specs.map((spec, index): InputSpec => ({ ...spec, name: `in${index}` })));

function propertySchema(spec: InputSpec): Record<string, unknown> {
  switch (spec.kind) {
    case 'text':
      return { type: 'string', description: `Input ${spec.name}.`, ...(spec.maxLength ? { maxLength: spec.maxLength } : {}) };
    case 'enum':
      return { type: 'string', description: `Input ${spec.name}.`, enum: ['A', 'B', 'C'] };
    case 'integer':
      return { type: 'integer', description: `Input ${spec.name}.`, minimum: 0, maximum: 1000 };
    case 'boolean':
      return { type: 'boolean', description: `Input ${spec.name}.` };
  }
}

const toolArb = (index: number) =>
  fc
    .record({
      inputs: inputsArb,
      outputs: fc.integer({ min: 1, max: 3 }),
      withList: fc.boolean(),
      mutating: fc.boolean(),
      withPathParam: fc.boolean(),
      withWait: fc.boolean()
    })
    .map(({ inputs, outputs, withList, mutating, withPathParam, withWait }) => {
      const pathParam = withPathParam ? inputs.find((spec) => spec.required && spec.kind === 'text') : undefined;
      const path = pathParam ? `/tool${index}/{${pathParam.name}}` : `/tool${index}`;
      const steps: unknown[] = [{ action: 'goto', path }];
      for (const spec of inputs) {
        if (spec.kind === 'boolean') continue;
        steps.push({
          action: spec.kind === 'enum' ? 'select' : 'fill',
          target: { strategy: 'label', value: `Field ${spec.name}` },
          param: spec.name
        });
      }
      steps.push({ action: 'click', target: { strategy: 'role', role: 'button', name: 'Submit' } });
      if (withWait) steps.push({ action: 'waitForUrl', path });
      const outputNames = Array.from({ length: outputs }, (_unused, n) => `out${n}`);
      steps.push({
        action: 'extractFields',
        target: { strategy: 'css', value: 'table.fields' },
        fields: outputNames.map((name) => ({ label: `Label ${name}`, into: name }))
      });
      const properties: Record<string, unknown> = Object.fromEntries(
        outputNames.map((name) => [name, { type: 'string', description: `Output ${name}.` }])
      );
      if (withList) {
        steps.push({
          action: 'extractTable',
          target: { strategy: 'css', value: 'table.rows' },
          into: 'rows',
          onMissing: 'empty',
          columns: [{ header: 'Code', into: 'code' }, { header: 'Count', into: 'count' }]
        });
        properties.rows = {
          type: 'array',
          description: 'Rows.',
          items: {
            type: 'object',
            additionalProperties: false,
            properties: {
              code: { type: 'string', description: 'Code.' },
              count: { type: 'integer', description: 'Count.' }
            },
            required: ['code', 'count']
          }
        };
      }
      const required = inputs.filter((spec) => spec.required).map((spec) => spec.name);
      return {
        name: `tool_${index}`,
        description: `Generated tool ${index}.`,
        mutating,
        inputSchema: {
          type: 'object',
          additionalProperties: false,
          properties: Object.fromEntries(inputs.map((spec) => [spec.name, propertySchema(spec)])),
          ...(required.length > 0 ? { required } : {})
        },
        outputSchema: { type: 'object', additionalProperties: false, properties, required: Object.keys(properties) },
        steps
      };
    });

export const manifestArb: fc.Arbitrary<SpiritManifest> = fc
  .integer({ min: 1, max: 4 })
  .chain((count) => fc.tuple(...Array.from({ length: count }, (_unused, index) => toolArb(index))))
  .map((tools) =>
    parseManifest(
      JSON.stringify({
        manifestVersion: '1',
        generatedAt: '2026-01-01T00:00:00.000Z',
        scanner: { name: 'test-generator', version: '0.1.0' },
        target: { name: 'Generated target', baseUrl: 'http://legacy.test:8080' },
        tools
      })
    )
  );

/** A value the input schema of the given property accepts. */
export function valueArb(schema: Record<string, unknown>): fc.Arbitrary<string | number | boolean> {
  if (schema.type === 'boolean') return fc.boolean();
  if (schema.type === 'integer') return fc.integer({ min: 0, max: 1000 });
  if (Array.isArray(schema.enum)) return fc.constantFrom(...(schema.enum as string[]));
  const max = typeof schema.maxLength === 'number' ? schema.maxLength : 40;
  return fc.string({ minLength: 1, maxLength: max }).filter((text) => text !== '.' && text !== '..');
}

/** A valid argument object for a tool: every required input, and each optional input or not. */
export function argsArb(tool: SpiritManifest['tools'][number]): fc.Arbitrary<Record<string, string | number | boolean>> {
  const required = new Set(tool.inputSchema.required ?? []);
  const entries = Object.entries(tool.inputSchema.properties).map(([name, schema]) =>
    fc.tuple(
      fc.constant(name),
      valueArb(schema as Record<string, unknown>),
      required.has(name) ? fc.constant(true) : fc.boolean()
    )
  );
  return fc
    .tuple(...entries)
    .map((items) => Object.fromEntries(items.filter(([, , present]) => present).map(([name, value]) => [name, value])));
}
