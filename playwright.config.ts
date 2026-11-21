/** Purpose: Configure browser smoke tests. Input: local frontend. Output: browser validation. */
import { defineConfig } from '@playwright/test';
export default defineConfig({
  testDir: './tests/e2e',
  use: { baseURL: 'http://127.0.0.1:4173/Pumo/' },
  webServer: {
    command: 'pnpm --filter @pumo/web dev --port 4173',
    url: 'http://127.0.0.1:4173/Pumo/',
    env: { VITE_PUMO_API_MODE: 'false' },
    reuseExistingServer: !process.env.CI,
  },
});
