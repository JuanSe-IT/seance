/**
 * Limits `text` to `max` code points. When it does not fit, keeps the first
 * `max - 1` code points and appends `…`. Never splits a surrogate pair.
 */
export function clip(text: string, max: number): string {
  const limit = Math.max(0, Math.floor(max));
  const points = Array.from(text);
  if (points.length <= limit) return text;
  if (limit === 0) return '';
  return `${points.slice(0, limit - 1).join('')}…`;
}

/** "250 ms" below one second, "1.5 s" otherwise; "n/a" for values that are not finite and >= 0. */
export function formatDuration(ms: number): string {
  if (!Number.isFinite(ms) || ms < 0) return 'n/a';
  if (ms < 1000) return `${Math.round(ms)} ms`;
  return `${(ms / 1000).toFixed(1)} s`;
}

const pad = (n: number): string => String(n).padStart(2, '0');

/** Formats an ISO instant as "YYYY-MM-DD HH:mm UTC"; "unknown time" when it cannot be parsed. */
export function formatInstant(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return 'unknown time';
  const year = String(date.getUTCFullYear()).padStart(4, '0');
  return `${year}-${pad(date.getUTCMonth() + 1)}-${pad(date.getUTCDate())} ${pad(date.getUTCHours())}:${pad(date.getUTCMinutes())} UTC`;
}
