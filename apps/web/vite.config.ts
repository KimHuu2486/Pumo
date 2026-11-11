/** Purpose: Build the Pages frontend and include the self-hosted font license in its artifact. */
import { readFileSync } from 'node:fs';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
export default defineConfig({
  base: '/Pumo/',
  plugins: [
    react(),
    tailwindcss(),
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
