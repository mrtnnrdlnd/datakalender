import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { VitePWA } from 'vite-plugin-pwa';

export default defineConfig({
  plugins: [
    react(),
    tailwindcss(),
    VitePWA({
      registerType: 'autoUpdate',
      workbox: {
        // DuckDB-Wasm-buntarna är ~34–39 MB, långt över Workbox 2 MiB-gräns för
        // precache. De cachas vid första användning i stället, så bara den
        // variant webbläsaren faktiskt laddar hamnar i cachen.
        globIgnores: ['**/*.wasm'],
        runtimeCaching: [
          {
            urlPattern: /\/assets\/duckdb-.*\.wasm$/,
            handler: 'CacheFirst',
            options: {
              cacheName: 'duckdb-wasm',
              expiration: { maxEntries: 2, maxAgeSeconds: 60 * 60 * 24 * 365 }
            }
          }
        ]
      },
      manifest: {
        name: 'Datakalender — Årshjul & Agent',
        short_name: 'Datakalender',
        description: 'Backend-fri datakalender med DuckDB-Wasm, GitHub-synk, Grammar of Graphics och BYOK LLM-agent.',
        theme_color: '#060b14',
        background_color: '#060b14',
        display: 'standalone',
        orientation: 'portrait',
        start_url: '/',
        icons: []
      }
    })
  ],
  optimizeDeps: {
    exclude: ['@duckdb/duckdb-wasm']
  },
  server: {
    headers: {
      'Cross-Origin-Opener-Policy': 'same-origin',
      'Cross-Origin-Embedder-Policy': 'credentialless'
    }
  },
  preview: {
    headers: {
      'Cross-Origin-Opener-Policy': 'same-origin',
      'Cross-Origin-Embedder-Policy': 'credentialless'
    }
  }
});
