import { expect, test } from '@playwright/test';
import type { Page, Route } from '@playwright/test';
import {
  mockAll,
  monthsAgo,
  PAY_WORK,
  salaryEntry,
  savedCv,
  savedVersion,
  signInTo
} from './support/consumerCv';
import type { MockVersion } from './support/consumerCv';
import { scoredFields, summaryFields } from './support/cvScoreMock';

// 4b (openspec dashboard-history, task 6.2): the salary nudge and the Your progress card on
// /account, and the /account/progress page. Every Firebase, analytics and /api/account/** call is
// mocked (e2e/support/consumerCv.ts), the salary history and nudge with the server's own rules;
// the cookie banner is declined and GA/GTM aborted there.

const role = (
  title: string,
  start: string,
  end: string,
  achievements: string[] = [],
  employer: string | null = null
): MockVersion['profile']['roles'][number] => ({
  title,
  employer,
  start,
  end,
  partTime: false,
  responsibilities: ['Ran the team'],
  achievements,
  socCode: '1131',
  matchedRole: 'Financial managers and directors'
});

const careerWith = (
  roles: MockVersion['profile']['roles'],
  careerBreaks: { start: string; end: string }[] = []
): MockVersion['profile'] => ({
  summary: 'Finance leader.',
  roles,
  careerBreaks,
  skills: ['Budgeting'],
  education: [],
  certifications: [],
  projects: [],
  languages: []
});

const DIRECTOR = careerWith([
  role('Financial Controller', '2019-01', '2021-06', ['Cut close time by 40%']),
  role('Finance Director', '2021-07', 'present')
]);
const HEAD = careerWith([
  role('Finance Director', '2021-07', '2025-12'),
  role('Head of Finance', '2026-01', 'present')
]);

const DESKTOP = { width: 1280, height: 900 };
const PHONE = { width: 390, height: 844 };

const box = async (
  page: Page,
  testId: string
): Promise<{ x: number; y: number; width: number; height: number }> => {
  const found = await page.getByTestId(testId).boundingBox();
  expect(found, testId).not.toBeNull();
  return found!;
};

/** The dashboard once its progress card has loaded, so the nudge has had its chance. */
const dashboardSettled = async (page: Page): Promise<void> => {
  await expect(page.getByTestId('progress-card')).toBeVisible();
  await expect(page.getByTestId('progress-card').locator('.animate-spin')).toHaveCount(0);
};

test.use({ viewport: DESKTOP });

test.describe('the salary nudge', () => {
  for (const viewport of [DESKTOP, PHONE]) {
    test(`asks after a new role in the career profile at ${viewport.width}px`, async ({ page }) => {
      await page.setViewportSize(viewport);
      await mockAll(page, {
        versions: [savedVersion(1, HEAD)],
        salaryEntries: [salaryEntry('s1', 95000, monthsAgo(2), 'settings', 'Finance Director')]
      });
      await signInTo(page, '/account');
      const nudge = page.getByTestId('salary-nudge');
      await expect(nudge).toHaveAttribute('data-reason', 'role');
      await expect(nudge.getByTestId('salary-nudge-question')).toHaveText(
        'Is £95,000 still your salary?'
      );
      await expect(nudge.getByTestId('salary-nudge-reason')).toHaveText(
        'Your career profile has a new role, Head of Finance. Update your salary to keep your pay check right.'
      );
      await expect(nudge.getByTestId('salary-nudge-input')).toHaveValue('95,000');
      // under the banner, above the CV score
      const banner = await box(page, 'account-home');
      const strip = await box(page, 'salary-nudge');
      const score = await box(page, 'cv-score-card');
      expect(banner.y + banner.height).toBeLessThanOrEqual(strip.y);
      expect(strip.y + strip.height).toBeLessThanOrEqual(score.y);
    });
  }

  test('asks once the salary is 12 months old', async ({ page }) => {
    await mockAll(page, { salaryEntries: [salaryEntry('s1', 95000, monthsAgo(13))] });
    await signInTo(page, '/account');
    const nudge = page.getByTestId('salary-nudge');
    await expect(nudge).toHaveAttribute('data-reason', 'year');
    await expect(nudge.getByTestId('salary-nudge-reason')).toHaveText(
      'You last updated it over a year ago. Keeping it current keeps your pay check right.'
    );
  });

  test('stays away when the salary was saved before any career profile', async ({ page }) => {
    await mockAll(page, {
      versions: [savedVersion(1, HEAD)],
      salaryEntries: [salaryEntry('s1', 95000, monthsAgo(2), 'onboarding', null)]
    });
    await signInTo(page, '/account');
    await dashboardSettled(page);
    await expect(page.getByTestId('salary-nudge')).toHaveCount(0);
  });

  test('waits for a slow career profile instead of flickering', async ({ page }) => {
    await mockAll(page, {
      versions: [savedVersion(1, DIRECTOR)],
      salaryEntries: [salaryEntry('s1', 95000, monthsAgo(2), 'settings', 'Head of Finance')]
    });
    let release: () => void = () => undefined;
    const held = new Promise<void>((resolve) => (release = resolve));
    // registered after mockAll, so it answers first; the held request then falls through
    await page.route(/\/api\/account\/cv\/versions$/, async (route) => {
      await held;
      await route.fallback();
    });
    const history = page.waitForResponse(/\/api\/account\/salary-history$/);
    await signInTo(page, '/account');
    await history;
    await expect(page.getByTestId('pay-card')).toBeVisible();
    await expect(page.getByTestId('salary-nudge')).toHaveCount(0);
    release();
    await expect(page.getByTestId('salary-nudge')).toHaveAttribute('data-reason', 'role');
  });

  test('falls back to the yearly reason when the career profile fails to load', async ({
    page
  }) => {
    await mockAll(page, {
      versions: [savedVersion(1, HEAD)],
      salaryEntries: [salaryEntry('s1', 95000, monthsAgo(14), 'settings', 'Finance Director')]
    });
    await page.route(/\/api\/account\/cv\/versions$/, (route) =>
      route.fulfill({ status: 503, json: { statusMessage: 'Temporarily unavailable.' } })
    );
    await signInTo(page, '/account');
    await expect(page.getByTestId('salary-nudge')).toHaveAttribute('data-reason', 'year');
  });

  test('stays away when the salary history fails to load', async ({ page }) => {
    await mockAll(page, {
      salaryEntries: [salaryEntry('s1', 95000, monthsAgo(14))],
      salaryHistory: (route: Route) =>
        route.fulfill({ status: 503, json: { statusMessage: 'Temporarily unavailable.' } })
    });
    await signInTo(page, '/account');
    await expect(page.getByTestId('progress-card-error')).toBeVisible();
    await expect(page.getByTestId('salary-nudge')).toHaveCount(0);
    // everything else on the dashboard is still there
    await expect(page.getByTestId('pay-card')).toContainText('above typical pay');
  });

  test('saving a new salary ends the nudge and refreshes Your pay', async ({ page }) => {
    const mocks = await mockAll(page, {
      salaryEntries: [salaryEntry('s1', 95000, monthsAgo(13))]
    });
    await signInTo(page, '/account');
    const nudge = page.getByTestId('salary-nudge');
    await expect(page.getByTestId('pay-card')).toContainText('£33,800 above typical pay');
    await nudge.getByTestId('salary-nudge-input').fill('abc');
    await nudge.getByTestId('salary-nudge-save').click();
    await expect(nudge.getByTestId('salary-nudge-error')).toContainText(
      'Enter a valid annual salary.'
    );
    await nudge.getByTestId('salary-nudge-input').fill('£99,000');
    await nudge.getByTestId('salary-nudge-save').click();
    await expect(page.getByTestId('salary-nudge')).toHaveCount(0);
    expect(mocks).toContainEqual({
      call: 'POST /api/account/salary-history',
      body: { action: 'save', salary: 99000 }
    });
    const expected = 99000 - PAY_WORK.typicalPay;
    await expect(page.getByTestId('pay-card')).toContainText(
      `£${expected.toLocaleString('en-GB')} above typical pay`
    );
    await expect(page.getByTestId('profile-summary-salary')).toContainText('£99,000');
  });

  test('"It hasn\'t changed" records the same figure and ends the nudge', async ({ page }) => {
    const mocks = await mockAll(page, {
      salaryEntries: [salaryEntry('s1', 95000, monthsAgo(13))]
    });
    await signInTo(page, '/account');
    await page.getByTestId('salary-nudge-unchanged').click();
    await expect(page.getByTestId('salary-nudge')).toHaveCount(0);
    expect(mocks).toContainEqual({
      call: 'POST /api/account/salary-history',
      body: { action: 'unchanged' }
    });
    expect(mocks.salary.entries[0]).toMatchObject({ amount: 95000, source: 'unchanged' });
    await page.reload();
    await dashboardSettled(page);
    await expect(page.getByTestId('salary-nudge')).toHaveCount(0);
  });

  test('× hides it across reloads until the next reason', async ({ page }) => {
    const mocks = await mockAll(page, {
      versions: [savedVersion(1, DIRECTOR)],
      salaryEntries: [salaryEntry('s1', 95000, monthsAgo(13), 'settings', 'Finance Director')]
    });
    await signInTo(page, '/account');
    await expect(page.getByTestId('salary-nudge')).toHaveAttribute('data-reason', 'year');
    await page.getByTestId('salary-nudge-dismiss').click();
    await expect(page.getByTestId('salary-nudge')).toHaveCount(0);
    expect(mocks.salary.dismissal).toMatchObject({ reason: 'year', yearCycle: 1 });

    await page.reload();
    await dashboardSettled(page);
    await expect(page.getByTestId('salary-nudge')).toHaveCount(0);

    // a new role in the career profile is a new reason
    mocks.versions.unshift(savedVersion(2, HEAD));
    await page.reload();
    await expect(page.getByTestId('salary-nudge')).toHaveAttribute('data-reason', 'role');
  });
});

// two points or more on each chart, with a rules change between Version 2 and 3
const VERSIONS = [
  savedVersion(3, DIRECTOR, summaryFields(48, 2)),
  savedVersion(2, DIRECTOR, summaryFields(42, 1)),
  savedVersion(1, DIRECTOR, summaryFields(36, 1))
];
const SALARIES = [
  salaryEntry('s3', 58000, '2026-12-14T10:00:00.000Z', 'nudge', 'Finance Director'),
  salaryEntry('s2', 54000, '2026-03-02T10:00:00.000Z', 'unchanged', 'Finance Director'),
  salaryEntry('s1', 54000, '2025-03-01T10:00:00.000Z', 'backfill', null)
];

test.describe('Your progress on the dashboard', () => {
  for (const viewport of [DESKTOP, PHONE]) {
    test(`draws both charts in miniature with the change since the first at ${viewport.width}px`, async ({
      page
    }) => {
      await page.setViewportSize(viewport);
      await mockAll(page, {
        profile: { salary: 58000 },
        versions: VERSIONS,
        salaryEntries: SALARIES
      });
      await signInTo(page, '/account');
      const card = page.getByTestId('progress-card');
      await expect(card.getByTestId('progress-card-score-change')).toHaveText(
        '+12 since Version 1'
      );
      await expect(card.getByTestId('progress-card-salary-change')).toHaveText(
        '+£4,000 since Mar 2025'
      );
      await expect(
        card.getByTestId('progress-card-score').getByTestId('progress-chart-points')
      ).toContainText('Version 3: 48');
      await expect(
        card.getByTestId('progress-card-salary').getByTestId('progress-chart-points')
      ).toContainText('Dec 2026: £58k');
      await expect(card.locator('canvas')).toHaveCount(2);
      await expect(card.getByTestId('progress-card-empty')).toHaveCount(0);
      // side by side on a wide screen, stacked on a phone
      const score = await box(page, 'progress-card-score');
      const salary = await box(page, 'progress-card-salary');
      if (viewport.width >= 900) {
        expect(score.x + score.width).toBeLessThanOrEqual(salary.x);
      } else {
        expect(score.y + score.height).toBeLessThanOrEqual(salary.y);
      }

      await card.getByTestId('progress-card-link').click();
      await expect(page).toHaveURL(/\/account\/progress$/);
      await expect(page.getByRole('heading', { level: 1 })).toHaveText('Your progress');
    });
  }

  test('with fewer than two points, says it builds as they update', async ({ page }) => {
    await mockAll(page, {
      versions: [savedVersion(1, DIRECTOR, summaryFields(36, 1))],
      salaryEntries: [salaryEntry('s1', 95000, monthsAgo(1), 'onboarding')]
    });
    await signInTo(page, '/account');
    const card = page.getByTestId('progress-card');
    await expect(card.getByTestId('progress-card-empty')).toHaveText(
      'Your progress builds as you save your career profile and update your salary.'
    );
    await expect(card.getByTestId('progress-card-charts')).toHaveCount(0);
  });

  test('leaves out a chart with one point but draws the other', async ({ page }) => {
    await mockAll(page, {
      profile: { salary: 58000 },
      versions: [savedVersion(1, DIRECTOR, summaryFields(36, 1))],
      salaryEntries: SALARIES
    });
    await signInTo(page, '/account');
    const card = page.getByTestId('progress-card');
    await expect(card.getByTestId('progress-card-salary')).toBeVisible();
    await expect(card.getByTestId('progress-card-score')).toHaveCount(0);
  });
});

test.describe('the progress page', () => {
  test('signed out, it sends you to log in and back', async ({ page }) => {
    await mockAll(page);
    await page.goto('/account/progress');
    await expect(page).toHaveURL(/\/account\/login\?redirect=(%2F|\/)account(%2F|\/)progress$/);
  });

  test('draws both charts, marking the rules change and noting "It hasn\'t changed"', async ({
    page
  }) => {
    await mockAll(page, {
      profile: { salary: 58000 },
      versions: VERSIONS,
      salaryEntries: SALARIES
    });
    await signInTo(page, '/account/progress');
    // the breadcrumbs lead back, not a back link (openspec account-navigation)
    const crumbs = page.getByTestId('account-breadcrumbs');
    await expect(crumbs.getByTestId('account-breadcrumb-0')).toHaveAttribute('href', '/account');
    await expect(crumbs).toContainText('Your future');
    await expect(crumbs.locator('[aria-current="page"]')).toContainText('Progress');
    await expect(page.getByTestId('progress-back')).toHaveCount(0);

    const score = page.getByTestId('progress-score');
    await expect(score.getByTestId('progress-score-change')).toHaveText('+12 since Version 1');
    await expect(score.getByTestId('progress-chart-points')).toContainText('Version 1: 36');
    await expect(score.getByTestId('progress-score-note')).toHaveText(
      "Scores before and after a rules change aren't strictly comparable."
    );
    await expect(score.locator('canvas')).toHaveCount(1);

    const salary = page.getByTestId('progress-salary');
    await expect(salary.getByTestId('progress-salary-change')).toHaveText('+£4,000 since Mar 2025');
    await expect(salary.getByTestId('progress-chart-points')).toContainText('Mar 2026: £54k');
    await expect(salary.getByTestId('progress-salary-note')).toHaveText(
      'Mar 2026: "It hasn\'t changed".'
    );
  });

  test('with one point on each, a note says it fills in instead of a chart', async ({ page }) => {
    await mockAll(page, {
      versions: [savedVersion(1, DIRECTOR, summaryFields(36, 1))],
      salaryEntries: [salaryEntry('s1', 95000, monthsAgo(1), 'onboarding')]
    });
    await signInTo(page, '/account/progress');
    await expect(page.getByTestId('progress-score-empty')).toContainText(
      'Your CV score shows here over time. It fills in as you save new versions.'
    );
    await expect(page.getByTestId('progress-salary-empty')).toContainText(
      'Your salary shows here over time. It fills in as you update it.'
    );
    await expect(page.locator('canvas')).toHaveCount(0);
  });

  test('a chart that fails to load says so on its own card, and retries', async ({ page }) => {
    // fails until the test says otherwise: $fetch retries a 503 GET once by itself
    let down = true;
    const mocks = await mockAll(page, {
      profile: { salary: 58000 },
      versions: VERSIONS,
      salaryEntries: SALARIES,
      salaryHistory: (route: Route) =>
        down
          ? route.fulfill({ status: 503, json: { statusMessage: 'Temporarily unavailable.' } })
          : route.fulfill({ json: { entries: mocks.salary.entries, dismissal: null } })
    });
    await signInTo(page, '/account/progress');
    await expect(page.getByTestId('progress-salary-error')).toBeVisible();
    await expect(page.getByTestId('progress-score').locator('canvas')).toHaveCount(1);
    await expect(page.getByTestId('progress-history-error')).toBeVisible();
    await expect(page.getByTestId('progress-history-item')).toHaveCount(3);

    down = false;
    await page.getByTestId('progress-salary-retry').click();
    await expect(page.getByTestId('progress-salary').locator('canvas')).toHaveCount(1);
    await expect(page.getByTestId('progress-history-error')).toHaveCount(0);
  });

  test('Your career lists roles and breaks newest first, with a score tip', async ({ page }) => {
    const career = careerWith(
      [
        role('Software Engineer', '2016-09', '2020-12', ['Cut build time by 40%'], 'Northgate'),
        role('Senior Platform Engineer', '2021-07', '2026-10', ['Cut costs by 20%']),
        role('Lead Platform Engineer', '2026-11', 'present', [], 'Kestrel Systems')
      ],
      [{ start: '2021-01', end: '2021-06' }]
    );
    await mockAll(page, { versions: [savedVersion(1, career, scoredFields())] });
    await signInTo(page, '/account/progress');
    const items = page.getByTestId('progress-career-item');
    await expect(items).toHaveCount(4);
    await expect(items.nth(0)).toContainText('Lead Platform Engineer');
    await expect(items.nth(0)).toContainText('Kestrel Systems · Nov 2026 – now');
    await expect(items.nth(0).getByTestId('progress-career-tip')).toBeVisible();
    await expect(items.nth(1)).toContainText('Senior Platform Engineer');
    await expect(items.nth(1)).toContainText('Jul 2021 – Oct 2026 · 5.3 years');
    await expect(items.nth(2)).toHaveText('Career break · Jan 2021 – Jun 2021');
    await expect(items.nth(3)).toContainText(/Northgate · Sept? 2016 – Dec 2020/);
    await expect(page.getByTestId('progress-career-open')).toHaveAttribute(
      'href',
      '/account/profile'
    );
  });

  test('History lists versions, salaries and CVs newest first, five at a time', async ({
    page
  }) => {
    await mockAll(page, {
      profile: { salary: 58000 },
      versions: [
        savedVersion(2, DIRECTOR, {
          ...summaryFields(42, 1),
          createdAt: '2026-12-10T10:00:00.000Z'
        }),
        savedVersion(1, DIRECTOR, {
          ...summaryFields(36, 1),
          createdAt: '2026-11-01T10:00:00.000Z'
        })
      ],
      salaryEntries: SALARIES,
      cvs: [savedCv('cv2', 'Platform CV', 8), savedCv('cv1', 'First CV', 5)]
    });
    await signInTo(page, '/account/progress');
    const items = page.getByTestId('progress-history-item');
    await expect(items).toHaveCount(5);
    await expect(items.nth(0)).toContainText('Salary updated to £58,000');
    await expect(items.nth(0)).toContainText('14 Dec 2026');
    await expect(items.nth(0).getByRole('link')).toHaveAttribute(
      'href',
      '/account/settings#profile'
    );
    await expect(items.nth(1)).toContainText('Career profile Version 2 · CV score 42');
    await expect(items.nth(1).getByRole('link')).toHaveAttribute('href', '/account/score');
    await expect(items.nth(2)).toContainText('Saved CV "Platform CV"');
    await expect(items.nth(2).getByRole('link')).toHaveAttribute('href', '/account/cvs?cv=cv2');
    await expect(items.nth(3)).toContainText('Saved CV "First CV"');
    await expect(items.nth(4)).toContainText('Career profile Version 1 · CV score 36');

    await page.getByTestId('progress-history-more').click();
    await expect(items).toHaveCount(7);
    await expect(items.nth(5)).toContainText('Salary confirmed: £54,000');
    await expect(items.nth(6)).toContainText('Salary recorded: £54,000');
    await expect(page.getByTestId('progress-history-more')).toHaveCount(0);
    await expect(page.getByTestId('progress-history')).toContainText(
      'Reports, paths and job matches will appear here as each tool arrives.'
    );
  });

  test('History says why a version has no score', async ({ page }) => {
    // saved while scoring was down: the mocked server lists it as unavailable
    await mockAll(page, { versions: [savedVersion(1, DIRECTOR)] });
    await signInTo(page, '/account/progress');
    await expect(page.getByTestId('progress-history-item').first()).toContainText(
      'Career profile Version 1 · Not scored: scoring was unavailable'
    );
  });

  test('with no career profile yet, offers the upload and the form', async ({ page }) => {
    await mockAll(page, { salaryEntries: [salaryEntry('s1', 95000, monthsAgo(1), 'onboarding')] });
    await signInTo(page, '/account/progress');
    await expect(page.getByTestId('progress-career-empty')).toContainText(
      'Add your career to see your roles here.'
    );
    await expect(page.getByTestId('progress-career-upload')).toHaveAttribute('href', '/account/cv');
    await expect(page.getByTestId('progress-career-manual')).toHaveAttribute(
      'href',
      '/account/profile?mode=manual'
    );
    await expect(page.getByTestId('progress-score-empty')).toContainText(
      "Your CV score shows here over time, once you've saved a career profile."
    );
  });

  test('stacks the cards in order on a phone', async ({ page }) => {
    await page.setViewportSize(PHONE);
    await mockAll(page, {
      profile: { salary: 58000 },
      versions: VERSIONS,
      salaryEntries: SALARIES,
      cvs: [savedCv('cv1', 'Platform engineering CV for senior and lead roles', 8)]
    });
    await signInTo(page, '/account/progress');
    await expect(page.getByTestId('progress-history-item').first()).toBeVisible();
    // nothing wider than the phone (a long history line once pushed the cards past it)
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
      PHONE.width
    );
    const order = ['progress-score', 'progress-salary', 'progress-career', 'progress-history'];
    const boxes = await Promise.all(order.map((id) => box(page, id)));
    for (let index = 1; index < boxes.length; index += 1) {
      expect(boxes[index - 1]!.y + boxes[index - 1]!.height).toBeLessThanOrEqual(boxes[index]!.y);
    }
  });
});
