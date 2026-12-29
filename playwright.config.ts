import { defineConfig, devices } from '@playwright/test';
import dotenv from 'dotenv';

dotenv.config();

// E2E_BUILT: run against a production build (`E2E=true pnpm build`), as CI and `pnpm test:verify`
// do, instead of the dev server. Tests read it, not CI, to know which site links to expect
// (e2e/support/built.ts). Set here for CI so there is one flag.
const built = !!process.env.CI || process.env.E2E_BUILT === 'true';
if (built) {
  process.env.E2E_BUILT = 'true';
}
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
  /* Most of the machine's cores: the suite took 17 minutes locally on 1 worker, 4 on 8 (10 was
     slower again). CI's runners have 4 cores (public repo): 3 workers, leaving one for the server. */
  workers: process.env.CI ? 3 : '80%',
  /* Reporter to use. See https://playwright.dev/docs/test-reporters */
  /* Locally the HTML report is written but never opened: opening it on a failure serves it and
     waits for Ctrl-C, so a run with a failure never ends (two left running for a day, 2026-12-29).
     `pnpm exec playwright show-report` opens it. */
  reporter: process.env.CI ? 'list' : [['line'], ['html', { open: 'never' }]],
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

  /* The server. Against a build it is the built Nitro server, started fresh: never one already on
     port 3000, which could be a stale run's or another session's. Playwright stops it when the run
     ends, passes or fails. Otherwise dev:live, not the emulator-backed dev: e2e mocks its endpoints
     and keeps its own server (local-dev-firestore-emulator). */
  webServer: {
    command: built ? 'node .output/server/index.mjs' : 'E2E=true pnpm run dev:live',
    env: { E2E: 'true', PORT: '3000' },
    url: 'http://localhost:3000',
    reuseExistingServer: !built
  }
});
