/**
 * Form and query values at the HTTP boundary.
 *
 * With `express.urlencoded({ extended: false })`, a field sent twice arrives as an
 * array, and a missing field as undefined. Validators expect strings, so every
 * value is coerced here: anything that is not a single string becomes ''. The
 * request then fails validation with a 400 page instead of crashing with a 500.
 */
export function field(value: unknown): string {
  return typeof value === 'string' ? value : '';
}
/** Picks the named fields from a parsed body or query, each coerced with `field`. */
export function fields<K extends string>(source: unknown, names: readonly K[]): Record<K, string> {
  const input = (source ?? {}) as Record<string, unknown>;
  const result = {} as Record<K, string>;
  for (const name of names) {
    result[name] = field(input[name]);
  }
  return result;
}
