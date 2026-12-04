/**
 * Target validation: decides, before any request, whether a Start URL may be
 * scanned, and pins the address every connection of the Scan will use.
 */

import { classifyAddress, isIPv4, isIPv6, parseIPv4, parseIPv6 } from './address.js';
import type { AddressClass } from './address.js';
import { ScanError } from './errors.js';
import type { TargetPolicy } from './types.js';

export interface ResolvedTarget {
  /** Normalized Start URL. */
  startUrl: URL;
  /** `scheme://host[:port]` of the Start URL. */
  origin: string;
  /** Host name or IP literal as it appears in the URL, without brackets. */
  host: string;
  port: number;
  /** The single address every connection goes to. */
  pinnedAddress: string;
  addresses: readonly { address: string; kind: AddressClass }[];
}

export type Resolver = (host: string) => Promise<string[]>;

/** Normalizes an origin string for comparison; returns null when it is not an http(s) origin. */
export function normalizeOrigin(text: string): string | null {
  let url: URL;
  try {
    url = new URL(text);
  } catch {
    return null;
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
  if (url.username !== '' || url.password !== '') return null;
  return url.origin;
}

/** Stable order: IPv4 first, then IPv6, each ascending by numeric value. */
export function sortAddresses(addresses: readonly string[]): string[] {
  const key = (address: string): [number, string] => {
    const ipv4 = parseIPv4(address);
    if (ipv4 !== null) return [0, ipv4.toString(16).padStart(8, '0')];
    const ipv6 = parseIPv6(address);
    if (ipv6 !== null) return [1, ipv6.map((group) => group.toString(16).padStart(4, '0')).join('')];
    return [2, address];
  };
  return [...new Set(addresses)].sort((a, b) => {
    const [ka, va] = key(a);
    const [kb, vb] = key(b);
    return ka !== kb ? ka - kb : va < vb ? -1 : va > vb ? 1 : 0;
  });
}

function defaultPort(url: URL): number {
  if (url.port !== '') return Number(url.port);
  return url.protocol === 'https:' ? 443 : 80;
}

/**
 * Validates the Start URL against the policy, resolves its host once and pins one address.
 * Throws ScanError `TARGET_INVALID` or `TARGET_NOT_ALLOWED`.
 */
export async function resolveTarget(startUrl: string, policy: TargetPolicy, resolve: Resolver): Promise<ResolvedTarget> {
  let url: URL;
  try {
    url = new URL(startUrl);
  } catch {
    throw new ScanError('TARGET_INVALID', 'the start URL is not an absolute URL');
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new ScanError('TARGET_INVALID', 'the start URL must use http or https');
  }
  if (url.username !== '' || url.password !== '') {
    throw new ScanError('TARGET_INVALID', 'the start URL must not contain user information');
  }
  url.hash = '';

  const host = url.hostname.startsWith('[') ? url.hostname.slice(1, -1) : url.hostname;
  let resolved: string[];
  if (isIPv4(host) || isIPv6(host)) {
    resolved = [host];
  } else {
    try {
      resolved = await resolve(host);
    } catch {
      throw new ScanError('TARGET_NOT_ALLOWED', `the host "${host}" could not be resolved`);
    }
  }
  const valid = sortAddresses(resolved.filter((address) => isIPv4(address) || isIPv6(address)));
  if (valid.length === 0) {
    throw new ScanError('TARGET_NOT_ALLOWED', `the host "${host}" did not resolve to any address`);
  }

  const addresses = valid.map((address) => ({ address, kind: classifyAddress(address) }));
  const allowedOrigins = new Set(
    policy.allowedOrigins.map(normalizeOrigin).filter((origin): origin is string => origin !== null)
  );
  const listed = allowedOrigins.has(url.origin);
  const allPublic = addresses.every((entry) => entry.kind === 'public');

  if (!listed && !(policy.allowPublicHosts === true && allPublic)) {
    const reason = listed || policy.allowPublicHosts !== true
      ? 'the origin is not on the allow list'
      : 'the host resolves to an address that is not public';
    throw new ScanError('TARGET_NOT_ALLOWED', `target not allowed: ${reason}`);
  }

  return {
    startUrl: url,
    origin: url.origin,
    host,
    port: defaultPort(url),
    pinnedAddress: valid[0],
    addresses
  };
}
