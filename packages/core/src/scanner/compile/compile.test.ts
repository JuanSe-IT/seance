import { describe, expect, it } from 'vitest';
import { parseManifest } from '../../manifest/parse.js';
import { referenceText } from '../../manifest/test-support/reference.js';
import { ScanError } from '../errors.js';
import { legacyObservation } from '../test-support/legacy-observation.js';
import { contract } from '../test-support/skeleton.js';
import { compile, siteName } from './compile.js';

const generatedAt = '2026-01-01T00:00:00.000Z';

describe('compiling the observation of Registro Civil 1999', () => {
  const { manifest, json, warnings } = compile(legacyObservation('Qwerty'), { generatedAt });
  const byName = Object.fromEntries(manifest.tools.map((tool) => [tool.name, tool]));

  it('emits the three flows in discovery order, with no warnings', () => {
    expect(manifest.tools.map((tool) => tool.name)).toEqual(['create_record', 'search_records', 'change_record_status']);
    expect(warnings).toEqual([]);
    expect(manifest.target).toEqual({ name: 'Registro Civil 1999', baseUrl: 'http://localhost:3000' });
  });

  it('matches the reference manifest on names, flags, inputs and steps', () => {
    const reference = contract(parseManifest(referenceText));
    const scanned = contract(manifest);
    // The reference marks search inputs optional through anyOf; the scanner never emits anyOf.
    expect(scanned).toEqual(reference);
  });

  it('records the expected, justified differences from the reference', () => {
    const create = byName.create_record;
    // Keys are in canonical (sorted) order after serialization.
    expect(Object.keys(create.outputSchema.properties)).toEqual(['birthDate', 'birthplace', 'created', 'documentNumber', 'fullName', 'status']);
    expect(create.steps.at(-1)).toMatchObject({ action: 'extractFields', fields: expect.arrayContaining([{ label: 'Created', into: 'created' }]) });
    expect(byName.change_record_status.outputSchema.required).toHaveLength(6);
    expect(byName.search_records.inputSchema.anyOf).toBeUndefined();
    expect(create.inputSchema.properties.documentNumber).toEqual({ type: 'string', description: 'Document Number.' });
  });

  it('infers the date pattern from the label and lists select options with their texts', () => {
    const properties = byName.create_record.inputSchema.properties;
    expect(properties.birthDate).toMatchObject({ pattern: '^\\d{2}/\\d{2}/\\d{4}$' });
    expect(properties.birthDate.description).toContain('Format: dd/mm/yyyy.');
    expect(properties.birthplace).toMatchObject({ enum: ['01', '02', '03', '04', '05', '06', '07'] });
    expect(properties.birthplace.description).toContain('01 (Bogotá D.C.)');
  });

  it('takes the record address input from the earlier create form', () => {
    const change = byName.change_record_status;
    expect(change.inputSchema.required).toEqual(['documentNumber', 'newStatus']);
    expect(change.inputSchema.properties.documentNumber.description).toBe('Document Number. Part of the page address.');
  });

  it('never contains a synthetic value', () => {
    expect(json.toLowerCase()).not.toContain('qwerty');
    expect(json).not.toContain('Seance');
  });

  it('is independent of the Probe ID', () => {
    expect(compile(legacyObservation('Zyxwvutsr'), { generatedAt }).json).toBe(json);
  });

  it('uses the caller name when given', () => {
    expect(compile(legacyObservation('Qwerty'), { generatedAt, targetName: 'Civil Registry' }).manifest.target.name).toBe('Civil Registry');
  });
});

describe('skipping forms', () => {
  it('fails with NO_TOOLS_FOUND and the warnings when nothing compiles', () => {
    const observation = legacyObservation('Qwerty');
    observation.submissions = observation.submissions.map((submission) => ({ ...submission, ok: false }));
    try {
      compile(observation, { generatedAt });
      expect.unreachable();
    } catch (error) {
      expect((error as ScanError).code).toBe('NO_TOOLS_FOUND');
      expect((error as ScanError).warnings.map((warning) => warning.code)).toEqual(['SUBMISSION_FAILED', 'SUBMISSION_FAILED', 'SUBMISSION_FAILED']);
    }
  });

  it('skips a form whose page address contains a server-generated number', () => {
    const observation = legacyObservation('Qwerty');
    observation.forms[2].pagePath = '/records/12345/change-status';
    const result = compile(observation, { generatedAt });
    expect(result.manifest.tools.map((tool) => tool.name)).toEqual(['create_record', 'search_records']);
    expect(result.warnings).toEqual([expect.objectContaining({ code: 'UNADDRESSABLE_FORM', path: '/records/12345/change-status' })]);
  });

  it('skips a form with a required field it cannot fill, and redacts the path', () => {
    const observation = legacyObservation('Qwerty');
    observation.forms[2].fields.push({ name: 'agree', kind: 'input', inputType: 'checkbox', label: 'I agree', required: true, options: [], target: null });
    const result = compile(observation, { generatedAt });
    expect(result.warnings).toEqual([expect.objectContaining({ code: 'UNSUPPORTED_FIELD', path: '/records/{probe}/change-status' })]);
  });

  it('drops a wait whose address cannot be attributed, keeping the tool', () => {
    const observation = legacyObservation('Qwerty');
    observation.submissions[0].submitStep = { ...observation.submissions[0].submitStep, path: '/records/987654' };
    const create = compile(observation, { generatedAt }).manifest.tools[0];
    expect(create.steps.map((step) => step.action)).not.toContain('waitForUrl');
    expect(create.steps.map((step) => step.action)).toContain('waitForVisible');
  });

  it('drops a page pattern that fails the safety rule, keeps maxLength and warns, so the manifest stays valid', () => {
    const observation = legacyObservation('Qwerty');
    // Three variable quantifiers: over the cap of two.
    const field = observation.forms[0].fields.find((entry) => entry.name === 'documentNumber')!;
    Object.assign(field, { pattern: '\\d{1,3}-\\d{1,4}-\\d{1,4}', maxLength: 14 });
    const result = compile(observation, { generatedAt });
    expect(result.manifest.tools.map((tool) => tool.name)).toEqual(['create_record', 'search_records', 'change_record_status']);
    expect(result.manifest.tools[0].inputSchema.properties.documentNumber).toEqual({
      type: 'string',
      description: 'Document Number.',
      maxLength: 14
    });
    expect(result.warnings).toEqual([expect.objectContaining({ code: 'PATTERN_DROPPED', path: '/records/create' })]);
    expect(result.warnings[0].message).toContain('documentNumber');
    expect(result.warnings[0].message).not.toContain('\\d');
    expect(parseManifest(result.json).tools).toHaveLength(3);
  });

  it('drops a tool whose locator would carry a synthetic value', () => {
    const observation = legacyObservation('Qwerty');
    observation.forms[2].fields[0].target = { strategy: 'label', value: 'New status for SeanceQwertyA' };
    const result = compile(observation, { generatedAt });
    expect(result.warnings.map((warning) => warning.code)).toEqual(['PROBE_VALUE_LEAK']);
    expect(result.json.toLowerCase()).not.toContain('qwerty');
  });
});

describe('siteName', () => {
  it.each([
    ['Registro Civil 1999 - Home', 'Registro Civil 1999'],
    ['Portal | Login', 'Portal'],
    ['Intranet: Start', 'Intranet'],
    ['Plain', 'Plain']
  ])('%s -> %s', (title, expected) => {
    expect(siteName(title)).toBe(expected);
  });
});
