import type { Page, Request } from '@playwright/test';

// Google Analytics' hosts. CI and verify run e2e against a production build, which points at the
// live GA property, so no test may reach it (CODE_STANDARDS.md §10): block it in every test that
// can load the tag, and answer the cookie banner with Decline.
export const ANALYTICS_HOSTS = /google-analytics\.com|googletagmanager\.com/;

// Blocks Google Analytics for the page, and returns the requests that tried to reach it, so a test
// can assert that none did.
export const blockAnalytics = async (page: Page): Promise<Request[]> => {
  const reached: Request[] = [];
  page.on('request', (request) => {
    if (ANALYTICS_HOSTS.test(request.url())) {
      reached.push(request);
    }
  });
  await page.route(ANALYTICS_HOSTS, (route) => route.abort());
  return reached;
};

// Visits the sites as a returning visitor who declined analytics, so the cookie banner never
// mounts. It slides in 500 ms after a page mounts, so a check for Decline straight after `goto`
// finds nothing, and the banner then takes a later click (CODE_STANDARDS.md §10). Call it before
// the first `goto`; give every origin the test visits.
export const declineAnalyticsFor = async (page: Page, origins: string[]): Promise<void> => {
  await page
    .context()
    .addCookies(origins.map((url) => ({ name: 'analytics_consent', value: 'denied', url })));
};
