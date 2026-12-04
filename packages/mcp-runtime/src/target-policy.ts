/**
 * Target host policy, checked once at startup: the Target host must resolve to
 * public addresses only, unless the operator allowed it explicitly.
 *
 * The resolved addresses are returned and pinned: the origin proxy connects only
 * to them, so a later DNS answer cannot move the browser to another address.
 */
import { lookup } from 'node:dns/promises';
import { BlockList, isIP } from 'node:net';
import { StartupError } from './errors.js';
import { httpOrigin } from './request-guard.js';

export type AddressClass = 'public' | 'loopback' | 'private' | 'link-local' | 'unspecified' | 'reserved';

const RANGES: Array<[AddressClass, string, number, 'ipv4' | 'ipv6']> = [
  ['unspecified', '0.0.0.0', 8, 'ipv4'],
  ['loopback', '127.0.0.0', 8, 'ipv4'],
  ['private', '10.0.0.0', 8, 'ipv4'],
  ['private', '172.16.0.0', 12, 'ipv4'],
  ['private', '192.168.0.0', 16, 'ipv4'],
  ['private', '100.64.0.0', 10, 'ipv4'],
  ['link-local', '169.254.0.0', 16, 'ipv4'],
  ['reserved', '192.0.0.0', 24, 'ipv4'],
  ['reserved', '198.18.0.0', 15, 'ipv4'],
  ['reserved', '224.0.0.0', 4, 'ipv4'],
  ['reserved', '240.0.0.0', 4, 'ipv4'],
  ['unspecified', '::', 128, 'ipv6'],
  ['loopback', '::1', 128, 'ipv6'],
  ['reserved', '::', 96, 'ipv6'],
  ['private', 'fc00::', 7, 'ipv6'],
  ['link-local', 'fe80::', 10, 'ipv6'],
  ['reserved', 'ff00::', 8, 'ipv6'],
  ['reserved', '64:ff9b::', 96, 'ipv6'],
  ['reserved', '2002::', 16, 'ipv6']
];

const LISTS = new Map<AddressClass, BlockList>();
for (const [kind, network, prefix, family] of RANGES) {
  if (!LISTS.has(kind)) LISTS.set(kind, new BlockList());
  LISTS.get(kind)!.addSubnet(network, prefix, family);
}

/** The IPv4 address embedded in an IPv4-mapped IPv6 address (`::ffff:a.b.c.d`), if any. */
export function embeddedIpv4(address: string): string | null {
  if (isIP(address) !== 6) return null;
  const canonical = new URL(`http://[${address}]/`).hostname.slice(1, -1).toLowerCase();
  const match = /^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/.exec(canonical);
  if (!match) return null;
  const high = parseInt(match[1], 16);
  const low = parseInt(match[2], 16);
  return [high >> 8, high & 255, low >> 8, low & 255].join('.');
}

export function classifyAddress(address: string): AddressClass {
  const mapped = embeddedIpv4(address);
  const ip = mapped ?? address;
  const family = isIP(ip) === 4 ? 'ipv4' : isIP(ip) === 6 ? 'ipv6' : null;
  if (family === null) return 'reserved';
  if (family === 'ipv4' && ip === '255.255.255.255') return 'reserved';
  for (const [kind, list] of LISTS) {
    if (list.check(ip, family)) return kind;
  }
  return 'public';
}

export interface TargetAllowance {
  /** Hosts named with `--allow-local-target`. */
  allowedHosts: readonly string[];
  /** Origins listed in `SEANCE_ALLOWED_TARGETS`. */
  allowedOrigins: readonly string[];
}

export interface ResolvedTarget {
  origin: string;
  hostname: string;
  /** Addresses the origin proxy may connect to, in resolver order. */
  addresses: readonly { address: string; family: 4 | 6 }[];
}

export type Resolver = (hostname: string) => Promise<{ address: string; family: number }[]>;

const systemResolver: Resolver = (hostname) => lookup(hostname, { all: true, verbatim: true });

/** Hostname without IPv6 brackets, lower case. */
function bareHost(hostname: string): string {
  return hostname.replace(/^\[(.*)\]$/, '$1').toLowerCase();
}

export function isAllowedTarget(origin: string, hostname: string, allowance: TargetAllowance): boolean {
  const host = bareHost(hostname);
  return (
    allowance.allowedHosts.some((allowed) => bareHost(allowed) === host) ||
    allowance.allowedOrigins.some((allowed) => httpOrigin(allowed) === origin)
  );
}

/** Applies the policy. Throws `StartupError('TARGET_NOT_ALLOWED')` when the target is refused. */
export async function checkTarget(
  baseUrl: string,
  allowance: TargetAllowance,
  resolve: Resolver = systemResolver
): Promise<ResolvedTarget> {
  const origin = httpOrigin(baseUrl);
  if (origin === null) throw new StartupError('TARGET_NOT_ALLOWED', 'The target URL must use http: or https:.');
  const hostname = bareHost(new URL(baseUrl).hostname);

  let answers: { address: string; family: number }[];
  if (isIP(hostname)) {
    answers = [{ address: hostname, family: isIP(hostname) }];
  } else {
    try {
      answers = await resolve(hostname);
    } catch {
      answers = [];
    }
  }
  if (answers.length === 0) throw new StartupError('TARGET_NOT_ALLOWED', 'The target host does not resolve.');

  const allowed = isAllowedTarget(origin, hostname, allowance);
  if (!allowed && answers.some((answer) => classifyAddress(answer.address) !== 'public')) {
    throw new StartupError(
      'TARGET_NOT_ALLOWED',
      'The target host resolves to a non-public address. Allow it with --allow-local-target <host> or SEANCE_ALLOWED_TARGETS.'
    );
  }
  return {
    origin,
    hostname,
    addresses: answers.map((answer) => ({ address: answer.address, family: answer.family === 6 ? 6 : 4 }))
  };
}
