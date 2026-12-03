/**
 * Seed data for the Registro Civil 1999 legacy application.
 * Fixed records for deterministic testing.
 */

export interface CivilRecord {
  documentNumber: string;
  fullName: string;
  birthDate: string; // format dd/mm/yyyy
  birthplace: string;
  status: 'ACTIVE' | 'SUSPENDED' | 'ARCHIVED';
  createdAt: string; // ISO 8601
}

/**
 * Creation timestamp shared by every seed record, so a reset is reproducible.
 */
export const SEED_CREATED_AT = '2000-01-01T00:00:00.000Z';

/**
 * Birthplace coded values (Spanish-style for realism)
 */
export const BIRTHPLACE_CODES = {
  '01': 'Bogotá D.C.',
  '02': 'Atlántico',
  '03': 'Antioquia',
  '04': 'Valle del Cauca',
  '05': 'Cundinamarca',
  '06': 'Santander',
  '07': 'Otro Departamento'
} as const;

/**
 * Valid status values
 */
export const STATUS_VALUES = ['ACTIVE', 'SUSPENDED', 'ARCHIVED'] as const;

/**
 * Fixed seed records (10 fictional entries)
 * Chosen to test various scenarios:
 * - Different birthplaces
 * - All status values represented
 * - Name patterns for substring search testing
 * - Birth dates spanning 1955-1992
 */
export const SEED_RECORDS: Omit<CivilRecord, 'createdAt'>[] = [
  {
    documentNumber: 'DOC001',
    fullName: 'María González',
    birthDate: '15/03/1965',
    birthplace: '01',
    status: 'ACTIVE'
  },
  {
    documentNumber: 'DOC002',
    fullName: 'Juan Pérez',
    birthDate: '22/07/1978',
    birthplace: '03',
    status: 'ACTIVE'
  },
  {
    documentNumber: 'DOC003',
    fullName: 'Ana Rodríguez',
    birthDate: '08/11/1982',
    birthplace: '02',
    status: 'SUSPENDED'
  },
  {
    documentNumber: 'DOC004',
    fullName: 'Carlos Martínez',
    birthDate: '30/05/1970',
    birthplace: '04',
    status: 'ACTIVE'
  },
  {
    documentNumber: 'DOC005',
    fullName: 'Luisa Fernández',
    birthDate: '12/09/1988',
    birthplace: '01',
    status: 'ARCHIVED'
  },
  {
    documentNumber: 'DOC006',
    fullName: 'Pedro Sánchez',
    birthDate: '03/01/1955',
    birthplace: '05',
    status: 'ARCHIVED'
  },
  {
    documentNumber: 'DOC007',
    fullName: 'Isabel Torres',
    birthDate: '19/06/1992',
    birthplace: '06',
    status: 'ACTIVE'
  },
  {
    documentNumber: 'DOC008',
    fullName: 'Miguel Ramírez',
    birthDate: '25/12/1980',
    birthplace: '03',
    status: 'ACTIVE'
  },
  {
    documentNumber: 'DOC009',
    fullName: 'Carmen López',
    birthDate: '07/04/1975',
    birthplace: '07',
    status: 'SUSPENDED'
  },
  {
    documentNumber: 'DOC010',
    fullName: 'José García',
    birthDate: '14/02/1968',
    birthplace: '02',
    status: 'ACTIVE'
  }
];
