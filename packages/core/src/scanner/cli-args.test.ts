import { describe, expect, it } from 'vitest';
import { parseCliArgs } from './cli-args.js';

const env = {};

describe('summon arguments', () => {
  it('parses a complete command line', () => {
    expect(
      parseCliArgs(
        ['http://localhost:3000/', '--allow-origin', 'http://localhost:3000/x', '--submit-forms', '--out', 'm.json', '--max-pages', '12', '--generated-at', '2026-01-01T00:00:00.000Z', '--name', 'Demo'],
        env
      )
    ).toEqual({
      ok: true,
      options: {
        startUrl: 'http://localhost:3000/',
        allowedOrigins: ['http://localhost:3000'],
        allowPublicHosts: false,
        submitForms: true,
        sandbox: true,
        out: 'm.json',
        maxPages: 12,
        generatedAt: '2026-01-01T00:00:00.000Z',
        targetName: 'Demo'
      }
    });
  });

  it('reads allowed origins from SEANCE_ALLOWED_TARGETS and removes duplicates', () => {
    const parsed = parseCliArgs(['http://a.test/', '--allow-origin', 'http://a.test'], { SEANCE_ALLOWED_TARGETS: 'http://a.test, https://b.test:8443' });
    expect(parsed).toMatchObject({ ok: true, options: { allowedOrigins: ['http://a.test', 'https://b.test:8443'] } });
  });

  it('requires an explicit permission to scan anything', () => {
    expect(parseCliArgs(['http://a.test/'], env)).toMatchObject({ ok: false, message: expect.stringContaining('--allow-origin') });
    expect(parseCliArgs(['https://example.org/', '--allow-public'], env)).toMatchObject({ ok: true, options: { allowPublicHosts: true, allowedOrigins: [] } });
  });

  it.each([
    [[], 'exactly one start URL'],
    [['a', 'b', '--allow-public'], 'exactly one start URL'],
    [['http://a.test/', '--allow-origin', 'ftp://a.test'], 'not an http(s) origin'],
    [['http://a.test/', '--allow-public', '--max-pages', 'ten'], 'whole number'],
    [['http://a.test/', '--bogus'], 'Unknown option']
  ])('rejects %j', (argv, message) => {
    expect(parseCliArgs(argv, env)).toMatchObject({ ok: false, message: expect.stringContaining(message) });
  });

  it('recognizes --help and --no-sandbox', () => {
    expect(parseCliArgs(['--help'], env)).toEqual({ ok: 'help' });
    expect(parseCliArgs(['http://a.test/', '--allow-public', '--no-sandbox'], env)).toMatchObject({ ok: true, options: { sandbox: false } });
  });
});
