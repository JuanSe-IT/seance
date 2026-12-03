/**
 * In-memory record store for Registro Civil 1999
 * Deterministic storage for property-based testing
 */

import { CivilRecord, SEED_CREATED_AT, SEED_RECORDS } from './seed-data.js';
import { StoreError } from './errors.js';

export type { CivilRecord };

/**
 * Source of "now" for creation timestamps. Tests inject a fixed clock.
 */
export type Clock = () => Date;

/**
 * Store interface for record operations
 */
export interface RecordStore {
  create(record: Omit<CivilRecord, 'createdAt'>): CivilRecord;
  findByDocumentNumber(docNumber: string): CivilRecord | null;
  findByNameSubstring(substring: string): CivilRecord[];
  updateStatus(docNumber: string, newStatus: CivilRecord['status']): CivilRecord;
  reset(): void;
  getAll(): CivilRecord[];
}

/**
 * In-memory implementation using Map for O(1) lookups
 */
export class InMemoryStore implements RecordStore {
  private records: Map<string, CivilRecord>;
  private readonly clock: Clock;

  constructor(clock: Clock = () => new Date()) {
    this.clock = clock;
    this.records = new Map();
    this.reset();
  }

  /**
   * Create a new record
   * @throws StoreError (DUPLICATE_DOCUMENT_NUMBER) if the document number already exists
   */
  create(record: Omit<CivilRecord, 'createdAt'>): CivilRecord {
    if (this.records.has(record.documentNumber)) {
      throw new StoreError(
        'DUPLICATE_DOCUMENT_NUMBER',
        `Document number ${record.documentNumber} already exists`
      );
    }

    const newRecord: CivilRecord = {
      ...record,
      createdAt: this.clock().toISOString()
    };

    this.records.set(newRecord.documentNumber, newRecord);
    return newRecord;
  }

  /**
   * Find a record by exact document number
   */
  findByDocumentNumber(docNumber: string): CivilRecord | null {
    return this.records.get(docNumber) || null;
  }

  /**
   * Find records by name substring (case-insensitive)
   * Results sorted by document number for determinism
   */
  findByNameSubstring(substring: string): CivilRecord[] {
    const lowerSubstring = substring.toLowerCase();
    const matches: CivilRecord[] = [];

    for (const record of this.records.values()) {
      if (record.fullName.toLowerCase().includes(lowerSubstring)) {
        matches.push(record);
      }
    }

    // Sort by document number for deterministic ordering
    return matches.sort((a, b) => a.documentNumber.localeCompare(b.documentNumber));
  }

  /**
   * Update the status of an existing record
   * @throws StoreError (RECORD_NOT_FOUND) if the record does not exist
   */
  updateStatus(docNumber: string, newStatus: CivilRecord['status']): CivilRecord {
    const record = this.records.get(docNumber);
    if (!record) {
      throw new StoreError(
        'RECORD_NOT_FOUND',
        `Record with document number ${docNumber} not found`
      );
    }

    record.status = newStatus;
    return record;
  }

  /**
   * Reset store to seed state (deterministic: fixed createdAt on every seed record)
   */
  reset(): void {
    this.records.clear();

    for (const seedRecord of SEED_RECORDS) {
      this.records.set(seedRecord.documentNumber, {
        ...seedRecord,
        createdAt: SEED_CREATED_AT
      });
    }
  }

  /**
   * Get all records as array
   */
  getAll(): CivilRecord[] {
    return Array.from(this.records.values());
  }
}

/**
 * Singleton store instance (system clock)
 */
export const store = new InMemoryStore();
