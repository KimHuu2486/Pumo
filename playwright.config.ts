/** Purpose: Verify the production frontend at its GitHub Pages base on desktop and mobile. */
import { defineConfig, devices } from '@playwright/test';
export default defineConfig({
  testDir: './tests/e2e',
  fullyParallel: true,
  outputDir: 'build/test-results',
  timeout: 30000,
  retries: process.env.CI ? 1 : 0,
  workers: process.env.CI ? 2 : undefined,
  reporter: [
    ['list'],
    ['html', { open: 'never', outputFolder: 'build/playwright-report' }],
  ],
  use: {
    baseURL: 'http://127.0.0.1:4173/Pumo/',
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
    launchOptions: {
      executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH,
    },
  },
  projects: [
    {
      name: 'desktop-chromium',
      use: {
        ...devices['Desktop Chrome'],
        viewport: { width: 1672, height: 941 },
        deviceScaleFactor: 1,
      },
    },
    {
      name: 'mobile-chromium',
      use: { ...devices['Pixel 7'], viewport: { width: 390, height: 844 } },
    },
  ],
  webServer: {
    command: 'pnpm --filter @pumo/web preview',
    url: 'http://127.0.0.1:4173/Pumo/',
    reuseExistingServer: !process.env.CI,
  },
});
