/**
 * Path templates: relative paths with `{param}` placeholders.
 *
 * A template can only address the target origin: it starts with a single `/`,
 * and substitution percent-encodes every value, so an input can never add a
 * path segment, a query parameter or a host.
 */

import { z } from 'zod';
import { PathSubstitutionError } from './errors.js';
import { LIMITS } from './limits.js';

const PLACEHOLDER = /\{([A-Za-z][A-Za-z0-9]*)\}/g;
const ALLOWED_CHARS = /^\/(?!\/)[A-Za-z0-9/?&=%._~{}-]*$/;

function splitPathAndQuery(path: string): { pathname: string; query: string | null } {
  const index = path.indexOf('?');
  return index === -1
    ? { pathname: path, query: null }
    : { pathname: path.slice(0, index), query: path.slice(index + 1) };
}

/** True when a path segment is `.` or `..`, including percent-encoded dots. */
function isDotSegment(segment: string): boolean {
  const decoded = segment.replace(/%2e/gi, '.');
  return decoded === '.' || decoded === '..';
}

/** Validates the shape of a template. Returns a message, or null when valid. */
export function checkPathTemplate(path: string): string | null {
  if (path.length > LIMITS.maxPathLength) return 'path is too long';
  if (!ALLOWED_CHARS.test(path)) {
    return 'path must start with a single "/" and use only letters, digits and / ? & = % . _ ~ - { }';
  }
  const withoutPlaceholders = path.replace(PLACEHOLDER, '');
  if (/[{}]/.test(withoutPlaceholders)) return 'malformed placeholder';
  if (/%(?![0-9A-Fa-f]{2})/.test(withoutPlaceholders)) return 'invalid percent-encoding';
  if (/%(2e|2f|5c)/i.test(withoutPlaceholders)) {
    return 'encoded dots, slashes and backslashes are not allowed';
  }
  const { pathname } = splitPathAndQuery(withoutPlaceholders);
  if (pathname.split('/').some(isDotSegment)) return 'dot segments are not allowed';
  return null;
}

/** Path template schema used by `goto` and `waitForUrl`. */
export const pathTemplate = z.string().superRefine((value, ctx) => {
  const problem = checkPathTemplate(value);
  if (problem) ctx.addIssue({ code: 'custom', message: problem });
});

/** Distinct placeholder names, in order of first appearance. */
export function extractPlaceholders(template: string): string[] {
  const names: string[] = [];
  for (const match of template.matchAll(PLACEHOLDER)) {
    if (!names.includes(match[1])) names.push(match[1]);
  }
  return names;
}

/**
 * Replaces every placeholder with its percent-encoded value.
 * Rejects missing or empty values and any value that would turn a path segment
 * into `.` or `..` (browsers resolve those, which would leave the intended path).
 */
export function substitutePath(
  template: string,
  values: Readonly<Record<string, string | number | boolean>>
): string {
  const problem = checkPathTemplate(template);
  if (problem) throw new PathSubstitutionError('INVALID_TEMPLATE', problem);

  const result = template.replace(PLACEHOLDER, (_whole, name: string) => {
    if (!Object.prototype.hasOwnProperty.call(values, name)) {
      throw new PathSubstitutionError('MISSING_VALUE', `no value for placeholder "${name}"`);
    }
    const text = String(values[name]);
    if (text === '') {
      throw new PathSubstitutionError('EMPTY_VALUE', `empty value for placeholder "${name}"`);
    }
    return encodeURIComponent(text);
  });

  const { pathname } = splitPathAndQuery(result);
  if (pathname.split('/').some(isDotSegment)) {
    throw new PathSubstitutionError('DOT_SEGMENT', 'substitution would create a "." or ".." segment');
  }
  return result;
}
