/** Purpose: Configure the frontend build. Input: Vite lifecycle. Output: React and Tailwind configuration. */
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
export default defineConfig({ plugins: [react(), tailwindcss()] });
