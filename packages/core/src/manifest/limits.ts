/**
 * Size and count limits for the Spirit Manifest, in one place.
 * Manifests are data the runtime acts on, so every collection and string is bounded.
 */

export const LIMITS = {
  /** Maximum size of manifest JSON text, in bytes. */
  maxJsonBytes: 1024 * 1024,
  maxTools: 50,
  maxSteps: 50,
  maxToolNameLength: 64,
  maxDescriptionLength: 1000,
  /** Labels, locator values, names of scanner and target. */
  maxTextLength: 200,
  maxPathLength: 300,
  maxPatternLength: 200,
  /** A string property with a `pattern` must declare a `maxLength` of at most this. */
  maxPatternInputLength: 200,
  maxEnumValues: 100,
  maxProperties: 30,
  maxFieldsPerStep: 30,
  maxAnyOfAlternatives: 10,
  maxPropertyNameLength: 64
} as const;
