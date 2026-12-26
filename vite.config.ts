import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { VitePWA } from 'vite-plugin-pwa';

// GitHub Pages project sites serveras från /<repo>/. Workflowen skickar den
// sökvägen som APP_BASE; lokalt och för custom domain blir den '/'.
const base = process.env.APP_BASE || '/';

export default defineConfig({
  base,
  plugins: [
    react(),
    tailwindcss(),
    VitePWA({
      registerType: 'autoUpdate',
      // Ikonerna ligger i public/ och ska med i precachen, så att appen även kan
      // installeras och startas offline.
      includeAssets: ['favicon.svg', 'apple-touch-icon.png', 'icons/*.png'],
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
        theme_color: '#000000',
        background_color: '#000000',
        display: 'standalone',
        orientation: 'portrait',
        lang: 'sv',
        start_url: base,
        scope: base,
        icons: [
          { src: 'icons/icon-192.png', sizes: '192x192', type: 'image/png' },
          { src: 'icons/icon-512.png', sizes: '512x512', type: 'image/png' },
          {
            src: 'icons/maskable-512.png',
            sizes: '512x512',
            type: 'image/png',
            purpose: 'maskable'
          }
        ]
      }
    })
  ],
  build: {
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (!id.includes('node_modules')) return undefined;
          if (id.includes('@ai-sdk/') || id.includes('/ai/')) return 'vendor-ai';
          if (id.includes('@octokit/')) return 'vendor-octokit';
          if (id.includes('@duckdb/')) return 'vendor-duckdb';
          if (id.includes('/react/') || id.includes('/react-dom/')) return 'vendor-react';
          if (id.includes('/d3-')) return 'vendor-d3';
          return undefined;
        },
      },
    },
  },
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
