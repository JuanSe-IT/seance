/**
 * Feature: scanner, Property 1: Address classification.
 * Oracle: Node's own `net.BlockList`, an independent subnet implementation.
 */

import { BlockList } from 'node:net';
import { describe, expect, it } from 'vitest';
import { fc, test } from '@fast-check/vitest';
import { classifyAddress, parseIPv4, parseIPv6 } from './address.js';
import type { AddressClass } from './address.js';

const IPV4: readonly [string, number, AddressClass][] = [
  ['0.0.0.0', 8, 'unspecified'], ['10.0.0.0', 8, 'private'], ['100.64.0.0', 10, 'private'],
  ['127.0.0.0', 8, 'loopback'], ['169.254.0.0', 16, 'link-local'], ['172.16.0.0', 12, 'private'],
  ['192.0.0.0', 24, 'reserved'], ['192.0.2.0', 24, 'reserved'], ['192.168.0.0', 16, 'private'],
  ['198.18.0.0', 15, 'reserved'], ['198.51.100.0', 24, 'reserved'], ['203.0.113.0', 24, 'reserved'],
  ['224.0.0.0', 4, 'reserved'], ['240.0.0.0', 4, 'reserved']
];

const IPV6: readonly [string, number, AddressClass][] = [
  ['fc00::', 7, 'private'], ['fe80::', 10, 'link-local'], ['ff00::', 8, 'reserved'],
  ['2001:db8::', 32, 'reserved'], ['100::', 64, 'reserved'],
  ['2002::', 16, 'reserved'], ['2001::', 32, 'reserved']
];

function oracle4(address: string): AddressClass {
  for (const [base, bits, kind] of IPV4) {
    const list = new BlockList();
    list.addSubnet(base, bits, 'ipv4');
    if (list.check(address, 'ipv4')) return kind;
  }
  return 'public';
}

const dotted = (n: number) => [24, 16, 8, 0].map((shift) => (n >>> shift) & 255).join('.');
const ipv4Int = fc.integer({ min: 0, max: 0xffffffff });

describe('pbt address classification', () => {
  test.prop([ipv4Int], { numRuns: 2000 })('pbt 1a: IPv4 classification matches an independent subnet check', (n) => {
    expect(classifyAddress(dotted(n))).toBe(oracle4(dotted(n)));
  });

  test.prop([ipv4Int], { numRuns: 1000 })('pbt 1b: IPv4-mapped and NAT64 forms classify as the embedded IPv4', (n) => {
    const v4 = dotted(n);
    const expected = classifyAddress(v4);
    const high = ((n >>> 16) & 0xffff).toString(16);
    const low = (n & 0xffff).toString(16);
    for (const form of [`::ffff:${v4}`, `::ffff:${high}:${low}`, `64:ff9b::${v4}`, `64:ff9b::${high}:${low}`, `[::ffff:${v4}]`]) {
      expect(classifyAddress(form), form).toBe(expected);
    }
  });

  test.prop([fc.constantFrom(...IPV4), fc.nat()], { numRuns: 500 })(
    'pbt 1c: every IPv4 address inside a listed range gets its class',
    ([base, bits, kind], offset) => {
      const start = parseIPv4(base)!;
      const address = dotted(start + (offset % 2 ** (32 - bits)));
      const inner = IPV4.find(([b, s]) => {
        const list = new BlockList();
        list.addSubnet(b, s, 'ipv4');
        return list.check(address, 'ipv4');
      })!;
      expect(classifyAddress(address)).toBe(inner[2]);
      expect(inner[2]).toBe(oracle4(address));
      void kind;
    }
  );

  const group = fc.integer({ min: 0, max: 0xffff });
  test.prop([fc.array(group, { minLength: 8, maxLength: 8 })], { numRuns: 1000 })(
    'pbt 1d: IPv6 parsing accepts the canonical compressed form; ranges match an independent check',
    (groups) => {
      const full = groups.map((g) => g.toString(16)).join(':');
      const canonical = new URL(`http://[${full}]/`).hostname.slice(1, -1);
      expect(parseIPv6(canonical)).toEqual(groups);
      expect(parseIPv6(full)).toEqual(groups);

      const isMapped = groups.slice(0, 5).every((g) => g === 0) && groups[5] === 0xffff;
      const isNat64 = groups[0] === 0x64 && groups[1] === 0xff9b && groups.slice(2, 6).every((g) => g === 0);
      const isLowZero = groups.slice(0, 6).every((g) => g === 0);
      if (isMapped || isNat64 || isLowZero) return; // covered by 1b and the examples
      let expected: AddressClass = 'public';
      for (const [base, bits, kind] of IPV6) {
        const list = new BlockList();
        list.addSubnet(base, bits, 'ipv6');
        if (list.check(full, 'ipv6')) {
          expected = kind;
          break;
        }
      }
      expect(classifyAddress(canonical)).toBe(expected);
    }
  );
});

describe('address examples', () => {
  it.each([
    ['169.254.169.254', 'link-local'],
    ['127.0.0.1', 'loopback'],
    ['127.255.255.254', 'loopback'],
    ['0.0.0.0', 'unspecified'],
    ['10.1.2.3', 'private'],
    ['172.31.255.255', 'private'],
    ['172.32.0.1', 'public'],
    ['100.100.100.100', 'private'],
    ['8.8.8.8', 'public'],
    ['::1', 'loopback'],
    ['::', 'unspecified'],
    ['::ffff:127.0.0.1', 'loopback'],
    ['::ffff:169.254.169.254', 'link-local'],
    ['64:ff9b::a9fe:a9fe', 'link-local'],
    ['::127.0.0.1', 'reserved'],
    ['fd00::1', 'private'],
    ['fe80::1', 'link-local'],
    ['2606:4700:4700::1111', 'public'],
    // 6to4 wrapping 169.254.169.254, and a Teredo address: tunnels, never public.
    ['2002:a9fe:a9fe::1', 'reserved'],
    ['2001:0:4136:e378:8000:63bf:3fff:fdd2', 'reserved'],
    // Outside the Teredo /32, 2001::/16 stays public.
    ['2001:4860:4860::8888', 'public'],
    ['[::1]', 'loopback']
  ])('%s is %s', (address, kind) => {
    expect(classifyAddress(address)).toBe(kind);
  });

  it.each(['localhost', '', '1.2.3', '01.2.3.4', '256.1.1.1', '1::2::3', 'fe80::1%eth0', '::ffff:1.2.3.999', '12345::'])(
    'treats %j as not an address (never public)',
    (text) => {
      expect(classifyAddress(text)).toBe('reserved');
    }
  );
});
