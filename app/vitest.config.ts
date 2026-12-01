import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  resolve: {
    // api/src lives at the repo root and resolves the root copy of qoresign;
    // the app has its own copy for the browser. Point tests at one copy so
    // vi.mock in app/api/*.test.ts replaces the module api/src imports.
    alias: {
      '@qorechain/qoresign/network': fileURLToPath(new URL('../node_modules/@qorechain/qoresign/dist/network.js', import.meta.url)),
    },
  },
  test: {
    include: ['src/**/*.test.ts', 'api/**/*.test.ts'],
    environment: 'node',
  },
});
