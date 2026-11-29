import { defineConfig } from 'vitest/config';
import { loadEnv } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { VitePWA } from 'vite-plugin-pwa';

const crossOriginHeaders: Record<string, string> = {
  'Cross-Origin-Opener-Policy': 'same-origin',
  'Cross-Origin-Embedder-Policy': 'credentialless',
};

/** Vite wants `/path/`: leading slash, exactly one trailing slash. */
function normalizeBase(value: string | undefined): string {
  const raw = (value ?? '').trim();
  const withoutSlashes = raw.replace(/^\/+/, '').replace(/\/+$/, '');
  return withoutSlashes ? `/${withoutSlashes}/` : '/';
}

export default defineConfig(({ mode }) => {
  // GitHub Pages serves project sites from `/<repo>/`, so the deploy workflow
  // sets APP_BASE (actions/configure-pages gives the right value for custom
  // domains too). Locally it stays `/`. The name avoids the `*PATH` suffix,
  // which Git Bash on Windows rewrites to a Windows path.
  const env = loadEnv(mode, '.', 'APP_BASE');
  const base = normalizeBase(env.APP_BASE);

  return {
    base,
    plugins: [
      react(),
      tailwindcss(),
      VitePWA({
        registerType: 'autoUpdate',
        injectRegister: null,
        includeAssets: ['favicon.svg', 'icons/*.png'],
        manifest: {
          name: 'Datakalender – Årshjul',
          short_name: 'Datakalender',
          description:
            'Lokal-först datakalender med ett böjbart årshjul, OPFS, DuckDB-Wasm, GitHub-backup och en AI-agent med egna API-nycklar.',
          lang: 'sv',
          theme_color: '#070b16',
          background_color: '#070b16',
          display: 'standalone',
          orientation: 'any',
          start_url: './',
          scope: './',
          categories: ['productivity', 'utilities'],
          icons: [
            {
              src: 'icons/icon-192.png',
              sizes: '192x192',
              type: 'image/png',
              purpose: 'any',
            },
            {
              src: 'icons/icon-512.png',
              sizes: '512x512',
              type: 'image/png',
              purpose: 'any',
            },
            {
              src: 'icons/maskable-512.png',
              sizes: '512x512',
              type: 'image/png',
              purpose: 'maskable',
            },
            {
              src: 'icons/apple-touch-icon.png',
              sizes: '180x180',
              type: 'image/png',
            },
          ],
        },
        workbox: {
          globPatterns: ['**/*.{js,css,html,svg,png,ico,woff2}'],
          maximumFileSizeToCacheInBytes: 4 * 1024 * 1024,
          navigateFallbackDenylist: [/^\/api/],
          runtimeCaching: [
            {
              urlPattern: /\.wasm$/,
              handler: 'CacheFirst',
              options: {
                cacheName: 'datakalender-duckdb-wasm',
                expiration: { maxEntries: 6, maxAgeSeconds: 60 * 60 * 24 * 30 },
              },
            },
            {
              urlPattern: /duckdb-.*worker\.js$/,
              handler: 'CacheFirst',
              options: {
                cacheName: 'datakalender-duckdb-workers',
                expiration: { maxEntries: 8, maxAgeSeconds: 60 * 60 * 24 * 30 },
              },
            },
          ],
        },
        devOptions: {
          enabled: false,
        },
      }),
    ],
    server: {
      headers: crossOriginHeaders,
      host: true,
    },
    preview: {
      headers: crossOriginHeaders,
    },
    worker: {
      format: 'es',
    },
    optimizeDeps: {
      exclude: ['@duckdb/duckdb-wasm'],
    },
    build: {
      target: 'es2022',
      chunkSizeWarningLimit: 2200,
    },
    test: {
      environment: 'node',
      include: ['src/**/*.test.ts'],
      restoreMocks: true,
    },
  };
});
