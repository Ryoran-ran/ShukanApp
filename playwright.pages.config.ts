import { defineConfig } from '@playwright/test'
const baseURL = 'http://127.0.0.1:3188/ShukanApp/'
export default defineConfig({
  testDir: 'tests',
  testMatch: '**/pages.e2e.ts',
  timeout: 45000,
  expect: { timeout: 10000 },
  use: {
    baseURL,
    channel: process.env.CI ? undefined : 'chrome',
    viewport: { width: 375, height: 812 },
    locale: 'ja-JP',
  },
  webServer: { command: 'node scripts/test-pages.mjs', url: baseURL, reuseExistingServer: false },
})
