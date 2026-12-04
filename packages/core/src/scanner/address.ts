/**
 * IP address parsing and classification. Pure; no DNS.
 *
 * IPv4-mapped (`::ffff:a.b.c.d`) and NAT64 (`64:ff9b::a.b.c.d`) IPv6 addresses
 * are classified as the IPv4 address they embed, because that is where a
 * connection to them ends up.
 */

export type AddressClass = 'public' | 'loopback' | 'private' | 'link-local' | 'unspecified' | 'reserved';

/** Parses dotted-quad IPv4 (four decimal parts, 0 to 255, no leading zeros). */
export function parseIPv4(text: string): number | null {
  const parts = text.split('.');
  if (parts.length !== 4) return null;
  let value = 0;
  for (const part of parts) {
    if (!/^(0|[1-9][0-9]{0,2})$/.test(part)) return null;
    const octet = Number(part);
    if (octet > 255) return null;
    value = value * 256 + octet;
  }
  return value;
}

/** Parses IPv6 text (with `::` compression and an optional trailing IPv4) into eight 16-bit groups. */
export function parseIPv6(text: string): number[] | null {
  let input = text;
  if (input.startsWith('[') && input.endsWith(']')) input = input.slice(1, -1);
  if (input.includes('%')) return null; // zone ids are not accepted
  if (!/^[0-9A-Fa-f:.]+$/.test(input)) return null;

  // A trailing dotted IPv4 part stands for the last two groups: rewrite it as hex.
  const lastColon = input.lastIndexOf(':');
  if (lastColon === -1) return null;
  const last = input.slice(lastColon + 1);
  if (last.includes('.')) {
    const embedded = parseIPv4(last);
    if (embedded === null) return null;
    const high = Math.floor(embedded / 65536).toString(16);
    const low = (embedded % 65536).toString(16);
    input = `${input.slice(0, lastColon + 1)}${high}:${low}`;
  }

  const halves = input.split('::');
  if (halves.length > 2) return null;
  const parse = (half: string): number[] | null => {
    if (half === '') return [];
    const groups = half.split(':');
    const values: number[] = [];
    for (const group of groups) {
      if (!/^[0-9A-Fa-f]{1,4}$/.test(group)) return null;
      values.push(parseInt(group, 16));
    }
    return values;
  };
  const head = parse(halves[0]);
  if (head === null) return null;

  if (halves.length === 1) {
    const all = head;
    return all.length === 8 ? all : null;
  }
  const rest = parse(halves[1]);
  if (rest === null) return null;
  const known = head.length + rest.length;
  if (known > 7) return null;
  return [...head, ...new Array<number>(8 - known).fill(0), ...rest];
}

const v4 = (a: number, b: number, c: number, d: number) => ((a * 256 + b) * 256 + c) * 256 + d;

const IPV4_RANGES: readonly (readonly [number, number, AddressClass])[] = [
  [v4(0, 0, 0, 0), 8, 'unspecified'],
  [v4(10, 0, 0, 0), 8, 'private'],
  [v4(100, 64, 0, 0), 10, 'private'],
  [v4(127, 0, 0, 0), 8, 'loopback'],
  [v4(169, 254, 0, 0), 16, 'link-local'],
  [v4(172, 16, 0, 0), 12, 'private'],
  [v4(192, 0, 0, 0), 24, 'reserved'],
  [v4(192, 0, 2, 0), 24, 'reserved'],
  [v4(192, 168, 0, 0), 16, 'private'],
  [v4(198, 18, 0, 0), 15, 'reserved'],
  [v4(198, 51, 100, 0), 24, 'reserved'],
  [v4(203, 0, 113, 0), 24, 'reserved'],
  [v4(224, 0, 0, 0), 4, 'reserved'],
  [v4(240, 0, 0, 0), 4, 'reserved']
];

export function classifyIPv4(value: number): AddressClass {
  for (const [base, bits, kind] of IPV4_RANGES) {
    const size = 2 ** (32 - bits);
    if (value >= base && value < base + size) return kind;
  }
  return 'public';
}

function embeddedIPv4(groups: readonly number[]): number | null {
  const zeroPrefix = (count: number) => groups.slice(0, count).every((group) => group === 0);
  const tail = groups[6] * 65536 + groups[7];
  if (zeroPrefix(5) && groups[5] === 0xffff) return tail; // ::ffff:a.b.c.d
  if (groups[0] === 0x64 && groups[1] === 0xff9b && groups.slice(2, 6).every((group) => group === 0)) {
    return tail; // 64:ff9b::a.b.c.d
  }
  return null;
}

export function classifyIPv6(groups: readonly number[]): AddressClass {
  const embedded = embeddedIPv4(groups);
  if (embedded !== null) return classifyIPv4(embedded);
  if (groups.every((group) => group === 0)) return 'unspecified';
  if (groups.slice(0, 7).every((group) => group === 0) && groups[7] === 1) return 'loopback';
  if (groups.slice(0, 6).every((group) => group === 0)) return 'reserved'; // ::a.b.c.d (deprecated)
  const first = groups[0];
  if ((first & 0xfe00) === 0xfc00) return 'private';
  if ((first & 0xffc0) === 0xfe80) return 'link-local';
  if ((first & 0xff00) === 0xff00) return 'reserved';
  if (first === 0x2001 && groups[1] === 0x0db8) return 'reserved';
  // Tunnels that carry an IPv4 address inside: 6to4 (2002::/16) and Teredo (2001:0::/32). Their
  // endpoint depends on a relay, so the scanner cannot tell where a connection ends; never public.
  if (first === 0x2002) return 'reserved';
  if (first === 0x2001 && groups[1] === 0x0000) return 'reserved';
  if (first === 0x0100 && groups.slice(1, 4).every((group) => group === 0)) return 'reserved';
  return 'public';
}

/** Classifies an IPv4 or IPv6 address. Text that is not an address is `reserved` (never public). */
export function classifyAddress(address: string): AddressClass {
  const ipv4 = parseIPv4(address);
  if (ipv4 !== null) return classifyIPv4(ipv4);
  const ipv6 = parseIPv6(address);
  if (ipv6 !== null) return classifyIPv6(ipv6);
  return 'reserved';
}

export function isIPv4(address: string): boolean {
  return parseIPv4(address) !== null;
}

export function isIPv6(address: string): boolean {
  return parseIPv6(address) !== null;
}
