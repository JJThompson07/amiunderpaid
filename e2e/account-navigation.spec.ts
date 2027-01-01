import { expect, type Page, test } from '@playwright/test';
import { blockAnalytics } from './support/analytics';
import {
  mockAll,
  PATHS_TREE_JOBS,
  reachPreview,
  savedCv,
  savedVersion,
  signInTo
} from './support/consumerCv';
import type { MockVersion, PROFILE } from './support/consumerCv';
import { scoredFields, summaryFields } from './support/cvScoreMock';
import { expectNoSideScroll } from './support/layout';
import { mockDive } from './support/pathDiveMock';
import { switchUsAccountsOff } from './support/usAccounts';

// The account's side menu and breadcrumbs (openspec account-navigation, task 6.2): the five
// groups on every signed-in page, the current page marked, the trail back up from pages below,
// the phone's menu panel, the US switch, the dashboard saying each thing once, and the titled
// sections of the CV upload and Define Your Path. Every /api/account/** call, Firebase Auth and
// Firestore are mocked (e2e/support/consumerCv.ts): nothing here reaches a live endpoint. Signing in
// sets analytics_consent=denied, and Google Analytics is blocked (CODE_STANDARDS §10).

const DESKTOP = { width: 1280, height: 900 };
const PHONE = { width: 390, height: 844 };
const US = 'http://ami-us.localhost:3000';
const TREE = '2422';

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

// a career profile version to score
const CAREER: MockVersion['profile'] = {
  summary: 'Finance leader.',
  roles: [
    {
      title: 'Finance Director',
      employer: null,
      start: '2019-01',
      end: 'present',
      partTime: false,
      responsibilities: ['Led budgeting and refinancing'],
      achievements: [],
      socCode: '1131',
      matchedRole: 'Financial managers and directors'
    }
  ],
  careerBreaks: [],
  skills: ['Budgeting', 'Excel'],
  education: [],
  certifications: [],
  projects: [],
  languages: []
};

const menu = (page: Page): ReturnType<Page['getByTestId']> => page.getByTestId('account-side-menu');
const crumbs = (page: Page): ReturnType<Page['getByTestId']> =>
  page.getByTestId('account-breadcrumbs');
const current = (page: Page): ReturnType<Page['locator']> =>
  crumbs(page).locator('[aria-current="page"]');

test.beforeEach(async ({ page }) => {
  await blockAnalytics(page);
});

test.describe('on a desktop', () => {
  test.use({ viewport: DESKTOP });

  test('the menu reaches every group, marks the page and leaves the dashboard without a trail', async ({
    page
  }) => {
    await mockAll(page);
    await signInTo(page, '/account');
    const side = menu(page);
    await expect(side).toBeVisible();
    await expect(page.getByTestId('account-menu-button')).toHaveCount(0);
    await expect(side.getByTestId('account-nav-name')).toHaveText('Liz');
    await expect(side.getByTestId('account-nav-balance')).toContainText('credits');
    // a full-size touch target, like every other item in the menu
    expect(
      (await side.getByTestId('account-nav-balance').boundingBox())!.height
    ).toBeGreaterThanOrEqual(44);
    await expect(side.getByTestId('account-nav-dashboard')).toHaveAttribute('aria-current', 'page');
    await expect(crumbs(page)).toHaveCount(0);

    for (const [id, path, group] of [
      ['profile', '/account/profile', 'You'],
      ['living', '/account/living', 'Your money'],
      ['progress', '/account/progress', 'Your future'],
      ['credits', '/account/credits', 'Reports & credits']
    ] as const) {
      await side.getByTestId(`account-nav-${id}`).click();
      await expect(page).toHaveURL(new RegExp(`${path}$`));
      await expect(menu(page).getByTestId(`account-nav-${id}`)).toHaveAttribute(
        'aria-current',
        'page'
      );
      await expect(menu(page).locator('[aria-current="page"]')).toHaveCount(1);
      await expect(crumbs(page)).toContainText(group);
      await expect(crumbs(page).getByTestId('account-breadcrumb-0')).toHaveAttribute(
        'href',
        '/account'
      );
    }

    await menu(page).getByTestId('account-nav-settings').click();
    await expect(page).toHaveURL(/\/account\/settings$/);
    // Settings has no group: Account › Settings
    await expect(crumbs(page).locator('li')).toHaveCount(2);
    await expect(current(page)).toContainText('Settings');
    await expectNoSideScroll(page);
  });

  test('a page below a menu item marks its parent and ends the trail in its own name', async ({
    page
  }) => {
    await mockAll(page, {
      cvs: [savedCv('cv-1', 'Finance CV', 18), savedCv('cv-2', 'Product CV', 17)],
      versions: [savedVersion(1, CAREER, scoredFields())]
    });
    await signInTo(page, '/account/cv');
    await expect(menu(page).getByTestId('account-nav-cvs')).toHaveAttribute('aria-current', 'page');
    await expect(current(page)).toContainText('Upload a CV');
    await expect(crumbs(page).getByRole('link', { name: /My CVs/ })).toHaveAttribute(
      'href',
      '/account/cvs'
    );

    // a saved CV asked for by link: its name, and My CVs takes ?cv= away on the same page
    await page.goto('/account/cvs?cv=cv-1');
    await expect(current(page)).toHaveText('Finance CV');
    // picking another CV: the link and the breadcrumb follow it
    await page.getByTestId('saved-cv-row').filter({ hasText: 'Product CV' }).click();
    await expect(page).toHaveURL(/\/account\/cvs\?cv=cv-2$/);
    await expect(current(page)).toHaveText('Product CV');
    await crumbs(page)
      .getByRole('link', { name: /My CVs/ })
      .click();
    await expect(page).toHaveURL(/\/account\/cvs$/);
    await expect(current(page)).toContainText('My CVs');

    // a report: its heading
    await page.goto('/account/reports/cv_score');
    await expect(menu(page).getByTestId('account-nav-reports')).toHaveAttribute(
      'aria-current',
      'page'
    );
    const heading = (await page.getByTestId('report-title').first().textContent())!.trim();
    expect(heading).toMatch(/^Your CV scored \d+ out of 100$/);
    await expect(current(page)).toHaveText(heading);
    await crumbs(page)
      .getByRole('link', { name: /Reports/ })
      .click();
    await expect(page).toHaveURL(/\/account\/reports$/);
  });

  test('a path plan ends the trail in the job it reaches', async ({ page }) => {
    const socs = ['2421', '1131'];
    const steps = socs.map((soc) => ({
      soc,
      title: PATHS_TREE_JOBS[soc]!.t,
      groupTitle: PATHS_TREE_JOBS[soc]!.g,
      overlap: 0.3
    }));
    await mockAll(page, {
      pathsState: { unlocked: true, chosen: socs },
      pathsDive: { dives: [mockDive(TREE, socs, steps, 'Senior Finance Analyst')] }
    });
    await signInTo(page, `/account/paths/plan/${TREE}__${socs.join('_')}`);
    await expect(menu(page).getByTestId('account-nav-paths')).toHaveAttribute(
      'aria-current',
      'page'
    );
    await expect(current(page)).toHaveText(PATHS_TREE_JOBS['1131']!.t);
    await expect(crumbs(page)).toContainText('Your future');
  });

  test('the menu asks for no more than the page did', async ({ page }) => {
    await mockAll(page);
    const calls: string[] = [];
    page.on('request', (request) => {
      const { pathname } = new URL(request.url());
      if (pathname.startsWith('/api/account')) {
        calls.push(`${request.method()} ${pathname}`);
      }
    });
    await signInTo(page, '/account/progress');
    await expect(menu(page).getByTestId('account-nav-balance')).toBeVisible();
    // the header pill and the menu share one balance request; the menu reads no profile
    expect(calls.filter((call) => call === 'GET /api/account/credits')).toHaveLength(1);
    const before = calls.length;
    await menu(page).getByTestId('account-nav-regions').click();
    await expect(page).toHaveURL(/\/account\/regions$/);
    await expect(page.getByTestId('regions-summary')).toBeVisible();
    // moving by the menu: the balance is already loaded
    expect(calls.slice(before).filter((call) => call.endsWith('/credits'))).toHaveLength(0);
  });

  test('signing out from the menu goes to the login page', async ({ page }) => {
    await mockAll(page);
    await signInTo(page, '/account/living');
    await menu(page).getByTestId('account-nav-sign-out').click();
    await expect(page).toHaveURL(/\/account\/login/);
  });

  test('the dashboard says the band and the CV score once each', async ({ page }) => {
    await mockAll(page, { versions: [savedVersion(1, CAREER, summaryFields(52))] });
    await signInTo(page, '/account');
    await expect(page.getByTestId('account-home-summary')).toContainText('band');
    await expect(page.getByTestId('career-profile-version')).toHaveText('Version 1');
    await expect(page.getByTestId('career-profile-band')).not.toContainText('band');
    await expect(page.getByTestId('account-home-metrics')).not.toContainText('CV score');
    await expect(page.getByTestId('cv-score-card-total')).toHaveText('52');
    await expect(page.getByTestId('cv-score-card-saves')).toContainText('scored saves left');
    await expect(page.getByTestId('what-next-cv')).toHaveCount(0);
  });

  test('the CV upload shows each step as its own section, with a way back to Check details', async ({
    page
  }) => {
    const mocked = await mockAll(page);
    await signInTo(page, '/account/cv');
    await expect(page.getByTestId('cv-steps')).toBeVisible();
    await expect(page.getByTestId('cv-steps-mobile')).toBeHidden();
    await expect(page.getByTestId('cv-section-upload')).toHaveAttribute('data-state', 'current');
    await expect(page.getByTestId('cv-section-check')).toHaveAttribute('data-state', 'upcoming');
    await expect(page.getByTestId('cv-section-read')).toContainText('AI read');

    await reachPreview(page);
    await expect(page.getByTestId('cv-step-save')).toHaveAttribute('aria-current', 'step');
    await expect(page.getByTestId('cv-section-upload')).toHaveAttribute('data-state', 'done');
    await expect(page.getByTestId('cv-section-check')).toHaveAttribute('data-state', 'done');
    await expect(page.getByTestId('cv-section-check-line')).toHaveText('Remove them for me');
    await expect(page.getByTestId('cv-section-save')).toHaveAttribute('data-state', 'current');
    const confirms = (): number =>
      mocked.filter(({ call }) => call.includes('/api/account/cv/confirm')).length;
    expect(confirms()).toBe(1);

    // back to Check details: the name typed and the choice made are still there
    await page.getByTestId('cv-back-to-check').click();
    await expect(page.getByTestId('cv-section-check')).toHaveAttribute('data-state', 'current');
    await expect(page.getByTestId('cv-name-input')).toHaveValue('Elizabeth Ward');
    await expect(page.getByTestId('cv-employer-remove_for_me')).toBeChecked();
    await expect(page.getByTestId('cv-anonymised-text')).toHaveCount(0);
    await page.getByTestId('cv-confirm').click();
    await expect(page.getByTestId('cv-anonymised-text')).toBeVisible();
    expect(confirms()).toBe(2);
  });

  test("Define Your Path puts the tapped job's routes beside the web", async ({ page }) => {
    await mockAll(page);
    await signInTo(page, '/account/paths');
    await expect(page.getByTestId('paths-explorer')).toBeVisible();
    const nodes = page.getByTestId('web-node');
    await expect(nodes.first()).toBeVisible();
    await nodes.last().click();
    const selected = page.getByTestId('paths-selected');
    await expect(selected).toBeVisible();
    const web = (await page.getByTestId('paths-free').boundingBox())!;
    const side = (await selected.boundingBox())!;
    expect(side.x).toBeGreaterThan(web.x + web.width - 1);
    expect(Math.abs(side.y - web.y)).toBeLessThan(web.height);
    await expectNoSideScroll(page);
  });
});

test.describe('on a phone', () => {
  test.use({ viewport: PHONE });

  test('the menu button opens a panel that keeps focus and closes every way', async ({ page }) => {
    await mockAll(page);
    await signInTo(page, '/account/living');
    const button = page.getByTestId('account-menu-button');
    await expect(menu(page)).toHaveCount(0);
    await expect(button).toHaveAttribute('aria-expanded', 'false');
    await expect(crumbs(page)).toContainText('Your money');

    await button.click();
    await expect(button).toHaveAttribute('aria-expanded', 'true');
    await expect(menu(page)).toHaveAttribute('role', 'dialog');
    await expect(page.getByTestId('account-menu-close')).toBeFocused();
    // Shift+Tab from the first item wraps to the last
    await page.keyboard.press('Shift+Tab');
    await expect(page.getByTestId('account-nav-sign-out')).toBeFocused();
    await page.keyboard.press('Tab');
    await expect(page.getByTestId('account-menu-close')).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(menu(page)).toHaveCount(0);
    await expect(button).toBeFocused();

    // a tap on plain text in the panel keeps focus in it: Tab and Escape still work
    await button.click();
    await page.getByTestId('account-nav-name').click();
    await page.keyboard.press('Tab');
    await expect(page.getByTestId('account-menu-close')).toBeFocused();
    await page.getByTestId('account-nav-name').click();
    await page.keyboard.press('Escape');
    await expect(menu(page)).toHaveCount(0);

    await button.click();
    await page.getByTestId('account-menu-close').click();
    await expect(menu(page)).toHaveCount(0);
    await expect(button).toBeFocused();

    // a tap beside the panel
    await button.click();
    await page.mouse.click(PHONE.width - 10, PHONE.height / 2);
    await expect(menu(page)).toHaveCount(0);

    // picking a page
    await button.click();
    await page.getByTestId('account-nav-credits').click();
    await expect(page).toHaveURL(/\/account\/credits$/);
    await expect(menu(page)).toHaveCount(0);
    await expectNoSideScroll(page);
  });

  test('the CV upload shows its progress as Step N of 4', async ({ page }) => {
    await mockAll(page);
    await signInTo(page, '/account/cv');
    await expect(page.getByTestId('cv-steps')).toBeHidden();
    const progress = page.getByTestId('cv-steps-mobile');
    await expect(progress).toContainText('Step 1 of 4');
    await expect(progress).toHaveAttribute('aria-valuenow', '1');
    await reachPreview(page);
    await expect(progress).toContainText('Step 3 of 4');
    await expect(progress).toContainText('Confirm and save');
    await expectNoSideScroll(page);
  });
});

test.describe('the US switch', () => {
  test.use({ viewport: DESKTOP });

  test('while it is off, a US profile sees no Define Your Path, Living costs or Regions', async ({
    page
  }) => {
    await switchUsAccountsOff(page);
    await mockAll(page, { profile: MAYA, usAccountsOff: true });
    await signInTo(page, '/account', US);
    await expect(menu(page).getByTestId('account-nav-name')).toHaveText('Maya');
    await expect(menu(page).getByTestId('account-nav-paths')).toHaveCount(0);
    await expect(menu(page).getByTestId('account-nav-living')).toHaveCount(0);
    await expect(menu(page).getByTestId('account-nav-regions')).toHaveCount(0);
    await expect(menu(page)).not.toContainText('Your money');
    await expect(menu(page).getByTestId('account-nav-progress')).toBeVisible();
  });

  test('while it is on, a US profile sees all five groups', async ({ page }) => {
    await mockAll(page, { profile: MAYA });
    await signInTo(page, '/account', US);
    await expect(menu(page).getByTestId('account-nav-name')).toHaveText('Maya');
    for (const id of ['profile', 'living', 'regions', 'paths', 'progress', 'reports']) {
      await expect(menu(page).getByTestId(`account-nav-${id}`)).toBeVisible();
    }
  });
});
