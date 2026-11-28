import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    testTimeout: 30000, // scrypt N=2^17 is slow on a 1.5-CPU VM (see PR16)
    coverage: {
      provider: 'v8',
      reporter: ['text', 'json-summary'],
      thresholds: { lines: 90, branches: 85 },
      include: ['src/**/*.ts'],
    },
    include: ['test/**/*.test.ts'],
  },
});
