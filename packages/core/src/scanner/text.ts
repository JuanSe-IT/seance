/**
 * Text helpers. Everything read from a page passes through `normalizeText`
 * before it is used, and is treated as data only.
 */

// eslint-disable-next-line no-control-regex
const CONTROL = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F-\u009F\u200B-\u200F\u2028-\u202E\u2060-\u2064\uFEFF]/gu;

/** Collapses whitespace, removes control and invisible formatting characters, trims and caps. */
export function normalizeText(value: string, max = 200): string {
  const cleaned = value.replace(CONTROL, '').replace(/\s+/gu, ' ').trim();
  const chars = Array.from(cleaned);
  return chars.length <= max ? cleaned : chars.slice(0, max).join('').trimEnd();
}

/** Removes the decorations of a form label: trailing colons, asterisks and whitespace. */
export function stripLabelDecorations(label: string): string {
  return label.replace(/[\s:*]+$/u, '').replace(/^[\s*]+/u, '');
}

/** Lower-case ASCII words: diacritics removed, split on anything that is not a letter or digit. */
export function words(text: string): string[] {
  return text
    .normalize('NFKD')
    .replace(/\p{M}+/gu, '')
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((word) => word.length > 0);
}

/** camelCase identifier from text; leading digits are dropped. Returns '' when nothing is left. */
export function camelCase(text: string): string {
  const joined = words(text)
    .map((word, index) => (index === 0 ? word : word[0].toUpperCase() + word.slice(1)))
    .join('')
    .replace(/^[0-9]+/, '');
  return joined.length === 0 ? '' : joined[0].toLowerCase() + joined.slice(1);
}

/** Escapes a value for use as a CSS identifier (the CSS.escape algorithm). */
export function cssEscapeIdentifier(value: string): string {
  const chars = Array.from(value);
  let result = '';
  chars.forEach((char, index) => {
    const code = char.codePointAt(0)!;
    if (code === 0) {
      result += '\uFFFD';
    } else if (
      (code >= 0x1 && code <= 0x1f) ||
      code === 0x7f ||
      (index === 0 && code >= 0x30 && code <= 0x39) ||
      (index === 1 && code >= 0x30 && code <= 0x39 && chars[0] === '-')
    ) {
      result += `\\${code.toString(16)} `;
    } else if (index === 0 && char === '-' && chars.length === 1) {
      result += '\\-';
    } else if (code >= 0x80 || char === '-' || char === '_' || /[0-9A-Za-z]/.test(char)) {
      result += char;
    } else {
      result += `\\${char}`;
    }
  });
  return result;
}

/** A double-quoted CSS string literal for an attribute selector value. */
export function cssString(value: string): string {
  let result = '"';
  for (const char of value) {
    const code = char.codePointAt(0)!;
    if (char === '"' || char === '\\') result += `\\${char}`;
    else if (code < 0x20 || code === 0x7f) result += `\\${code.toString(16)} `;
    else result += char;
  }
  return result + '"';
}

/**
 * Replaces every path segment and query value that contains the Probe ID with
 * `{probe}`, so that warnings and events never carry synthetic values.
 */
export function redactPath(path: string, probeId: string): string {
  const needle = probeId.toLowerCase();
  const hide = (part: string) => {
    let decoded = part;
    try {
      decoded = decodeURIComponent(part);
    } catch {
      // keep the raw part
    }
    return decoded.toLowerCase().includes(needle) || part.toLowerCase().includes(needle) ? '{probe}' : part;
  };
  const queryIndex = path.indexOf('?');
  const pathname = queryIndex === -1 ? path : path.slice(0, queryIndex);
  const query = queryIndex === -1 ? null : path.slice(queryIndex + 1);
  const redactedPath = pathname.split('/').map(hide).join('/');
  if (query === null) return redactedPath;
  const redactedQuery = query
    .split('&')
    .map((pair) => {
      const equals = pair.indexOf('=');
      return equals === -1 ? hide(pair) : `${pair.slice(0, equals)}=${hide(pair.slice(equals + 1))}`;
    })
    .join('&');
  return `${redactedPath}?${redactedQuery}`;
}
