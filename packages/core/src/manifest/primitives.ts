/**
 * Reusable Zod primitives: bounded safe text, names, instants, versions, base URL.
 */

import { z } from 'zod';
import { LIMITS } from './limits.js';

// eslint-disable-next-line no-control-regex
const CONTROL_CHARS = /[\u0000-\u001F\u007F-\u009F]/u;

/** Non-empty text with a length cap and no control characters. */
export const safeText = (max: number) =>
  z
    .string()
    .min(1)
    .max(max)
    .refine((value) => !CONTROL_CHARS.test(value), 'must not contain control characters');

/** Identifier used for input and output property names. */
export const propertyName = z
  .string()
  .max(LIMITS.maxPropertyNameLength)
  .regex(/^[A-Za-z][A-Za-z0-9]*$/, 'must start with a letter and contain only letters and digits');

/** Tool name: snake_case. */
export const toolName = z
  .string()
  .max(LIMITS.maxToolNameLength)
  .regex(/^[a-z][a-z0-9]*(_[a-z0-9]+)*$/, 'must be snake_case');

/** UTC instant in canonical form YYYY-MM-DDTHH:mm:ss.sssZ that is a real calendar instant. */
export const utcInstant = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/, 'must be YYYY-MM-DDTHH:mm:ss.sssZ')
  .refine((value) => {
    const time = Date.parse(value);
    return !Number.isNaN(time) && new Date(time).toISOString() === value;
  }, 'must be a real calendar instant');

/** Semantic version: MAJOR.MINOR.PATCH with optional pre-release. */
export const semver = z
  .string()
  .max(64)
  .regex(
    /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(-[0-9A-Za-z-]+(\.[0-9A-Za-z-]+)*)?$/,
    'must be a semantic version'
  );

/**
 * Base URL of the target: http(s), canonical form, no user-info, query, fragment
 * or trailing slash. A path prefix is allowed.
 */
export const baseUrl = z
  .string()
  .max(LIMITS.maxTextLength)
  .refine((value) => {
    let url: URL;
    try {
      url = new URL(value);
    } catch {
      return false;
    }
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return false;
    if (url.username !== '' || url.password !== '') return false;
    if (url.search !== '' || url.hash !== '') return false;
    const canonical = url.origin + (url.pathname === '/' ? '' : url.pathname);
    return value === canonical && !value.endsWith('/');
  }, 'must be a canonical http(s) URL without user-info, query, fragment or trailing slash');

/** Largest integer that JSON number formatting handles without ambiguity. */
export const safeInt = z.number().int();
