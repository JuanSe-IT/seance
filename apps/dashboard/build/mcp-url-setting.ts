/**
 * Validates the optional build-time `VITE_MCP_URL` setting.
 * Unset and empty values are accepted (the page then derives a URL at runtime);
 * any other value must be an absolute http(s) URL.
 * The offending value is never echoed, so a mistyped secret cannot reach build logs.
 */
export function checkMcpUrlSetting(value: string | undefined): void {
  if (value === undefined || value === '') return;

  let protocol: string | undefined;
  try {
    protocol = new URL(value).protocol;
  } catch {
    protocol = undefined;
  }

  if (protocol !== 'http:' && protocol !== 'https:') {
    throw new Error('VITE_MCP_URL must be empty or an absolute http: or https: URL.');
  }
}
