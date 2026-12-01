import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

/** Preload the latin font subsets the CSS actually references (J2-R3-B3):
 *  the Inter/JetBrains Mono swap on the hero H1 was the load-phase CLS
 *  source (a line of H1 reflowed when the webfont arrived after paint).
 *  The preloads are injected from the built CSS at build time, so the
 *  hashed filenames can never drift out of sync and 404. In dev (no
 *  bundle) nothing is injected. */
function fontPreloadPlugin() {
  return {
    name: 'rg-font-preload',
    transformIndexHtml(html: string, ctx: { bundle?: Record<string, { type?: string; source?: string | Uint8Array }> }) {
      const bundle = ctx.bundle;
      if (!bundle) return html;
      const hrefs = new Set<string>();
      for (const asset of Object.values(bundle)) {
        if (asset.type !== 'asset' || typeof asset.source !== 'string') continue;
        for (const m of asset.source.matchAll(/url\((\/assets\/(?:inter|jetbrains-mono)-latin-\d+-normal-[^)]+?\.woff2)\)/g)) {
          hrefs.add(m[1]);
        }
      }
      if (hrefs.size === 0) return html;
      const links = [...hrefs]
        .sort()
        .map((href) => `<link rel="preload" as="font" type="font/woff2" crossorigin href="${href}">`)
        .join('\n    ');
      return html.replace('</head>', `    ${links}\n  </head>`);
    },
  };
}

export default defineConfig({
  plugins: [react(), fontPreloadPlugin()],
  server: {
    port: 5173,
    // Dev-only: the production proxy lives in app/api (Builder 2). Locally,
    // Vite forwards /api/rest to the testnet REST endpoint so the app can
    // be exercised before the serverless functions land.
    proxy: {
      '/api/rpc': {
        target: 'https://rpc-testnet.qore.host',
        changeOrigin: true,
        rewrite: () => '/',
      },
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
