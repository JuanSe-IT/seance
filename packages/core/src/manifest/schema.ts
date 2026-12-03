/**
 * Tool and Spirit Manifest schemas (structure only).
 * Cross-field rules live in `rules.ts` and run after the structure is valid.
 */

import { z } from 'zod';
import { InputSchemaSchema, OutputSchemaSchema } from './json-schema-subset.js';
import { LIMITS } from './limits.js';
import { baseUrl, safeText, semver, toolName, utcInstant } from './primitives.js';
import { StepSchema } from './steps.js';

export const ToolSchema = z.strictObject({
  name: toolName,
  description: safeText(LIMITS.maxDescriptionLength),
  mutating: z.boolean(),
  inputSchema: InputSchemaSchema,
  outputSchema: OutputSchemaSchema,
  steps: z.array(StepSchema).min(1).max(LIMITS.maxSteps)
});

export const SpiritManifestSchema = z.strictObject({
  manifestVersion: z.literal('1'),
  generatedAt: utcInstant,
  scanner: z.strictObject({
    name: safeText(LIMITS.maxTextLength),
    version: semver
  }),
  target: z.strictObject({
    name: safeText(LIMITS.maxTextLength),
    baseUrl
  }),
  tools: z.array(ToolSchema).min(1).max(LIMITS.maxTools)
});

export type Tool = z.infer<typeof ToolSchema>;
export type SpiritManifest = z.infer<typeof SpiritManifestSchema>;
