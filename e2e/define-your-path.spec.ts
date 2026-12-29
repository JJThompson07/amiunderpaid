import { expect, test } from '@playwright/test';
import type { Page, Request } from '@playwright/test';
import { mockAll, pathsReady, pathView, PROFILE, signInTo } from './support/consumerCv';
import { switchUsAccountsOff } from './support/usAccounts';

// Define Your Path (openspec define-your-path, task 5.2): the five strongest paths as compact rows
// that open in place, one at a time, each step shaded by its pay, then the locked count with no
// locked data; an honest note for a job with no links; and the two ways in from the dashboard.
// Every /api/account/** call, Firebase Auth and Firestore are mocked (e2e/support/consumerCv.ts):
// the default paths answer is `pathsReady`. The banner is Declined and Google Analytics is blocked
// and never reached (CODE_STANDARDS §10).
//
// PROFILE: Liz, Senior Finance Analyst, £95,000, works in the South East.

const US = 'http://ami-us.localhost:3000';

const blockAnalytics = async (page: Page): Promise<Request[]> => {
  const reached: Request[] = [];
  page.on('request', (request) => {
    if (/google-analytics\.com|googletagmanager\.com/.test(request.url())) {
      reached.push(request);
    }
  });
  await page.route(/google-analytics\.com|googletagmanager\.com/, (route) => route.abort());
  return reached;
};

test('a UK user reaches their five paths from the dashboard and opens them one at a time', async ({
  page
}) => {
  const analytics = await blockAnalytics(page);
  await mockAll(page);
  await signInTo(page, '/account');

  const card = page.getByTestId('what-next-paths');
  await expect(card).toHaveText(/Define Your Path/);
  await expect(page.getByTestId('what-next-jobs')).toBeVisible();
  await expect(page.getByTestId('other-roles-paths')).toHaveAttribute('href', '/account/paths');
  await card.click();
  await expect(page).toHaveURL(/\/account\/paths$/);

  await expect(page.getByTestId('paths-intro')).toHaveText(
    /from Senior Finance Analyst, with typical pay in South East/
  );
  const rows = page.getByTestId('path-row');
  await expect(rows).toHaveCount(5);
  const toggles = page.getByTestId('path-toggle');
  // the first starts open, the rest closed
  await expect(toggles.nth(0)).toHaveAttribute('aria-expanded', 'true');
  for (const index of [1, 2, 3, 4]) {
    await expect(toggles.nth(index)).toHaveAttribute('aria-expanded', 'false');
  }

  const first = rows.nth(0);
  await expect(first.getByTestId('path-rating')).toHaveText(/Strong/);
  await expect(first.getByTestId('path-gain')).toHaveText('+£17,000');
  await expect(first.getByTestId('path-reason')).toHaveText(
    /Skills carry over well.*·.*pay up 18%/
  );
  await expect(first.getByTestId('path-you-now')).toHaveText(/Senior Finance Analyst.*£95,000/);
  await expect(first.getByTestId('path-step-title')).toHaveText('Financial manager');
  await expect(first.getByTestId('path-step-pay')).toHaveText(/£112,000.*typical.*\+£17,000/);
  // the best-paid step among the free paths is the darkest
  await expect(rows.nth(2).getByTestId('path-step').nth(2)).toHaveClass(/bg-primary-800/);

  // opening the second closes the first; tapping it again closes it
  await toggles.nth(1).click();
  await expect(toggles.nth(1)).toHaveAttribute('aria-expanded', 'true');
  await expect(toggles.nth(0)).toHaveAttribute('aria-expanded', 'false');
  await expect(rows.nth(1).getByTestId('path-step-title')).toHaveText([
    'Management accountant',
    'Financial manager'
  ]);
  // a lower-paid step stays plain, and says how much less
  await expect(rows.nth(1).getByTestId('path-step').first()).toHaveClass(/bg-white/);
  await expect(rows.nth(1).getByTestId('path-step-pay').first()).toHaveText(/−£36,600/);
  await toggles.nth(1).click();
  await expect(toggles.nth(1)).toHaveAttribute('aria-expanded', 'false');

  // a job with no published figure says so
  await toggles.nth(4).click();
  await expect(rows.nth(4).getByTestId('path-step-pay')).toHaveText(/No typical pay figure/);

  const locked = page.getByTestId('paths-locked');
  await expect(locked.getByTestId('paths-locked-count')).toHaveText(
    /780 more paths.*to 34 different jobs/
  );
  await expect(locked.getByTestId('paths-locked-soon')).toHaveText(/coming soon/);
  await expect(locked.getByRole('button')).toHaveCount(0);
  await expect(page.getByTestId('paths-source')).toHaveText(/ONS Annual Survey/);
  expect(analytics).toEqual([]);
});

test('a route of more than three moves shows its first move, a count and the end', async ({
  page
}) => {
  await blockAnalytics(page);
  const ready = pathsReady(PROFILE);
  ready.paths = [
    pathView('good', 0.25, 95000, [
      ['Accountant', '2421', 'Chartered and certified accountants', 97000],
      ['Audit technician', '3533', 'Financial and accounting technicians', 99000],
      ['Bank manager', '1131', 'Financial managers and directors', 112000],
      ['Audit director', '1139', 'Functional managers and directors n.e.c.', 118000],
      ['Chief executive', '1111', 'Chief executives and senior officials', 150700]
    ])
  ];
  await mockAll(page, { paths: (route) => route.fulfill({ json: ready }) });
  await signInTo(page, '/account/paths');

  const route = page.getByTestId('path-route');
  await expect(route).toHaveText(/Accountant\s*→.*\+3 more.*→\s*Chief executive/);
  await expect(page.getByTestId('path-step')).toHaveCount(5);
});

test('a job with no links gets an honest note, a skills link and no paths', async ({ page }) => {
  await blockAnalytics(page);
  await mockAll(page, {
    paths: (route) =>
      route.fulfill({ json: { status: 'no_links', country: 'uk', jobGroupTitle: 'Florists' } })
  });
  await signInTo(page, '/account/paths');

  const none = page.getByTestId('paths-none');
  await expect(none).toHaveText(/The skills in Florists are quite specialised/);
  await expect(none).toHaveText(/We add skills to jobs over time/);
  await expect(page.getByTestId('paths-none-link')).toHaveAttribute('href', '/account/profile');
  await expect(page.getByTestId('path-row')).toHaveCount(0);
  await expect(page.getByTestId('paths-locked')).toHaveCount(0);
});

test('a failed load says so and tries again', async ({ page }) => {
  await blockAnalytics(page);
  let recovered = false;
  await mockAll(page, {
    paths: (route) =>
      recovered
        ? route.fulfill({ json: { status: 'no_links', country: 'uk', jobGroupTitle: 'Florists' } })
        : route.fulfill({ status: 503, json: { statusMessage: 'Unavailable.' } })
  });
  await signInTo(page, '/account/paths');

  await expect(page.getByTestId('paths-error')).toBeVisible();
  recovered = true;
  await page.getByTestId('paths-retry').click();
  await expect(page.getByTestId('paths-none')).toBeVisible();
});

test('without a matched job group it asks for one', async ({ page }) => {
  await blockAnalytics(page);
  await mockAll(page, {
    paths: (route) => route.fulfill({ json: { status: 'missing_job_group' } })
  });
  await signInTo(page, '/account/paths');
  await expect(page.getByTestId('paths-missing-link')).toHaveAttribute(
    'href',
    '/account/settings#profile'
  );
});

const MAYA: Partial<typeof PROFILE> = {
  displayName: 'Maya',
  country: 'usa',
  salary: 142000,
  payCurrency: 'USD',
  jobTitle: 'Software developer',
  socCode: '15-1252',
  matchedRole: 'Software Developers',
  location: 'California',
  locationGss: 'US-CA',
  liveWhereYouWork: true,
  filingStatus: 'single',
  retirement401kPct: 5
};

test('a US user sees their paths in dollars, from BLS pay', async ({ page }) => {
  await blockAnalytics(page);
  await mockAll(page, { profile: MAYA });
  await signInTo(page, '/account', US);

  await page.getByTestId('what-next-paths').click();
  await expect(page).toHaveURL(/\/account\/paths$/);
  const first = page.getByTestId('path-row').first();
  await expect(first.getByTestId('path-step-pay')).toHaveText(/\$170,200.*typical/);
  await expect(first.getByTestId('path-gain')).toHaveText('+$28,200');
  await expect(page.getByTestId('paths-source')).toHaveText(/BLS Occupational Employment/);
});

test('a US user sees no way in while US accounts are off', async ({ page }) => {
  await blockAnalytics(page);
  await switchUsAccountsOff(page);
  await mockAll(page, { profile: MAYA, usAccountsOff: true });
  await signInTo(page, '/account', US);
  await expect(page.getByTestId('what-next')).toBeVisible();
  await expect(page.getByTestId('what-next-paths')).toHaveCount(0);

  await page.goto(`${US}/account/paths`);
  await expect(page.getByTestId('paths-coming_soon')).toBeVisible();
});
