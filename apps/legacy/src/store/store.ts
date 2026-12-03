/**
 * In-memory record store for Registro Civil 1999
 * Deterministic storage for property-based testing
 */

import { Record, SEED_RECORDS } from './seed-data.js';

export type { Record };

/**
 * Store interface for record operations
 */
export interface RecordStore {
  create(record: Omit<Record, 'createdAt'>): Record;
  findByDocumentNumber(docNumber: string): Record | null;
  findByNameSubstring(substring: string): Record[];
  updateStatus(docNumber: string, newStatus: Record['status']): Record;
  reset(): void;
  getAll(): Record[];
}

/**
 * In-memory implementation using Map for O(1) lookups
 */
class InMemoryStore implements RecordStore {
  private records: Map<string, Record>;

  constructor() {
    this.records = new Map();
    this.reset();
  }

  /**
   * Create a new record
   * @throws Error if document number already exists
   */
  create(record: Omit<Record, 'createdAt'>): Record {
    if (this.records.has(record.documentNumber)) {
      throw new Error(`Document number ${record.documentNumber} already exists`);
    }

    const newRecord: Record = {
      ...record,
      createdAt: new Date().toISOString()
    };

    this.records.set(newRecord.documentNumber, newRecord);
    return newRecord;
  }

  /**
   * Find a record by exact document number
   */
  findByDocumentNumber(docNumber: string): Record | null {
    return this.records.get(docNumber) || null;
  }

  /**
   * Find records by name substring (case-insensitive)
   * Results sorted by document number for determinism
   */
  findByNameSubstring(substring: string): Record[] {
    const lowerSubstring = substring.toLowerCase();
    const matches: Record[] = [];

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
   * @throws Error if record not found
   */
  updateStatus(docNumber: string, newStatus: Record['status']): Record {
    const record = this.records.get(docNumber);
    if (!record) {
      throw new Error(`Record with document number ${docNumber} not found`);
    }

    record.status = newStatus;
    return record;
  }

  /**
   * Reset store to seed state (deterministic)
   */
  reset(): void {
    this.records.clear();
    
    // Load seed data with deterministic timestamps
    for (const seedRecord of SEED_RECORDS) {
      this.records.set(seedRecord.documentNumber, {
        ...seedRecord,
        createdAt: new Date('2000-01-01T00:00:00.000Z').toISOString()
      });
    }
  }

  /**
   * Get all records as array
   */
  getAll(): Record[] {
    return Array.from(this.records.values());
  }
}

/**
 * Singleton store instance
 */
export const store = new InMemoryStore();
