/**
 * Feature: scanner, Property 2: Target policy decides before any request.
 * Feature: scanner, Property 3: Deterministic pin.
 */

import { describe, expect, it } from 'vitest';
import { fc, test } from '@fast-check/vitest';
import { classifyAddress } from './address.js';
import { ScanError } from './errors.js';
import { resolveTarget, sortAddresses } from './target-policy.js';

const PUBLIC = ['8.8.8.8', '1.1.1.1', '93.184.216.34', '2606:4700:4700::1111'];
const NOT_PUBLIC = ['127.0.0.1', '10.0.0.5', '169.254.169.254', '192.168.1.1', '::1', 'fd00::1', '::ffff:10.0.0.1', '0.0.0.0'];
const HOSTS = ['legacy.example', 'intranet.local', 'app.test'];

async function outcome(promise: Promise<unknown>): Promise<'ok' | string> {
  try {
    await promise;
    return 'ok';
  } catch (error) {
    return (error as ScanError).code;
  }
}

describe('pbt target policy', () => {
  test.prop(
    [
      fc.constantFrom('http', 'https'),
      fc.constantFrom(...HOSTS),
      fc.option(fc.integer({ min: 1, max: 65535 }), { nil: undefined }),
      fc.uniqueArray(fc.constantFrom(...PUBLIC, ...NOT_PUBLIC), { minLength: 1, maxLength: 4 }),
      fc.boolean(),
      fc.boolean()
    ],
    { numRuns: 300 }
  )('pbt 2: accepts exactly when listed, or public hosts are allowed and every address is public', async (scheme, host, port, addresses, listed, allowPublic) => {
    const startUrl = `${scheme}://${host}${port !== undefined ? `:${port}` : ''}/start`;
    const origin = new URL(startUrl).origin;
    const policy = { allowedOrigins: listed ? [origin] : ['http://other.example'], allowPublicHosts: allowPublic };
    const result = await outcome(resolveTarget(startUrl, policy, async () => addresses));
    const allPublic = addresses.every((address) => classifyAddress(address) === 'public');
    expect(result).toBe(listed || (allowPublic && allPublic) ? 'ok' : 'TARGET_NOT_ALLOWED');
  });

  test.prop([fc.uniqueArray(fc.constantFrom(...PUBLIC, ...NOT_PUBLIC), { minLength: 1, maxLength: 6 }), fc.integer()], { numRuns: 300 })(
    'pbt 3: the pinned address does not depend on resolver order and prefers IPv4',
    async (addresses, seed) => {
      const shuffled = [...addresses].sort((a, b) => ((a.length * 31 + seed) % 7) - ((b.length * 31 + seed) % 7));
      const policy = { allowedOrigins: ['http://legacy.example'] };
      const one = await resolveTarget('http://legacy.example/', policy, async () => addresses);
      const two = await resolveTarget('http://legacy.example/', policy, async () => shuffled);
      expect(one.pinnedAddress).toBe(two.pinnedAddress);
      if (addresses.some((address) => !address.includes(':'))) expect(one.pinnedAddress.includes(':')).toBe(false);
    }
  );
});

describe('target policy examples', () => {
  const listed = { allowedOrigins: ['http://localhost:3000'] };
  const resolver = async () => ['127.0.0.1'];

  it.each([
    ['ftp://localhost:3000/', 'TARGET_INVALID'],
    ['file:///etc/passwd', 'TARGET_INVALID'],
    ['javascript:alert(1)', 'TARGET_INVALID'],
    ['data:text/html,hi', 'TARGET_INVALID'],
    ['http://user:pw@localhost:3000/', 'TARGET_INVALID'],
    ['not a url', 'TARGET_INVALID'],
    ['http://169.254.169.254/latest/meta-data/', 'TARGET_NOT_ALLOWED'],
    ['http://0x7f.1:3000/', 'TARGET_NOT_ALLOWED'],
    ['http://2130706433/', 'TARGET_NOT_ALLOWED'],
    ['http://[::ffff:127.0.0.1]:3000/', 'TARGET_NOT_ALLOWED']
  ])('rejects %s with %s', async (url, code) => {
    expect(await outcome(resolveTarget(url, { ...listed, allowPublicHosts: true }, resolver))).toBe(code);
  });

  it('accepts a listed loopback origin and pins its address', async () => {
    const target = await resolveTarget('http://localhost:3000/#x', listed, async () => ['::1', '127.0.0.1']);
    expect(target.origin).toBe('http://localhost:3000');
    expect(target.pinnedAddress).toBe('127.0.0.1');
    expect(target.port).toBe(3000);
    expect(target.startUrl.hash).toBe('');
  });

  it('does not call the resolver for an IP literal', async () => {
    let calls = 0;
    const target = await resolveTarget('http://127.0.0.1:3000/', { allowedOrigins: ['http://127.0.0.1:3000'] }, async () => {
      calls++;
      return [];
    });
    expect(calls).toBe(0);
    expect(target.pinnedAddress).toBe('127.0.0.1');
  });

  it('rejects a host that does not resolve, or resolves to nothing', async () => {
    expect(await outcome(resolveTarget('http://localhost:3000/', listed, async () => { throw new Error('ENOTFOUND'); }))).toBe('TARGET_NOT_ALLOWED');
    expect(await outcome(resolveTarget('http://localhost:3000/', listed, async () => []))).toBe('TARGET_NOT_ALLOWED');
  });

  it('compares allowed origins after normalization', async () => {
    const policy = { allowedOrigins: ['HTTP://LOCALHOST:3000/some/path'] };
    expect(await outcome(resolveTarget('http://localhost:3000/', policy, resolver))).toBe('ok');
    expect(await outcome(resolveTarget('http://localhost:3001/', policy, resolver))).toBe('TARGET_NOT_ALLOWED');
    expect(await outcome(resolveTarget('https://localhost:3000/', policy, resolver))).toBe('TARGET_NOT_ALLOWED');
  });

  it('sorts IPv4 before IPv6, each ascending, without duplicates', () => {
    expect(sortAddresses(['::1', '10.0.0.2', '10.0.0.10', '127.0.0.1', '10.0.0.2', 'fe80::1'])).toEqual([
      '10.0.0.2', '10.0.0.10', '127.0.0.1', '::1', 'fe80::1'
    ]);
  });
});
