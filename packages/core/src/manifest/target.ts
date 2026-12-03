/**
 * Targets: where on the page a step acts. Role, label and text locators come
 * before CSS, which is the last resort.
 */

import { z } from 'zod';
import { LIMITS } from './limits.js';
import { safeText } from './primitives.js';

export const ARIA_ROLES = [
  'button',
  'link',
  'textbox',
  'combobox',
  'checkbox',
  'radio',
  'table',
  'heading',
  'row',
  'cell'
] as const;

const text = safeText(LIMITS.maxTextLength);

const RoleTarget = z.strictObject({
  strategy: z.literal('role'),
  role: z.enum(ARIA_ROLES),
  name: text.optional(),
  exact: z.boolean().optional()
});

const LabelTarget = z.strictObject({
  strategy: z.literal('label'),
  value: text,
  exact: z.boolean().optional()
});

const TextTarget = z.strictObject({
  strategy: z.literal('text'),
  value: text,
  exact: z.boolean().optional()
});

const CssTarget = z.strictObject({
  strategy: z.literal('css'),
  value: text
});

export const TargetSchema = z.discriminatedUnion('strategy', [
  RoleTarget,
  LabelTarget,
  TextTarget,
  CssTarget
]);

export type Target = z.infer<typeof TargetSchema>;
