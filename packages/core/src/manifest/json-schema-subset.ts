/**
 * The closed subset of JSON Schema used for tool inputs and outputs.
 *
 * Restricting the vocabulary keeps manifests auditable and lets the scanner and
 * the runtime handle every construct exhaustively. Inputs are flat objects of
 * scalars; outputs are flat objects of scalars and lists of flat objects.
 */

import { z } from 'zod';
import { LIMITS } from './limits.js';
import { patternProblem } from './pattern-safety.js';
import { propertyName, safeText } from './primitives.js';

const description = safeText(LIMITS.maxDescriptionLength);

const pattern = z
  .string()
  .min(1)
  .max(LIMITS.maxPatternLength)
  .refine((value) => {
    try {
      new RegExp(value, 'u');
      return true;
    } catch {
      return false;
    }
  }, 'must compile as a Unicode regular expression');

const nonNegativeInt = z.number().int().min(0);
const enumText = z.string().min(1).max(LIMITS.maxTextLength);

function distinct(values: readonly unknown[]): boolean {
  return new Set(values).size === values.length;
}

const StringProperty = z
  .strictObject({
    type: z.literal('string'),
    description,
    minLength: nonNegativeInt.optional(),
    maxLength: nonNegativeInt.optional(),
    pattern: pattern.optional(),
    format: z.enum(['email', 'uri', 'date', 'date-time']).optional(),
    enum: z.array(enumText).min(1).max(LIMITS.maxEnumValues).optional()
  })
  .superRefine((value, ctx) => {
    if (value.minLength !== undefined && value.maxLength !== undefined && value.minLength > value.maxLength) {
      ctx.addIssue({ code: 'custom', message: 'minLength must not exceed maxLength', path: ['minLength'] });
    }
    if (value.enum && !distinct(value.enum)) {
      ctx.addIssue({ code: 'custom', message: 'enum values must be distinct', path: ['enum'] });
    }
    if (value.pattern !== undefined) {
      // Bounded input plus no super-linear constructs keeps matching fast in the runtime.
      if (value.maxLength === undefined || value.maxLength > LIMITS.maxPatternInputLength) {
        ctx.addIssue({ code: 'custom', message: `a pattern needs a maxLength of at most ${LIMITS.maxPatternInputLength}`, path: ['maxLength'] });
      }
      const problem = patternProblem(value.pattern);
      if (problem !== null) {
        ctx.addIssue({ code: 'custom', message: `the pattern is not allowed (${problem}): it could take exponential time to match`, path: ['pattern'] });
      }
    }
  });

function numericProperty<T extends 'integer' | 'number'>(type: T) {
  return z
    .strictObject({
      type: z.literal(type),
      description,
      minimum: z.number().int().optional(),
      maximum: z.number().int().optional(),
      enum: z.array(z.number().int()).min(1).max(LIMITS.maxEnumValues).optional()
    })
    .superRefine((value, ctx) => {
      if (value.minimum !== undefined && value.maximum !== undefined && value.minimum > value.maximum) {
        ctx.addIssue({ code: 'custom', message: 'minimum must not exceed maximum', path: ['minimum'] });
      }
      if (value.enum && !distinct(value.enum)) {
        ctx.addIssue({ code: 'custom', message: 'enum values must be distinct', path: ['enum'] });
      }
    });
}

const BooleanProperty = z.strictObject({
  type: z.literal('boolean'),
  description
});

export const ScalarPropertySchema = z.discriminatedUnion('type', [
  StringProperty,
  numericProperty('integer'),
  numericProperty('number'),
  BooleanProperty
]);

const propertyMap = <V extends z.ZodType>(value: V, min: number) =>
  z.record(propertyName, value).refine((map) => {
    const count = Object.keys(map).length;
    return count >= min && count <= LIMITS.maxProperties;
  }, `must have between ${min} and ${LIMITS.maxProperties} properties`);

const requiredList = z.array(propertyName).max(LIMITS.maxProperties);

/** Reports names in `required` that are not declared in `properties`, and duplicates. */
function checkRequired(
  required: readonly string[] | undefined,
  properties: Readonly<Record<string, unknown>>,
  basePath: (string | number)[],
  ctx: z.RefinementCtx
): void {
  if (!required) return;
  if (!distinct(required)) {
    ctx.addIssue({ code: 'custom', message: 'required names must be distinct', path: basePath });
  }
  required.forEach((name, index) => {
    if (!Object.prototype.hasOwnProperty.call(properties, name)) {
      ctx.addIssue({
        code: 'custom',
        message: `"${name}" is not a declared property`,
        path: [...basePath, index],
        params: { code: 'REQUIRED_NOT_DECLARED' }
      });
    }
  });
}

export const InputSchemaSchema = z
  .strictObject({
    type: z.literal('object'),
    properties: propertyMap(ScalarPropertySchema, 0),
    required: requiredList.optional(),
    anyOf: z
      .array(z.strictObject({ required: requiredList.min(1) }))
      .min(1)
      .max(LIMITS.maxAnyOfAlternatives)
      .optional(),
    additionalProperties: z.literal(false)
  })
  .superRefine((value, ctx) => {
    checkRequired(value.required, value.properties, ['required'], ctx);
    value.anyOf?.forEach((alternative, index) => {
      checkRequired(alternative.required, value.properties, ['anyOf', index, 'required'], ctx);
    });
  });

const RowSchema = z
  .strictObject({
    type: z.literal('object'),
    properties: propertyMap(ScalarPropertySchema, 1),
    required: requiredList,
    additionalProperties: z.literal(false)
  })
  .superRefine((value, ctx) => {
    checkRequired(value.required, value.properties, ['required'], ctx);
  });

export const ListPropertySchema = z.strictObject({
  type: z.literal('array'),
  description,
  items: RowSchema
});

const OutputPropertySchema = z.discriminatedUnion('type', [
  ...ScalarPropertySchema.options,
  ListPropertySchema
]);

export const OutputSchemaSchema = z
  .strictObject({
    type: z.literal('object'),
    properties: propertyMap(OutputPropertySchema, 1),
    required: requiredList,
    additionalProperties: z.literal(false)
  })
  .superRefine((value, ctx) => {
    checkRequired(value.required, value.properties, ['required'], ctx);
  });

export type ScalarProperty = z.infer<typeof ScalarPropertySchema>;
export type ListProperty = z.infer<typeof ListPropertySchema>;
export type InputSchema = z.infer<typeof InputSchemaSchema>;
export type OutputSchema = z.infer<typeof OutputSchemaSchema>;
