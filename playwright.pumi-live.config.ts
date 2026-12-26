/** Purpose: Run Chromium against the real Vite proxy and isolated Kestrel hosts. */
import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: './tests/pumi-live',
  workers: 1,
  retries: 0,
  timeout: 180000,
  expect: { timeout: 15000 },
  outputDir: 'build/pumi-live-results',
  reporter: 'list',
  use: {
    baseURL: 'http://127.0.0.1:4198/Pumo/',
    channel: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH
      ? undefined
      : 'chromium',
    viewport: { width: 1440, height: 900 },
    launchOptions: {
      executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH,
      args: ['--use-fake-device-for-media-stream'],
    },
  },
  webServer: {
    command:
      'node node_modules/vite/bin/vite.js --host 127.0.0.1 --port 4198 --strictPort',
    cwd: 'apps/web',
    url: 'http://127.0.0.1:4198/Pumo/',
    env: {
      VITE_PUMO_API_MODE: 'true',
      PUMO_API_TARGET: 'http://127.0.0.1:3198',
    },
    reuseExistingServer: false,
  },
});
