/**
 * The one rule for every browser request: scheme `http:` or `https:` and exactly
 * the Target origin. Used by the context route handler and by the origin proxy,
 * so both layers enforce the same decision.
 */

/** Canonical origin of an absolute URL, or null when it is not an http(s) URL. */
export function httpOrigin(url: string): string | null {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return null;
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
  if (parsed.username !== '' || parsed.password !== '') return null;
  return parsed.origin;
}

export function isAllowedRequest(url: string, targetOrigin: string): boolean {
  const origin = httpOrigin(url);
  return origin !== null && origin === targetOrigin;
}
