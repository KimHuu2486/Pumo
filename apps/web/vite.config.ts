/** Purpose: Build the Pumo Web, Mobile PWA and Capacitor Mobile bundles with offline shell manifest support. */
import { readFileSync } from 'node:fs';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { VitePWA } from 'vite-plugin-pwa';

const isCapacitorBuild = process.env.CAPACITOR_BUILD === 'true';
const isRootWebDeploy =
  process.env.CF_PAGES === '1' ||
  process.env.CF_PAGES === 'true' ||
  process.env.VERCEL === '1' ||
  process.env.NETLIFY === 'true';
const basePath =
  process.env.VITE_BASE_PATH ??
  (isCapacitorBuild ? './' : isRootWebDeploy ? '/' : '/Pumo/');

export default defineConfig({
  base: basePath,
  server: {
    proxy: {
      '/api': process.env.PUMO_API_TARGET ?? 'http://127.0.0.1:3001',
    },
  },
  plugins: [
    react(),
    tailwindcss(),
    VitePWA({
      disable: isCapacitorBuild,
      registerType: 'autoUpdate',
      manifest: false,
      includeAssets: [
        'manifest.webmanifest',
        'icons/pumo-icon.svg',
        'icons/apple-touch-icon.png',
        'icons/icon-192.png',
        'icons/icon-512.png',
        'icons/icon-maskable-512.png',
      ],
      workbox: {
        globPatterns: ['**/*.{js,css,html,svg,png,webp,woff2}'],
        maximumFileSizeToCacheInBytes: 2 * 1024 * 1024,
        navigateFallbackDenylist: [/^\/api\//, /sepay-callback/],
      },
    }),
    {
      name: 'inter-font-license',
      /** Ship the license alongside the bundled font. @returns Nothing. */
      generateBundle(): void {
        this.emitFile({
          type: 'asset',
          fileName: 'assets/fonts/OFL.txt',
          source: readFileSync(
            new URL('./src/assets/fonts/OFL.txt', import.meta.url),
            'utf8',
          ),
        });
      },
    },
  ],
});
