/**
 * Feature: scanner, Property 5: Links.
 */

import { describe, expect, it } from 'vitest';
import { fc, test } from '@fast-check/vitest';
import { followableLink } from './links.js';
import { words } from './text.js';
import { containsDestructive } from './vocabulary.js';

const ORIGIN = 'http://legacy.test:3000';

const hrefArb = fc.oneof(
  fc.tuple(
    fc.constantFrom('http://legacy.test:3000', 'https://legacy.test:3000', 'http://legacy.test:3001', 'http://evil.test', 'http://169.254.169.254', 'javascript:', 'mailto:', 'ftp://legacy.test:3000', 'data:'),
    fc.array(fc.constantFrom('records', 'create', 'delete', 'search', 'logout', 'report.pdf', 'a%20b', '..', 'x'), { maxLength: 4 }),
    fc.option(fc.constantFrom('?q=1', '?action=remove', '?page=2'), { nil: '' }),
    fc.option(fc.constantFrom('#top', '#x'), { nil: '' })
  ).map(([base, segments, query, hash]) => `${base}/${segments.join('/')}${query}${hash}`),
  fc.webUrl({ withFragments: true, withQueryParameters: true })
);
const textArb = fc.oneof(fc.constantFrom('Home', 'Delete record', 'Sign out', 'Search', 'Eliminar', ''), fc.string({ maxLength: 20 }));

describe('pbt links', () => {
  test.prop([hrefArb, textArb], { numRuns: 1000 })('pbt 5: a followed link stays on the origin and is not destructive', (href, text) => {
    const path = followableLink(href, text, ORIGIN);
    if (path === null) return;
    const url = new URL(href);
    expect(url.origin).toBe(ORIGIN);
    expect(['http:', 'https:']).toContain(url.protocol);
    expect(path.startsWith('/')).toBe(true);
    expect(path).not.toContain('#');
    expect(containsDestructive(words(decodeURIComponent(path)))).toBe(false);
    expect(containsDestructive(words(text))).toBe(false);
  });
});

describe('link examples', () => {
  it.each([
    ['http://legacy.test:3000/records/create', 'Create', '/records/create'],
    ['http://legacy.test:3000/records/search?x=1#top', 'Search', '/records/search?x=1'],
    ['http://legacy.test:3000/records/DOC1/delete', 'Remove', null],
    ['http://legacy.test:3000/session/sign-out', 'Exit', null],
    ['http://legacy.test:3000/a', 'Log out', null],
    ['http://legacy.test:3000/a', 'Cerrar sesión', null],
    ['http://legacy.test:3000/files/report.PDF', 'Report', null],
    ['http://legacy.test:3001/records', 'Other port', null],
    ['https://legacy.test:3000/records', 'Other scheme', null],
    ['http://user@legacy.test:3000/', 'With user', null]
  ])('%s (%s) -> %j', (href, text, expected) => {
    expect(followableLink(href, text, ORIGIN)).toBe(expected);
  });
});
