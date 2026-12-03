/**
 * Input validation for Registro Civil 1999 forms
 * Server-side validation with legacy-style error messages
 */

import { BIRTHPLACE_CODES, STATUS_VALUES } from '../store/seed-data.js';

export interface ValidationError {
  field: string;
  message: string;
}

export interface ValidationResult {
  valid: boolean;
  errors: ValidationError[];
}

/**
 * Parse a date string in strict dd/mm/yyyy format.
 * Uses UTC arithmetic so the result does not depend on the machine's time zone.
 * @returns Date at 00:00 UTC if the string is a real calendar date, null otherwise
 */
export function parseDateDDMMYYYY(dateStr: string): Date | null {
  const match = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(dateStr ?? '');
  if (!match) return null;

  const day = Number(match[1]);
  const month = Number(match[2]);
  const year = Number(match[3]);

  const date = new Date(Date.UTC(year, month - 1, day));
  // Date.UTC maps years 0-99 to 1900-1999; setUTCFullYear keeps the real year
  date.setUTCFullYear(year);

  // Components must round-trip (catches impossible dates like 31/02)
  if (
    date.getUTCDate() !== day ||
    date.getUTCMonth() !== month - 1 ||
    date.getUTCFullYear() !== year
  ) {
    return null;
  }

  return date;
}

/**
 * Full names: Unicode letters, spaces, hyphens and apostrophes.
 */
const FULL_NAME_PATTERN = /^[\p{L} '’-]+$/u;

const MIN_BIRTH_DATE = Date.UTC(1900, 0, 1);
/**
 * Validate create record form input
 */
export function validateCreateInput(
  data: {
    documentNumber?: string;
    fullName?: string;
    birthDate?: string;
    birthplace?: string;
    status?: string;
  },
  now: Date = new Date()
): ValidationResult {
  const errors: ValidationError[] = [];

  // Document number validation
  if (!data.documentNumber || data.documentNumber.trim() === '') {
    errors.push({ field: 'documentNumber', message: 'Document number is required' });
  } else if (!/^[A-Z0-9-]{1,20}$/i.test(data.documentNumber)) {
    errors.push({ 
      field: 'documentNumber', 
      message: 'Document number must be alphanumeric with optional hyphens, 1-20 characters' 
    });
  }

  // Full name validation
  if (!data.fullName || data.fullName.trim() === '') {
    errors.push({ field: 'fullName', message: 'Full name is required' });
  } else if (data.fullName.trim().length < 2) {
    errors.push({ field: 'fullName', message: 'Full name must be at least 2 characters' });
  } else if (data.fullName.trim().length > 100) {
    errors.push({ field: 'fullName', message: 'Full name must not exceed 100 characters' });
  } else if (!FULL_NAME_PATTERN.test(data.fullName.trim())) {
    errors.push({
      field: 'fullName',
      message: 'Full name may contain only letters, spaces, hyphens and apostrophes'
    });
  }

  // Birth date validation
  if (!data.birthDate || data.birthDate.trim() === '') {
    errors.push({ field: 'birthDate', message: 'Birth date is required' });
  } else {
    const date = parseDateDDMMYYYY(data.birthDate);
    if (!date) {
      errors.push({ 
        field: 'birthDate', 
        message: 'Birth date must be in format dd/mm/yyyy and be a valid date' 
      });
    } else {
      const todayUtc = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());

      if (date.getTime() < MIN_BIRTH_DATE) {
        errors.push({ 
          field: 'birthDate', 
          message: 'Birth date must be on or after 01/01/1900' 
        });
      } else if (date.getTime() > todayUtc) {
        errors.push({ 
          field: 'birthDate', 
          message: 'Birth date cannot be in the future' 
        });
      }
    }
  }

  // Birthplace validation
  if (!data.birthplace || data.birthplace.trim() === '') {
    errors.push({ field: 'birthplace', message: 'Birthplace is required' });
  } else if (!(data.birthplace in BIRTHPLACE_CODES)) {
    errors.push({ 
      field: 'birthplace', 
      message: 'Invalid birthplace code' 
    });
  }

  // Status validation
  if (!data.status || data.status.trim() === '') {
    errors.push({ field: 'status', message: 'Status is required' });
  } else if (!STATUS_VALUES.includes(data.status as any)) {
    errors.push({ 
      field: 'status', 
      message: `Status must be one of: ${STATUS_VALUES.join(', ')}` 
    });
  }

  return {
    valid: errors.length === 0,
    errors
  };
}

/**
 * Validate search form input
 */
export function validateSearchInput(data: {
  documentNumber?: string;
  nameSubstring?: string;
}): ValidationResult {
  const errors: ValidationError[] = [];

  const hasDocNumber = data.documentNumber && data.documentNumber.trim() !== '';
  const hasName = data.nameSubstring && data.nameSubstring.trim() !== '';

  if (!hasDocNumber && !hasName) {
    errors.push({ 
      field: 'general', 
      message: 'Please provide either a document number or name to search' 
    });
  }

  if (hasName && data.nameSubstring!.trim().length < 2) {
    errors.push({ 
      field: 'nameSubstring', 
      message: 'Name search must be at least 2 characters' 
    });
  }

  return {
    valid: errors.length === 0,
    errors
  };
}

/**
 * Validate status change input
 */
export function validateStatusChange(data: {
  newStatus?: string;
}): ValidationResult {
  const errors: ValidationError[] = [];

  if (!data.newStatus || data.newStatus.trim() === '') {
    errors.push({ field: 'newStatus', message: 'New status is required' });
  } else if (!STATUS_VALUES.includes(data.newStatus as any)) {
    errors.push({ 
      field: 'newStatus', 
      message: `Status must be one of: ${STATUS_VALUES.join(', ')}` 
    });
  }

  return {
    valid: errors.length === 0,
    errors
  };
}
