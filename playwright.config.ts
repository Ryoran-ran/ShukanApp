import { defineConfig } from '@playwright/test'
const baseURL = 'http://127.0.0.1:3177'
export default defineConfig({
  testDir: 'tests',
  testMatch: '**/*.spec.ts',
  timeout: 45000,
  expect: { timeout: 9000 },
  use: {
    actionTimeout: 9000,
    baseURL,
    channel: 'chrome',
    launchOptions: { args: ['--ignore-certificate-errors-spki-list=' + process.env.LIFE_MAP_TEST_PIN] },
    locale: 'ja-JP',
    viewport: { width: 1280, height: 900 },
    screenshot: 'only-on-failure',
  },
  webServer: {
    command: 'npm start',
    url: baseURL,
    reuseExistingServer: false,
    env: {
      PORT: '3177',
      LIFE_MAP_HTTPS_PORT: '3477',
      LIFE_MAP_TEST: '1',
      LIFE_MAP_TEST_DIR: process.env.LIFE_MAP_TEST_DIR!,
    },
  },
})
