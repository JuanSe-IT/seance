export interface ClipboardLike {
  writeText(text: string): Promise<void>;
}

/**
 * Copies text with the async clipboard; when that is unavailable or rejected,
 * runs the selection fallback and reports 'manual'. Never rejects.
 */
export async function copyText(
  text: string,
  clipboard: ClipboardLike | undefined,
  selectFallback: () => void,
): Promise<'copied' | 'manual'> {
  if (clipboard !== undefined) {
    try {
      await clipboard.writeText(text);
      return 'copied';
    } catch {
      // permission denied or insecure context: fall through to manual copy
    }
  }
  try {
    selectFallback();
  } catch {
    // the text stays visible and selectable by hand
  }
  return 'manual';
}
