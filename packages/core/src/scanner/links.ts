/**
 * Which links the crawler follows. Pure.
 */

import { words } from './text.js';
import { containsDestructive, NON_PAGE_EXTENSIONS } from './vocabulary.js';

/**
 * Returns the path and query (no fragment) of a link the crawler may follow,
 * or null. A link is followed only if it stays on the Target origin over
 * http(s), points to a page rather than a file, and has no destructive word
 * in its path, query or text.
 */
export function followableLink(href: string, text: string, origin: string): string | null {
  let url: URL;
  try {
    url = new URL(href);
  } catch {
    return null;
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
  if (url.origin !== origin) return null;
  if (url.username !== '' || url.password !== '') return null;

  const lastSegment = url.pathname.split('/').pop() ?? '';
  const dot = lastSegment.lastIndexOf('.');
  if (dot > 0 && NON_PAGE_EXTENSIONS.has(lastSegment.slice(dot + 1).toLowerCase())) return null;

  let decoded = url.pathname + url.search;
  try {
    decoded = decodeURIComponent(decoded);
  } catch {
    // keep the encoded form
  }
  if (containsDestructive(words(decoded)) || containsDestructive(words(text))) return null;

  return url.pathname + url.search;
}
