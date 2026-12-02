/** Purpose: Configure desktop and mobile browser E2E tests against the sandbox frontend. */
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
      testIgnore: /layout-stability/,
      use: {
        ...devices['Desktop Chrome'],
        viewport: { width: 1672, height: 941 },
        deviceScaleFactor: 1,
      },
    },
    {
      name: 'mobile-chromium',
      testIgnore: /layout-stability|allocation-visuals/,
      use: { ...devices['Pixel 7'], viewport: { width: 390, height: 844 } },
    },
    {
      name: 'stability-desktop',
      testMatch: /layout-stability/,
      grepInvert: /phone chrome/,
      use: {
        ...devices['Desktop Chrome'],
        viewport: { width: 1440, height: 900 },
        deviceScaleFactor: 1,
        launchOptions: {
          executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH,
          ignoreDefaultArgs: ['--hide-scrollbars'],
        },
      },
    },
    {
      name: 'stability-mobile',
      testMatch: /layout-stability/,
      use: {
        ...devices['Pixel 7'],
        viewport: { width: 390, height: 844 },
        launchOptions: {
          executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH,
          ignoreDefaultArgs: ['--hide-scrollbars'],
        },
      },
    },
  ],
  webServer: {
    command: 'pnpm --filter @pumo/web dev --port 4173',
    url: 'http://127.0.0.1:4173/Pumo/',
    env: { VITE_PUMO_API_MODE: 'false' },
    reuseExistingServer: !process.env.CI,
  },
});
