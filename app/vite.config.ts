import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173,
    // Dev-only: the production proxy lives in app/api (Builder 2). Locally,
    // Vite forwards /api/rest to the testnet REST endpoint so the app can
    // be exercised before the serverless functions land.
    proxy: {
      '/api/rest': {
        target: 'https://api-testnet.qore.host',
        changeOrigin: true,
        rewrite: (path) => path.replace(/^\/api\/rest/, ''),
      },
    },
  },
  preview: {
    port: 4173,
    // No proxy in preview: /api/* is served by Builder 2's serverless
    // functions in production. The dev proxy below is for `vite dev` only;
    // preview must not inherit it (a hanging upstream turns into a 500).
    proxy: {},
  },
  build: { sourcemap: false, chunkSizeWarningLimit: 1200 },
});
