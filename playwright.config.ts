import { defineConfig, devices } from '@playwright/test';
import dotenv from 'dotenv';

dotenv.config();
/**
 * See https://playwright.dev/docs/test-configuration.
 */
export default defineConfig({
  testDir: './e2e',
  /* Run tests in files in parallel */
  fullyParallel: false,
  /* Fail the build on CI if you accidentally left test.only in the source code. */
  forbidOnly: !!process.env.CI,
  /* Retry on CI only */
  retries: process.env.CI ? 2 : 0,
  /* Opt out of parallel tests on CI. */
  workers: 1,
  /* Reporter to use. See https://playwright.dev/docs/test-reporters */
  reporter: process.env.CI ? 'list' : 'html',
  /* Shared settings for all the projects below. See https://playwright.dev/docs/api/class-testoptions. */
  use: {
    /* Base URL to use in actions like `await page.goto('/')`. */
    baseURL: 'http://localhost:3000',
    locale: 'en-GB',
    timezoneId: 'Europe/London',

    /* Collect trace when retrying the failed test. See https://playwright.dev/docs/trace-viewer */
    trace: 'on-first-retry'
  },

  /* Configure projects for major browsers */
  projects: [
    {
      name: 'chromium',
      use: { ...devices['Desktop Chrome'] },
      testIgnore: /.*ssr\.spec\.ts/
    },

    {
      name: 'firefox',
      use: { ...devices['Desktop Firefox'] },
      testIgnore: /.*ssr\.spec\.ts/
    },
    {
      name: 'ssr',
      use: {
        ...devices['Desktop Chrome'],
        javaScriptEnabled: false
      },
      testMatch: /.*ssr\.spec\.ts/
    }
  ],

  /* Run your local dev server before starting the tests. Locally that's dev:live, not the
     emulator-backed dev: e2e mocks its endpoints and keeps its own server (local-dev-firestore-emulator). */
  webServer: {
    command: `E2E=true pnpm run ${process.env.CI ? 'preview' : 'dev:live'}`,
    url: 'http://localhost:3000',
    reuseExistingServer: !process.env.CI
  }
});
