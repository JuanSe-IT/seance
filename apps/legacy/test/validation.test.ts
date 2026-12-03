/**
 * Unit tests for input validators
 */

import { describe, it, expect } from 'vitest';
import {
  validateCreateInput,
  validateSearchInput,
  validateStatusChange,
  parseDateDDMMYYYY
} from '../src/validation/validators.js';

describe('parseDateDDMMYYYY', () => {
  it('should parse valid date', () => {
    const date = parseDateDDMMYYYY('15/03/1965');
    expect(date).not.toBeNull();
    expect(date?.getDate()).toBe(15);
    expect(date?.getMonth()).toBe(2); // 0-indexed
    expect(date?.getFullYear()).toBe(1965);
  });

  it('should reject invalid format', () => {
    expect(parseDateDDMMYYYY('15-03-1965')).toBeNull();
    expect(parseDateDDMMYYYY('1965/03/15')).toBeNull();
    expect(parseDateDDMMYYYY('invalid')).toBeNull();
  });

  it('should reject impossible dates', () => {
    expect(parseDateDDMMYYYY('32/01/2000')).toBeNull();
    expect(parseDateDDMMYYYY('31/02/2000')).toBeNull();
    expect(parseDateDDMMYYYY('15/13/2000')).toBeNull();
    expect(parseDateDDMMYYYY('00/01/2000')).toBeNull();
  });
});

describe('validateCreateInput', () => {
  it('should accept valid input', () => {
    const result = validateCreateInput({
      documentNumber: 'DOC123',
      fullName: 'John Doe',
      birthDate: '01/01/2000',
      birthplace: '01',
      status: 'ACTIVE'
    });

    expect(result.valid).toBe(true);
    expect(result.errors).toEqual([]);
  });

  it('should reject missing required fields', () => {
    const result = validateCreateInput({});

    expect(result.valid).toBe(false);
    expect(result.errors.length).toBeGreaterThan(0);
    expect(result.errors.some(e => e.field === 'documentNumber')).toBe(true);
    expect(result.errors.some(e => e.field === 'fullName')).toBe(true);
    expect(result.errors.some(e => e.field === 'birthDate')).toBe(true);
    expect(result.errors.some(e => e.field === 'birthplace')).toBe(true);
    expect(result.errors.some(e => e.field === 'status')).toBe(true);
  });

  it('should reject invalid document number format', () => {
    const result = validateCreateInput({
      documentNumber: 'invalid@#$',
      fullName: 'John Doe',
      birthDate: '01/01/2000',
      birthplace: '01',
      status: 'ACTIVE'
    });

    expect(result.valid).toBe(false);
    expect(result.errors.some(e => e.field === 'documentNumber')).toBe(true);
  });

  it('should reject too short full name', () => {
    const result = validateCreateInput({
      documentNumber: 'DOC123',
      fullName: 'A',
      birthDate: '01/01/2000',
      birthplace: '01',
      status: 'ACTIVE'
    });

    expect(result.valid).toBe(false);
    expect(result.errors.some(e => e.field === 'fullName')).toBe(true);
  });

  it('should reject invalid birth date format', () => {
    const result = validateCreateInput({
      documentNumber: 'DOC123',
      fullName: 'John Doe',
      birthDate: '2000-01-01',
      birthplace: '01',
      status: 'ACTIVE'
    });

    expect(result.valid).toBe(false);
    expect(result.errors.some(e => e.field === 'birthDate')).toBe(true);
  });

  it('should reject impossible birth dates', () => {
    const testCases = ['31/02/2000', '32/01/2000', '15/13/2000'];

    for (const invalidDate of testCases) {
      const result = validateCreateInput({
        documentNumber: 'DOC123',
        fullName: 'John Doe',
        birthDate: invalidDate,
        birthplace: '01',
        status: 'ACTIVE'
      });

      expect(result.valid).toBe(false);
      expect(result.errors.some(e => e.field === 'birthDate')).toBe(true);
    }
  });

  it('should reject future birth dates', () => {
    const future = new Date();
    future.setFullYear(future.getFullYear() + 1);
    const futureStr = `01/01/${future.getFullYear()}`;

    const result = validateCreateInput({
      documentNumber: 'DOC123',
      fullName: 'John Doe',
      birthDate: futureStr,
      birthplace: '01',
      status: 'ACTIVE'
    });

    expect(result.valid).toBe(false);
    expect(result.errors.some(e => e.field === 'birthDate')).toBe(true);
  });

  it('should reject dates before 1900', () => {
    const result = validateCreateInput({
      documentNumber: 'DOC123',
      fullName: 'John Doe',
      birthDate: '31/12/1899',
      birthplace: '01',
      status: 'ACTIVE'
    });

    expect(result.valid).toBe(false);
    expect(result.errors.some(e => e.field === 'birthDate')).toBe(true);
  });

  it('should reject invalid birthplace codes', () => {
    const result = validateCreateInput({
      documentNumber: 'DOC123',
      fullName: 'John Doe',
      birthDate: '01/01/2000',
      birthplace: '99',
      status: 'ACTIVE'
    });

    expect(result.valid).toBe(false);
    expect(result.errors.some(e => e.field === 'birthplace')).toBe(true);
  });

  it('should reject invalid status values', () => {
    const result = validateCreateInput({
      documentNumber: 'DOC123',
      fullName: 'John Doe',
      birthDate: '01/01/2000',
      birthplace: '01',
      status: 'INVALID_STATUS'
    });

    expect(result.valid).toBe(false);
    expect(result.errors.some(e => e.field === 'status')).toBe(true);
  });
});

describe('validateSearchInput', () => {
  it('should accept document number only', () => {
    const result = validateSearchInput({
      documentNumber: 'DOC123'
    });

    expect(result.valid).toBe(true);
  });

  it('should accept name substring only', () => {
    const result = validateSearchInput({
      nameSubstring: 'John'
    });

    expect(result.valid).toBe(true);
  });

  it('should accept both fields', () => {
    const result = validateSearchInput({
      documentNumber: 'DOC123',
      nameSubstring: 'John'
    });

    expect(result.valid).toBe(true);
  });

  it('should require at least one field', () => {
    const result = validateSearchInput({});

    expect(result.valid).toBe(false);
    expect(result.errors.some(e => e.field === 'general')).toBe(true);
  });

  it('should reject too short name substring', () => {
    const result = validateSearchInput({
      nameSubstring: 'A'
    });

    expect(result.valid).toBe(false);
    expect(result.errors.some(e => e.field === 'nameSubstring')).toBe(true);
  });
});

describe('validateStatusChange', () => {
  it('should accept valid status', () => {
    const statuses = ['ACTIVE', 'SUSPENDED', 'ARCHIVED'];

    for (const status of statuses) {
      const result = validateStatusChange({ newStatus: status });
      expect(result.valid).toBe(true);
    }
  });

  it('should reject missing status', () => {
    const result = validateStatusChange({});

    expect(result.valid).toBe(false);
    expect(result.errors.some(e => e.field === 'newStatus')).toBe(true);
  });

  it('should reject invalid status', () => {
    const result = validateStatusChange({ newStatus: 'INVALID' });

    expect(result.valid).toBe(false);
    expect(result.errors.some(e => e.field === 'newStatus')).toBe(true);
  });
});
