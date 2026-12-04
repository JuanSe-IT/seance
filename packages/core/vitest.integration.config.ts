import { defineConfig } from 'vitest/config';

// Slow suite: scans with a real Chromium against real servers, one file at a time.
export default defineConfig({
  test: {
    include: ['src/**/*.integration.test.ts'],
    testTimeout: 180_000,
    hookTimeout: 120_000,
    fileParallelism: false
  }
});
