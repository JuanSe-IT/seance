/**
 * Test support: the Observation a Scan of "Registro Civil 1999" is expected to
 * record, written by hand from the application's pages. The compile tests use
 * it without a browser; the integration tests check the real Scan against the
 * same expectations.
 */

import type { Observation, ObservedField } from '../observation.js';

const label = (value: string) => ({ strategy: 'label' as const, value });
const button = (name: string) => ({ strategy: 'role' as const, role: 'button' as const, name });
const heading = (name: string) => ({ text: name, target: { strategy: 'role' as const, role: 'heading' as const, name } });
const content = { strategy: 'css' as const, value: 'table table' };

const text = (name: string, labelText: string, required: boolean, extra: Partial<ObservedField> = {}): ObservedField => ({
  name, kind: 'input', inputType: 'text', label: labelText, required, options: [], target: label(labelText), ...extra
});

const select = (name: string, labelText: string, values: string[], texts: string[], selected?: string): ObservedField => ({
  name,
  kind: 'select',
  inputType: 'select',
  label: labelText,
  required: true,
  options: [
    { value: '', text: '-- Select --', selected: selected === undefined },
    ...values.map((value, index) => ({ value, text: texts[index], selected: value === selected }))
  ],
  target: label(labelText)
});

const STATUSES = ['ACTIVE', 'SUSPENDED', 'ARCHIVED'];

export function legacyObservation(probeId: string): Observation {
  const doc = `Seance${probeId}A`;
  const name = `Seance${probeId}B`;
  return {
    origin: 'http://localhost:3000',
    probeId,
    startTitle: 'Registro Civil 1999 - Home',
    forms: [
      {
        pagePath: '/records/create',
        method: 'post',
        fields: [
          text('documentNumber', 'Document Number', true),
          text('fullName', 'Full Name', true),
          text('birthDate', 'Birth Date (dd/mm/yyyy)', true, { placeholder: 'dd/mm/yyyy' }),
          select('birthplace', 'Birthplace', ['01', '02', '03', '04', '05', '06', '07'], ['Bogotá D.C.', 'Atlántico', 'Antioquia', 'Valle del Cauca', 'Cundinamarca', 'Santander', 'Otro Departamento']),
          select('status', 'Initial Status', STATUSES, STATUSES)
        ],
        hiddenFields: 0,
        submitText: 'Create Record',
        submitTarget: button('Create Record'),
        heading: 'Create New Record',
        pageHeadings: ['Create New Record']
      },
      {
        pagePath: '/records/search',
        method: 'post',
        fields: [text('documentNumber', 'Document Number', false), text('nameSubstring', 'Name (substring)', false)],
        hiddenFields: 0,
        submitText: 'Search',
        submitTarget: button('Search'),
        heading: 'Search Records',
        pageHeadings: ['Search Records']
      },
      {
        pagePath: `/records/${doc}/change-status`,
        method: 'post',
        fields: [select('newStatus', 'New Status', STATUSES, STATUSES, 'ACTIVE')],
        hiddenFields: 0,
        submitText: 'Continue',
        submitTarget: button('Continue'),
        heading: 'Change Record Status',
        pageHeadings: ['Change Record Status']
      }
    ],
    submissions: [
      {
        formIndex: 0,
        values: { 0: doc, 1: name, 2: '01/01/2000', 3: '01', 4: 'ACTIVE' },
        submitStep: { path: `/records/${doc}`, status: 200, navigated: true, headings: [heading('Record Detail')] },
        confirmations: [],
        result: {
          path: `/records/${doc}`,
          status: 200,
          headings: [heading('Record Detail')],
          table: { kind: 'fields', labels: ['Document Number', 'Full Name', 'Birth Date', 'Birthplace', 'Status', 'Created'], target: content }
        },
        ok: true
      },
      {
        formIndex: 2,
        values: { 0: 'SUSPENDED' },
        submitStep: {
          path: `/records/${doc}/change-status/confirm?newStatus=SUSPENDED`,
          status: 200,
          navigated: true,
          headings: [heading('Confirm Status Change')]
        },
        confirmations: [
          {
            buttonTarget: button('Confirm Change'),
            step: { path: `/records/${doc}`, status: 200, navigated: true, headings: [heading('Record Detail')] }
          }
        ],
        result: {
          path: `/records/${doc}`,
          status: 200,
          headings: [heading('Record Detail')],
          table: { kind: 'fields', labels: ['Document Number', 'Full Name', 'Birth Date', 'Birthplace', 'Status', 'Created'], target: content }
        },
        ok: true
      },
      {
        formIndex: 1,
        values: { 0: doc },
        submitStep: { path: '/records/search', status: 200, navigated: false, headings: [heading('Search Results')] },
        confirmations: [],
        result: {
          path: '/records/search',
          status: 200,
          headings: [heading('Search Results')],
          table: { kind: 'rows', labels: ['Document Number', 'Full Name', 'Birth Date', 'Birthplace', 'Status'], target: content }
        },
        ok: true
      }
    ],
    pool: [
      { value: doc, formIndex: 0, fieldIndex: 0 },
      { value: name, formIndex: 0, fieldIndex: 1 }
    ]
  };
}
