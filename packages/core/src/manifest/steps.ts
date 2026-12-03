/**
 * Steps: the ordered browser actions of a tool. A step is a discriminated union
 * on `action`; every action has exactly one shape.
 */

import { z } from 'zod';
import { LIMITS } from './limits.js';
import { pathTemplate } from './paths.js';
import { propertyName, safeText } from './primitives.js';
import { TargetSchema } from './target.js';

const text = safeText(LIMITS.maxTextLength);

const GotoStep = z.strictObject({
  action: z.literal('goto'),
  path: pathTemplate
});

const FillStep = z.strictObject({
  action: z.literal('fill'),
  target: TargetSchema,
  param: propertyName
});

const SelectStep = z.strictObject({
  action: z.literal('select'),
  target: TargetSchema,
  param: propertyName
});

const ClickStep = z.strictObject({
  action: z.literal('click'),
  target: TargetSchema
});

const WaitForUrlStep = z.strictObject({
  action: z.literal('waitForUrl'),
  path: pathTemplate
});

const WaitForVisibleStep = z.strictObject({
  action: z.literal('waitForVisible'),
  target: TargetSchema
});

const ExtractFieldsStep = z.strictObject({
  action: z.literal('extractFields'),
  target: TargetSchema,
  fields: z
    .array(z.strictObject({ label: text, into: propertyName }))
    .min(1)
    .max(LIMITS.maxFieldsPerStep)
});

const ExtractTableStep = z.strictObject({
  action: z.literal('extractTable'),
  target: TargetSchema,
  into: propertyName,
  columns: z
    .array(z.strictObject({ header: text, into: propertyName }))
    .min(1)
    .max(LIMITS.maxFieldsPerStep),
  onMissing: z.enum(['fail', 'empty']).optional()
});

export const StepSchema = z.discriminatedUnion('action', [
  GotoStep,
  FillStep,
  SelectStep,
  ClickStep,
  WaitForUrlStep,
  WaitForVisibleStep,
  ExtractFieldsStep,
  ExtractTableStep
]);

export type Step = z.infer<typeof StepSchema>;
