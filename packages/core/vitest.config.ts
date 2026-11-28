import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    coverage: {
      provider: 'v8',
      reporter: ['text', 'json-summary'],
      thresholds: { lines: 90, branches: 85 },
      include: ['src/**/*.ts'],
    },
    include: ['test/**/*.test.ts'],
  },
});
