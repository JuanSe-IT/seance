/**
 * Target policy and request guard.
 * Feature: mcp-runtime, Properties 9 and 10.
 */
import { describe, expect } from 'vitest';
import { fc, test } from '@fast-check/vitest';
import { isAllowedRequest } from './request-guard.js';
import { checkTarget, classifyAddress, embeddedIpv4, type Resolver } from './target-policy.js';

const octet = fc.integer({ min: 0, max: 255 });
const ipv4 = fc.tuple(octet, octet, octet, octet).map((parts) => parts.join('.'));

/** An independent model of the IPv4 ranges the policy refuses. */
function refusedIpv4(address: string): boolean {
  const [a, b] = address.split('.').map(Number);
  return (
    a === 0 || a === 10 || a === 127 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127) || (a === 192 && b === 0 && address.split('.')[2] === '0') ||
    (a === 198 && (b === 18 || b === 19)) || a >= 224
  );
}

function toMapped(address: string): string {
  const [a, b, c, d] = address.split('.').map(Number);
  return `::ffff:${((a << 8) | b).toString(16)}:${((c << 8) | d).toString(16)}`;
}

const NO_ALLOWANCE = { allowedHosts: [], allowedOrigins: [] };

describe('pbt target policy', () => {
  test.prop([ipv4], { numRuns: 1000 })(
    'pbt Feature: mcp-runtime, Property 10: an IPv4 address is refused exactly when it is non-public',
    (address) => {
      expect(classifyAddress(address) !== 'public').toBe(refusedIpv4(address));
    }
  );

  test.prop([ipv4, fc.boolean()], { numRuns: 500 })(
    'pbt Feature: mcp-runtime, Property 10: an IPv4-mapped IPv6 address is classified as its embedded IPv4 address',
    (address, dotted) => {
      const mapped = dotted ? `::ffff:${address}` : toMapped(address);
      expect(embeddedIpv4(mapped)).toBe(address);
      expect(classifyAddress(mapped)).toBe(classifyAddress(address));
    }
  );

  test.prop([ipv4, fc.boolean(), fc.boolean()], { numRuns: 300 })(
    'pbt Feature: mcp-runtime, Property 10: a non-public target starts only when allowed by host or origin',
    async (address, byHost, byOrigin) => {
      const resolver: Resolver = async () => [{ address, family: 4 }];
      const allowance = {
        allowedHosts: byHost ? ['legacy.internal'] : [],
        allowedOrigins: byOrigin ? ['http://legacy.internal:8080'] : []
      };
      const attempt = checkTarget('http://legacy.internal:8080', allowance, resolver);
      if (refusedIpv4(address) && !byHost && !byOrigin) await expect(attempt).rejects.toMatchObject({ code: 'TARGET_NOT_ALLOWED' });
      else await expect(attempt).resolves.toMatchObject({ origin: 'http://legacy.internal:8080', addresses: [{ address, family: 4 }] });
    }
  );
});

describe('target policy examples', () => {
  test('cloud metadata, loopback, private, link-local and unspecified addresses are refused', () => {
    for (const address of ['169.254.169.254', '127.0.0.1', '10.1.2.3', '192.168.0.10', '172.20.0.1', '0.0.0.0', '::1', '::', 'fe80::1', 'fd00::1', '::ffff:169.254.169.254', '::127.0.0.1']) {
      expect(classifyAddress(address), address).not.toBe('public');
    }
    expect(classifyAddress('93.184.216.34')).toBe('public');
    expect(classifyAddress('2606:4700::1111')).toBe('public');
  });

  test('a hostname that does not resolve is refused', async () => {
    const resolver: Resolver = async () => {
      throw new Error('ENOTFOUND');
    };
    await expect(checkTarget('http://nowhere.test', NO_ALLOWANCE, resolver)).rejects.toMatchObject({ code: 'TARGET_NOT_ALLOWED' });
  });

  test('one non-public answer among public ones is enough to refuse', async () => {
    const resolver: Resolver = async () => [{ address: '93.184.216.34', family: 4 }, { address: '10.0.0.1', family: 4 }];
    await expect(checkTarget('https://mixed.test', NO_ALLOWANCE, resolver)).rejects.toMatchObject({ code: 'TARGET_NOT_ALLOWED' });
  });

  test('an IP literal target is classified without DNS', async () => {
    const resolver: Resolver = async () => {
      throw new Error('must not resolve');
    };
    await expect(checkTarget('http://127.0.0.1:3000', NO_ALLOWANCE, resolver)).rejects.toMatchObject({ code: 'TARGET_NOT_ALLOWED' });
    await expect(checkTarget('http://127.0.0.1:3000', { allowedHosts: ['127.0.0.1'], allowedOrigins: [] }, resolver)).resolves.toBeTruthy();
  });

  test('only http and https targets are accepted', async () => {
    await expect(checkTarget('ftp://files.test', NO_ALLOWANCE)).rejects.toMatchObject({ code: 'TARGET_NOT_ALLOWED' });
  });
});

describe('pbt request guard', () => {
  const TARGET = 'http://legacy.test:3000';
  const urlArb = fc.oneof(
    fc.webUrl({ withQueryParameters: true, withFragments: true }),
    fc.webPath().map((path) => `${TARGET}${path.startsWith('/') ? path : `/${path}`}`),
    fc.constantFrom(
      'file:///etc/passwd',
      'data:text/html,hi',
      'javascript:alert(1)',
      'ftp://legacy.test:3000/',
      'http://legacy.test:3001/',
      'https://legacy.test:3000/',
      'http://user:pw@legacy.test:3000/',
      'http://LEGACY.test:3000/ok',
      'http://169.254.169.254/latest/meta-data/'
    )
  );

  test.prop([urlArb], { numRuns: 1000 })(
    'pbt Feature: mcp-runtime, Property 9: a request passes only with an http(s) scheme and exactly the target origin',
    (url) => {
      let expected = false;
      try {
        const parsed = new URL(url);
        expected =
          (parsed.protocol === 'http:' || parsed.protocol === 'https:') &&
          parsed.username === '' &&
          parsed.password === '' &&
          `${parsed.protocol}//${parsed.host}` === TARGET;
      } catch {
        expected = false;
      }
      expect(isAllowedRequest(url, TARGET)).toBe(expected);
    }
  );
});
