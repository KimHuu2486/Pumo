/** Purpose: Configure sequential 1-worker Playwright browser E2E tests for frontend API mode via Vite proxy to the local Node.js mock HTTP server. */
import { defineConfig, devices } from '@playwright/test';

export default defineConfig({
  testDir: './tests/e2e-api',
  fullyParallel: false,
  workers: 1,
  outputDir: 'build/test-results-api',
  timeout: 45000,
  retries: 0,
  reporter: [
    ['list'],
    ['html', { open: 'never', outputFolder: 'build/playwright-report-api' }],
  ],
  use: {
    baseURL: 'http://127.0.0.1:4174/Pumo/',
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
    launchOptions: {
      executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH,
    },
  },
  projects: [
    {
      name: 'desktop-chromium-api',
      use: {
        ...devices['Desktop Chrome'],
        viewport: { width: 1672, height: 941 },
        deviceScaleFactor: 1,
      },
    },
  ],
  webServer: [
    {
      command: 'node scripts/mock-api/server.mjs',
      url: 'http://127.0.0.1:3101/health',
      env: {
        MOCK_API_PORT: '3101',
      },
      reuseExistingServer: !process.env.CI,
    },
    {
      command: 'pnpm --filter @pumo/web dev --port 4174',
      url: 'http://127.0.0.1:4174/Pumo/',
      env: {
        VITE_PUMO_API_MODE: 'true',
        PUMO_API_TARGET: 'http://127.0.0.1:3101',
      },
      reuseExistingServer: !process.env.CI,
    },
  ],
});
