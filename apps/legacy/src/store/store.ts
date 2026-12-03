/**
 * In-memory record store for Registro Civil 1999
 * Deterministic storage for property-based testing.
 *
 * The number of created records is capped so a public demo cannot grow without
 * bound: when the cap is reached, the oldest created record is evicted. Seed
 * records are never evicted, so the demo always has data.
 */
import { CivilRecord, SEED_CREATED_AT, SEED_RECORDS } from './seed-data.js';
import { StoreError } from './errors.js';
export type { CivilRecord };
/**
 * Source of "now" for creation timestamps. Tests inject a fixed clock.
 */
export type Clock = () => Date;
export const DEFAULT_MAX_RECORDS = 1000;
export interface StoreOptions {
  /** Maximum number of created (non-seed) records kept; at least 1. */
  maxRecords?: number;
}
/**
 * Parse the record cap from configuration (for example `SEANCE_MAX_RECORDS`).
 * Unset or empty means the default; anything else must be a positive integer.
 * @throws StoreError (INVALID_CONFIGURATION) for any other value
 */
export function parseMaxRecords(value: string | undefined): number {
  if (value === undefined || value.trim() === '') return DEFAULT_MAX_RECORDS;
  if (!/^\d{1,7}$/.test(value.trim()) || Number(value) < 1) {
    throw new StoreError('INVALID_CONFIGURATION', `Record cap must be a positive integer, got "${value}"`);
  }
  return Number(value);
}
/**
 * Store interface for record operations. Every method returns copies, so callers
 * can never change stored records (including seed data) by mutating a result.
 */
export interface RecordStore {
  create(record: Omit<CivilRecord, 'createdAt'>): CivilRecord;
  findByDocumentNumber(docNumber: string): CivilRecord | null;
  findByNameSubstring(substring: string): CivilRecord[];
  updateStatus(docNumber: string, newStatus: CivilRecord['status']): CivilRecord;
  reset(): void;
  getAll(): CivilRecord[];
}
const copy = (record: CivilRecord): CivilRecord => ({ ...record });
/**
 * In-memory implementation using Map for O(1) lookups
 */
export class InMemoryStore implements RecordStore {
  private records: Map<string, CivilRecord>;
  /** Document numbers of created (non-seed) records, oldest first. */
  private createdOrder: string[];
  private readonly clock: Clock;
  private readonly maxRecords: number;
  constructor(clock: Clock = () => new Date(), options: StoreOptions = {}) {
    const maxRecords = options.maxRecords ?? DEFAULT_MAX_RECORDS;
    if (!Number.isInteger(maxRecords) || maxRecords < 1) {
      throw new StoreError('INVALID_CONFIGURATION', `Record cap must be a positive integer, got ${maxRecords}`);
    }
    this.clock = clock;
    this.maxRecords = maxRecords;
    this.records = new Map();
    this.createdOrder = [];
    this.reset();
  }
  /**
   * Create a new record. When the cap is reached, the oldest created record is evicted first.
   * @throws StoreError (DUPLICATE_DOCUMENT_NUMBER) if the document number already exists
   */
  create(record: Omit<CivilRecord, 'createdAt'>): CivilRecord {
    if (this.records.has(record.documentNumber)) {
      throw new StoreError(
        'DUPLICATE_DOCUMENT_NUMBER',
        `Document number ${record.documentNumber} already exists`
      );
    }
    while (this.createdOrder.length >= this.maxRecords) {
      const oldest = this.createdOrder.shift();
      if (oldest !== undefined) this.records.delete(oldest);
    }
    const newRecord: CivilRecord = {
      ...record,
      createdAt: this.clock().toISOString()
    };
    this.records.set(newRecord.documentNumber, newRecord);
    this.createdOrder.push(newRecord.documentNumber);
    return copy(newRecord);
  }
  /**
   * Find a record by exact document number
   */
  findByDocumentNumber(docNumber: string): CivilRecord | null {
    const record = this.records.get(docNumber);
    return record ? copy(record) : null;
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
        matches.push(copy(record));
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
    const updated: CivilRecord = { ...record, status: newStatus };
    this.records.set(docNumber, updated);
    return copy(updated);
  }
  /**
   * Reset store to seed state (deterministic: fixed createdAt on every seed record)
   */
  reset(): void {
    this.records.clear();
    this.createdOrder = [];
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
    return Array.from(this.records.values(), copy);
  }
}
/**
 * Singleton store instance (system clock, cap from SEANCE_MAX_RECORDS)
 */
export const store = new InMemoryStore(() => new Date(), {
  maxRecords: parseMaxRecords(process.env.SEANCE_MAX_RECORDS)
});
