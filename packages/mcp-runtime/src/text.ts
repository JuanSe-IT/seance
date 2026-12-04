/** Text read from a page is untrusted: normalize it, then compare or convert it strictly. */

/** Trim and collapse every run of whitespace to one space. */
export function normalizeText(text: string): string {
  return text.replace(/\s+/g, ' ').trim();
}

/** Normalize a label or header, and drop one trailing colon. */
export function normalizeLabel(text: string): string {
  const normalized = normalizeText(text);
  return normalized.endsWith(':') ? normalized.slice(0, -1).trimEnd() : normalized;
}

export type ScalarType = 'string' | 'integer' | 'number' | 'boolean';

/** Strict conversion of cell text to a declared type. Returns `undefined` when it does not convert. */
export function convertText(text: string, type: ScalarType): string | number | boolean | undefined {
  switch (type) {
    case 'string':
      return text;
    case 'integer': {
      if (!/^-?\d+$/.test(text)) return undefined;
      const value = Number(text);
      return Number.isSafeInteger(value) ? value : undefined;
    }
    case 'number': {
      if (!/^-?\d+(\.\d+)?$/.test(text)) return undefined;
      const value = Number(text);
      return Number.isFinite(value) ? value : undefined;
    }
    case 'boolean':
      return text === 'true' ? true : text === 'false' ? false : undefined;
  }
}