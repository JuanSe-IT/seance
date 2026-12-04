/** Display caps. Values shared with `@seance/core` LIMITS are mirrored, not imported, so the page bundles no core runtime code. */
export const DISPLAY_LIMITS = {
  maxDataBytes: 1024 * 1024,
  maxToolNameLength: 64,
  maxDescriptionLength: 1000,
  maxTextLength: 200,
  maxErrorCodeLength: 64,
  maxReportEntries: 200,
} as const;
