import { configDefaults, defineConfig } from 'vitest/config';

// Fast suite: everything except the browser integration tests.
export default defineConfig({
  test: {
    exclude: [...configDefaults.exclude, '**/*.integration.test.ts']
  }
});
