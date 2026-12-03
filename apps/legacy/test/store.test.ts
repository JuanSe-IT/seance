/**
 * Unit tests for the in-memory store
 */

import { describe, it, expect, beforeEach } from 'vitest';
import { InMemoryStore, store } from '../src/store/store.js';
import { StoreError } from '../src/store/errors.js';
import { SEED_CREATED_AT, SEED_RECORDS } from '../src/store/seed-data.js';

describe('InMemoryStore determinism and typed errors', () => {
  const input = {
    documentNumber: 'CLK-1',
    fullName: 'Clock Test',
    birthDate: '01/01/2000',
    birthplace: '01',
    status: 'ACTIVE' as const
  };

  it('takes createdAt from the injected clock', () => {
    const fixed = new InMemoryStore(() => new Date('2024-05-06T07:08:09.000Z'));
    expect(fixed.create(input).createdAt).toBe('2024-05-06T07:08:09.000Z');
  });

  it('gives every seed record the fixed seed timestamp, before and after reset', () => {
    const fresh = new InMemoryStore(() => new Date('2030-01-01T00:00:00.000Z'));
    expect(fresh.getAll().every(r => r.createdAt === SEED_CREATED_AT)).toBe(true);
    fresh.create(input);
    fresh.reset();
    expect(fresh.getAll()).toHaveLength(SEED_RECORDS.length);
    expect(fresh.getAll().every(r => r.createdAt === SEED_CREATED_AT)).toBe(true);
  });

  it('raises DUPLICATE_DOCUMENT_NUMBER for a duplicate', () => {
    store.reset();
    try {
      store.create({ ...input, documentNumber: 'DOC001' });
      expect.unreachable('create should have thrown');
    } catch (error) {
      expect(error).toBeInstanceOf(StoreError);
      expect((error as StoreError).code).toBe('DUPLICATE_DOCUMENT_NUMBER');
    }
  });

  it('raises RECORD_NOT_FOUND when updating a missing record', () => {
    try {
      store.updateStatus('MISSING', 'ARCHIVED');
      expect.unreachable('updateStatus should have thrown');
    } catch (error) {
      expect(error).toBeInstanceOf(StoreError);
      expect((error as StoreError).code).toBe('RECORD_NOT_FOUND');
    }
  });
});

describe('InMemoryStore', () => {
  beforeEach(() => {
    store.reset();
  });

  describe('create', () => {
    it('should create a valid record', () => {
      const record = {
        documentNumber: 'TEST001',
        fullName: 'Test User',
        birthDate: '01/01/2000',
        birthplace: '01',
        status: 'ACTIVE' as const
      };

      const created = store.create(record);

      expect(created).toMatchObject(record);
      expect(created.createdAt).toBeDefined();
      expect(typeof created.createdAt).toBe('string');
    });

    it('should throw error on duplicate document number', () => {
      const record = {
        documentNumber: 'DUP001',
        fullName: 'First User',
        birthDate: '01/01/2000',
        birthplace: '01',
        status: 'ACTIVE' as const
      };

      store.create(record);

      expect(() => {
        store.create({ ...record, fullName: 'Second User' });
      }).toThrow(/already exists/i);
    });
  });

  describe('findByDocumentNumber', () => {
    it('should return correct record for existing document number', () => {
      const seed = SEED_RECORDS[0];
      const found = store.findByDocumentNumber(seed.documentNumber);

      expect(found).not.toBeNull();
      expect(found?.documentNumber).toBe(seed.documentNumber);
      expect(found?.fullName).toBe(seed.fullName);
    });

    it('should return null for non-existent document number', () => {
      const found = store.findByDocumentNumber('NONEXISTENT');
      expect(found).toBeNull();
    });
  });

  describe('findByNameSubstring', () => {
    it('should find records by case-insensitive substring', () => {
      const results = store.findByNameSubstring('maría');
      
      expect(results.length).toBeGreaterThan(0);
      expect(results.some(r => r.fullName.toLowerCase().includes('maría'))).toBe(true);
    });

    it('should return empty array when no matches', () => {
      const results = store.findByNameSubstring('NOMATCH12345');
      expect(results).toEqual([]);
    });

    it('should return results sorted by document number', () => {
      // Find all records with common letters
      const results = store.findByNameSubstring('a');
      
      expect(results.length).toBeGreaterThan(1);
      
      // Verify sorted order
      for (let i = 1; i < results.length; i++) {
        expect(
          results[i - 1].documentNumber.localeCompare(results[i].documentNumber)
        ).toBeLessThanOrEqual(0);
      }
    });
  });

  describe('updateStatus', () => {
    it('should change status of existing record', () => {
      const seed = SEED_RECORDS[0];
      const newStatus = 'SUSPENDED';

      const updated = store.updateStatus(seed.documentNumber, newStatus);

      expect(updated.status).toBe(newStatus);
      expect(updated.documentNumber).toBe(seed.documentNumber);
    });

    it('should throw error for non-existent record', () => {
      expect(() => {
        store.updateStatus('NONEXISTENT', 'ARCHIVED');
      }).toThrow(/not found/i);
    });

    it('should persist status change in store', () => {
      const seed = SEED_RECORDS[0];
      store.updateStatus(seed.documentNumber, 'ARCHIVED');

      const found = store.findByDocumentNumber(seed.documentNumber);
      expect(found?.status).toBe('ARCHIVED');
    });
  });

  describe('reset', () => {
    it('should clear all records and reload seed data', () => {
      // Add a custom record
      store.create({
        documentNumber: 'TEMP999',
        fullName: 'Temporary',
        birthDate: '01/01/2000',
        birthplace: '01',
        status: 'ACTIVE'
      });

      const beforeReset = store.getAll();
      expect(beforeReset.length).toBeGreaterThan(SEED_RECORDS.length);

      store.reset();

      const afterReset = store.getAll();
      expect(afterReset.length).toBe(SEED_RECORDS.length);
      expect(store.findByDocumentNumber('TEMP999')).toBeNull();
    });

    it('should return to identical seed state', () => {
      const firstSnapshot = store.getAll().map(r => ({ ...r }));
      
      // Mutate store
      store.create({
        documentNumber: 'TEMP001',
        fullName: 'Temp',
        birthDate: '01/01/2000',
        birthplace: '01',
        status: 'ACTIVE'
      });
      
      store.reset();
      
      const secondSnapshot = store.getAll();

      expect(secondSnapshot.length).toBe(firstSnapshot.length);
      
      // Check deterministic createdAt
      for (let i = 0; i < firstSnapshot.length; i++) {
        expect(secondSnapshot[i].createdAt).toBe(firstSnapshot[i].createdAt);
      }
    });
  });

  describe('getAll', () => {
    it('should return all records', () => {
      const all = store.getAll();
      expect(all.length).toBe(SEED_RECORDS.length);
    });

    it('should return array of records', () => {
      const all = store.getAll();
      expect(Array.isArray(all)).toBe(true);
      expect(all.every(r => r.documentNumber && r.fullName)).toBe(true);
    });
  });
});
