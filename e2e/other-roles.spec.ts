import { expect, test } from '@playwright/test';
import type { Page, Request } from '@playwright/test';
import { mockAll, savedVersion, signInTo } from './support/consumerCv';
import type { MockVersion, PROFILE } from './support/consumerCv';
import { scoredFields } from './support/cvScoreMock';
import { switchUsAccountsOff } from './support/usAccounts';

// Other roles for you (openspec other-roles, task 6.2): the dashboard card of five job titles,
// each in its own panel with its group, official typical pay where they work, the difference from
// their pay, "Uses N of your skills" with a CV score, and a Jobs link to the public job results.
// Every /api/account/** call, Firebase Auth and Firestore are mocked (e2e/support/consumerCv.ts):
// the default other-roles answer is `otherRolesReady`. The banner is Declined and Google Analytics
// is blocked and never reached (CODE_STANDARDS §10).
//
// PROFILE: Liz, £95,000, works in the South East.

const US = 'http://ami-us.localhost:3000';

const CAREER: MockVersion['profile'] = {
  summary: 'Finance leader.',
  roles: [
    {
      title: 'Finance Director',
      employer: null,
      start: '2021-07',
      end: 'present',
      partTime: false,
      responsibilities: ['Led budgeting and refinancing'],
      achievements: [],
      socCode: '2422',
      matchedRole: 'Finance and investment analysts and advisers'
    }
  ],
  careerBreaks: [],
  skills: ['Budgeting', 'Financial modelling'],
  education: [],
  certifications: [],
  projects: [],
  languages: []
};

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

const top = async (page: Page, testId: string): Promise<number> => {
  const box = await page.getByTestId(testId).boundingBox();
  expect(box, testId).not.toBeNull();
  return box!.y;
};

test('a UK user with a CV score sees five roles, each with pay, skills and a Jobs link', async ({
  page
}) => {
  const analytics = await blockAnalytics(page);
  await mockAll(page, { versions: [savedVersion(1, CAREER, scoredFields())] });
  await signInTo(page, '/account');

  const card = page.getByTestId('other-roles');
  await expect(card).toBeVisible();
  await expect(card.getByTestId('other-roles-intro')).toHaveText(
    /Roles that use the skills on your CV, with typical pay in South East/
  );
  const roles = card.getByTestId('other-role');
  await expect(roles).toHaveCount(5);
  await expect(card.getByTestId('other-role-title')).toHaveText([
    'Financial planner',
    'Management accountant',
    'Treasury analyst',
    'Business analyst',
    'Finance manager'
  ]);

  const first = roles.first();
  await expect(first).toContainText('Finance and investment analysts and advisers');
  await expect(first.getByTestId('other-role-skills')).toHaveText(/Uses 7 of your skills/);
  await expect(first.getByTestId('other-role-pay')).toHaveText(/£61,200.*typical/);
  await expect(first.getByTestId('other-role-pay')).toHaveText(/£33,800 less than you/);
  await expect(first.getByTestId('other-role-jobs')).toHaveAttribute(
    'href',
    '/jobs/financial-planner/uk/south-east'
  );
  // £95,300 against £95,000: within £500 reads as about the same
  await expect(roles.nth(3).getByTestId('other-role-pay')).toHaveText(/About the same as you/);
  await expect(card.getByTestId('other-roles-source')).toHaveText(
    /ONS Annual Survey of Hours and Earnings.*from your CV score/
  );

  // under "Your next move", above "Your progress"
  expect(await top(page, 'what-next')).toBeLessThan(await top(page, 'other-roles'));
  expect(await top(page, 'other-roles')).toBeLessThan(await top(page, 'progress-card'));
  // the "Jobs that match you" coming-soon card stays as it is
  await expect(page.getByTestId('what-next-jobs')).toBeVisible();
  expect(analytics).toEqual([]);
});

test('with no CV score the roles are the closest to their job, without skill counts', async ({
  page
}) => {
  await blockAnalytics(page);
  await mockAll(page);
  await signInTo(page, '/account');

  const card = page.getByTestId('other-roles');
  await expect(card.getByTestId('other-role')).toHaveCount(5);
  await expect(card.getByTestId('other-roles-intro')).toHaveText(/Roles closest to your job/);
  await expect(card.getByTestId('other-role-skills')).toHaveCount(0);
  await expect(card.getByTestId('other-roles-source')).not.toHaveText(/CV score/);
});

test('a job with no close roles gets a short line instead of the list', async ({ page }) => {
  await blockAnalytics(page);
  await mockAll(page, {
    otherRoles: (route) =>
      route.fulfill({ json: { status: 'no_links', country: 'uk', jobGroupTitle: 'Florists' } })
  });
  await signInTo(page, '/account');

  const card = page.getByTestId('other-roles');
  await expect(card.getByTestId('other-roles-none')).toHaveText(
    /shares too few skills with others/
  );
  await expect(card.getByTestId('other-role')).toHaveCount(0);
});

test('a failed load says so and tries again', async ({ page }) => {
  await blockAnalytics(page);
  // every load fails until the retry is pressed (the dashboard may mount the card twice on sign-in)
  let recovered = false;
  await mockAll(page, {
    otherRoles: (route) =>
      recovered
        ? route.fulfill({
            json: { status: 'no_links', country: 'uk', jobGroupTitle: 'Florists' }
          })
        : route.fulfill({ status: 503, json: { statusMessage: 'Unavailable.' } })
  });
  await signInTo(page, '/account');

  const card = page.getByTestId('other-roles');
  await expect(card.getByTestId('other-roles-error')).toBeVisible();
  // the other cards still load
  await expect(page.getByTestId('money-card')).toBeVisible();
  recovered = true;
  await card.getByTestId('other-roles-retry').click();
  await expect(card.getByTestId('other-roles-none')).toBeVisible();
});

test('the card hides when the server finds no job group', async ({ page }) => {
  await blockAnalytics(page);
  await mockAll(page, {
    otherRoles: (route) => route.fulfill({ json: { status: 'missing_job_group' } })
  });
  await signInTo(page, '/account');
  await expect(page.getByTestId('what-next')).toBeVisible();
  await expect(page.getByTestId('other-roles')).toHaveCount(0);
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

test('a US user sees roles in dollars, with jobs in their state', async ({ page }) => {
  await blockAnalytics(page);
  await mockAll(page, { profile: MAYA });
  await signInTo(page, '/account', US);

  const first = page.getByTestId('other-role').first();
  await expect(first.getByTestId('other-role-title')).toHaveText('Applications programmer');
  await expect(first.getByTestId('other-role-pay')).toHaveText(/\$127,500.*typical/);
  await expect(first.getByTestId('other-role-pay')).toHaveText(/\$14,500 less than you/);
  await expect(first.getByTestId('other-role-jobs')).toHaveAttribute(
    'href',
    '/jobs/applications-programmer/usa/california'
  );
  await expect(page.getByTestId('other-roles-source')).toHaveText(/BLS Occupational Employment/);
});

test('a US user sees no card while US accounts are off', async ({ page }) => {
  await blockAnalytics(page);
  await switchUsAccountsOff(page);
  const calls: string[] = [];
  page.on('request', (request) => {
    if (request.url().includes('/api/account/other-roles')) {
      calls.push(request.url());
    }
  });
  await mockAll(page, { profile: MAYA, usAccountsOff: true });
  await signInTo(page, '/account', US);
  await expect(page.getByTestId('what-next')).toBeVisible();
  await expect(page.getByTestId('other-roles')).toHaveCount(0);
  expect(calls).toEqual([]);
});
