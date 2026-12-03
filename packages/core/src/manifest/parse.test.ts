import { describe, expect, it } from 'vitest';
import { ManifestError } from './errors.js';
import { parseManifest, validateManifest } from './parse.js';
import { issuesAfter, referenceManifest, referenceText } from './test-support/reference.js';

describe('parseManifest', () => {
  it('parses the reference manifest', () => {
    const manifest = parseManifest(referenceText);
    expect(manifest.tools.map((tool) => tool.name)).toEqual([
      'create_record',
      'search_records',
      'change_record_status'
    ]);
  });

  it('rejects text over 1 MiB before parsing', () => {
    try {
      parseManifest(' '.repeat(1024 * 1024 + 1));
      expect.unreachable();
    } catch (error) {
      expect((error as ManifestError).code).toBe('MANIFEST_TOO_LARGE');
    }
  });

  it('rejects text that is not JSON', () => {
    try {
      parseManifest('{not json');
      expect.unreachable();
    } catch (error) {
      expect(error).toBeInstanceOf(ManifestError);
      expect((error as ManifestError).code).toBe('MANIFEST_INVALID_JSON');
    }
  });

  it('rejects an unsupported version with its own code', () => {
    const manifest = referenceManifest();
    manifest.manifestVersion = '2';
    try {
      parseManifest(JSON.stringify(manifest));
      expect.unreachable();
    } catch (error) {
      expect((error as ManifestError).code).toBe('MANIFEST_UNSUPPORTED_VERSION');
    }
  });

  it('reports every structural issue with MANIFEST_INVALID', () => {
    const manifest = referenceManifest();
    manifest.generatedAt = 'yesterday';
    manifest.tools[0].name = 'Create-Record';
    try {
      parseManifest(JSON.stringify(manifest));
      expect.unreachable();
    } catch (error) {
      const failure = error as ManifestError;
      expect(failure.code).toBe('MANIFEST_INVALID');
      const paths = failure.issues.map((issue) => issue.path);
      expect(paths).toContain('/generatedAt');
      expect(paths).toContain('/tools/0/name');
    }
  });
});

describe('validateManifest', () => {
  it('never throws on non-object input', () => {
    for (const value of [null, undefined, 42, 'text', [], true]) {
      expect(validateManifest(value).ok).toBe(false);
    }
  });

  it('returns UNSUPPORTED_VERSION for a wrong or non-string version', () => {
    for (const version of ['2', 1, null, '']) {
      const result = validateManifest({ ...referenceManifest(), manifestVersion: version });
      expect(result.ok).toBe(false);
      if (!result.ok) expect(result.issues[0].code).toBe('UNSUPPORTED_VERSION');
    }
  });
});

describe('structural rules', () => {
  const codes = (mutate: (manifest: any) => void) => issuesAfter(mutate).map((issue) => issue.code);

  it('rejects unknown keys at every depth, naming the key path', () => {
    expect(issuesAfter((m) => (m.extra = 1))).toContainEqual({ code: 'SCHEMA', path: '/extra' });
    expect(issuesAfter((m) => (m.scanner.extra = 1))).toContainEqual({ code: 'SCHEMA', path: '/scanner/extra' });
    expect(issuesAfter((m) => (m.tools[0].steps[0].extra = 1))).toContainEqual({
      code: 'SCHEMA',
      path: '/tools/0/steps/0/extra'
    });
    expect(issuesAfter((m) => (m.tools[0].inputSchema.properties.fullName.extra = 1))).toContainEqual({
      code: 'SCHEMA',
      path: '/tools/0/inputSchema/properties/fullName/extra'
    });
  });

  it.each([
    ['not a real calendar instant', '2026-02-30T00:00:00.000Z'],
    ['no milliseconds', '2026-01-01T00:00:00Z'],
    ['offset instead of Z', '2026-01-01T00:00:00.000+01:00']
  ])('rejects generatedAt that is %s', (_label, value) => {
    expect(issuesAfter((m) => (m.generatedAt = value))).toContainEqual({ code: 'SCHEMA', path: '/generatedAt' });
  });

  it.each([
    'http://localhost:3000/',
    'http://localhost:3000?x=1',
    'http://localhost:3000#f',
    'http://user:pw@localhost:3000',
    'ftp://localhost',
    'localhost:3000',
    'HTTP://LOCALHOST:3000'
  ])('rejects baseUrl %s', (value) => {
    expect(issuesAfter((m) => (m.target.baseUrl = value))).toContainEqual({ code: 'SCHEMA', path: '/target/baseUrl' });
  });

  it('accepts an https baseUrl with a path prefix', () => {
    expect(issuesAfter((m) => (m.target.baseUrl = 'https://example.org/legacy'))).toEqual([]);
  });

  it.each(['1.0', 'v1.0.0', '01.0.0'])('rejects scanner version %s', (value) => {
    expect(issuesAfter((m) => (m.scanner.version = value))).toContainEqual({ code: 'SCHEMA', path: '/scanner/version' });
  });

  it.each(['Create', 'create-record', '1create', 'create__record', 'create_', ''])('rejects tool name %j', (name) => {
    expect(issuesAfter((m) => (m.tools[0].name = name)).some((i) => i.path === '/tools/0/name')).toBe(true);
  });

  it('rejects control characters and over-long text', () => {
    expect(issuesAfter((m) => (m.tools[0].description = 'bad\u0007text')).length).toBeGreaterThan(0);
    expect(issuesAfter((m) => (m.tools[0].description = 'x'.repeat(1001))).length).toBeGreaterThan(0);
    expect(issuesAfter((m) => (m.tools[0].description = ''))).not.toEqual([]);
  });

  it('requires between 1 and 50 tools and steps', () => {
    expect(issuesAfter((m) => (m.tools = [])).length).toBeGreaterThan(0);
    expect(issuesAfter((m) => (m.tools[0].steps = [])).length).toBeGreaterThan(0);
    expect(
      issuesAfter((m) => {
        const step = m.tools[1].steps[1];
        m.tools[1].steps = [m.tools[1].steps[0], ...Array.from({ length: 50 }, () => step)];
      }).length
    ).toBeGreaterThan(0);
  });

  describe('input and output schemas', () => {
    it('rejects an inconsistent minLength and maxLength', () => {
      expect(
        codes((m) => {
          m.tools[0].inputSchema.properties.fullName.minLength = 50;
          m.tools[0].inputSchema.properties.fullName.maxLength = 5;
        })
      ).toContain('SCHEMA');
    });

    it('rejects a pattern that does not compile, and one that is too long', () => {
      expect(codes((m) => (m.tools[0].inputSchema.properties.fullName.pattern = '('))).toContain('SCHEMA');
      expect(codes((m) => (m.tools[0].inputSchema.properties.fullName.pattern = 'a'.repeat(201)))).toContain('SCHEMA');
    });

    it('rejects duplicate enum values and an unknown format', () => {
      expect(codes((m) => (m.tools[0].inputSchema.properties.status.enum = ['A', 'A']))).toContain('SCHEMA');
      expect(codes((m) => (m.tools[0].inputSchema.properties.fullName.format = 'uuid'))).toContain('SCHEMA');
    });

    it('requires a description on every property', () => {
      expect(codes((m) => delete m.tools[0].inputSchema.properties.fullName.description)).toContain('SCHEMA');
    });

    it('rejects nested objects as inputs and non-integer bounds', () => {
      expect(
        codes((m) => (m.tools[0].inputSchema.properties.nested = { type: 'object', description: 'x' }))
      ).toContain('SCHEMA');
      expect(
        codes((m) => {
          m.tools[0].inputSchema.properties.amount = { type: 'number', description: 'x', minimum: 0.5 };
        })
      ).toContain('SCHEMA');
    });

    it('requires additionalProperties: false', () => {
      expect(codes((m) => (m.tools[0].inputSchema.additionalProperties = true))).toContain('SCHEMA');
    });

    it('reports required and anyOf names that are not declared', () => {
      expect(issuesAfter((m) => m.tools[0].inputSchema.required.push('ghost'))).toContainEqual({
        code: 'REQUIRED_NOT_DECLARED',
        path: '/tools/0/inputSchema/required/5'
      });
      expect(issuesAfter((m) => m.tools[1].inputSchema.anyOf.push({ required: ['ghost'] }))).toContainEqual({
        code: 'REQUIRED_NOT_DECLARED',
        path: '/tools/1/inputSchema/anyOf/2/required/0'
      });
      expect(issuesAfter((m) => m.tools[0].outputSchema.required.push('ghost'))).toContainEqual({
        code: 'REQUIRED_NOT_DECLARED',
        path: '/tools/0/outputSchema/required/6'
      });
    });
  });

  describe('targets and steps', () => {
    it('rejects an unknown action, strategy or role', () => {
      expect(codes((m) => (m.tools[0].steps[0].action = 'evaluate'))).toContain('SCHEMA');
      expect(codes((m) => (m.tools[0].steps[1].target.strategy = 'xpath'))).toContain('SCHEMA');
      expect(codes((m) => (m.tools[0].steps[6].target.role = 'banner'))).toContain('SCHEMA');
    });

    it('rejects a hostile path in goto and waitForUrl', () => {
      expect(codes((m) => (m.tools[0].steps[0].path = '//evil.example/x'))).toContain('SCHEMA');
      expect(codes((m) => (m.tools[0].steps[7].path = '/records/../admin'))).toContain('SCHEMA');
    });

    it('rejects an extractTable with an invalid onMissing', () => {
      expect(codes((m) => (m.tools[1].steps[5].onMissing = 'ignore'))).toContain('SCHEMA');
    });
  });
});
