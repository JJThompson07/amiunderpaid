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
