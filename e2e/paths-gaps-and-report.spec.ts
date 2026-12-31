import { readFile } from 'node:fs/promises';
import { expect, type Page, test } from '@playwright/test';
import { PDFDocument } from 'pdf-lib';
import { blockAnalytics } from './support/analytics';
import { mockAll, PATHS_CV_SKILLS, savedVersion, signInTo } from './support/consumerCv';
import type { MockVersion, PROFILE } from './support/consumerCv';
import { scoredFields } from './support/cvScoreMock';
import { expectNoSideScroll } from './support/layout';
import { navigateClientSide } from './support/navigate';

// Define Your Path's skill gaps, Keep going, kept paths and its report (openspec
// paths-gaps-and-report, task 5.1). A new file beside paths-unlock.spec.ts and reports.spec.ts so
// each stays about one change, on the same mocks: every /api/account/** call, Firebase Auth and
// Firestore are mocked (e2e/support/consumerCv.ts, whose PATHS_TREE_* is a UK tree with
// PATHS_TREE_SKILLS, and e2e/support/reportsMock.ts). Signing in sets analytics_consent=denied,
// the banner is Declined where it shows, and Google Analytics is blocked (CODE_STANDARDS §10).

const DESKTOP = { width: 1280, height: 900 };
const PHONE = { width: 390, height: 844 };
const US = 'http://ami-us.localhost:3000';
const TREE_REPORT = '/account/reports/path_2422';

/** The banner slides in 500 ms after the page mounts: answer it before clicking near the bottom. */
const declineBanner = async (page: Page): Promise<void> => {
  const decline = page.getByRole('button', { name: 'Decline' });
  if (
    await decline.waitFor({ timeout: 2000 }).then(
      () => true,
      () => false
    )
  ) {
    await decline.click();
  }
};

/** The list's own rows (the chosen path panel and Keep going draw rows of their own). */
const listRows = (page: Page): ReturnType<Page['getByTestId']> =>
  page.getByTestId('paths-free').getByTestId('path-row');

/** Opens a row unless it's open already (the first starts open). */
const openRow = async (row: ReturnType<Page['getByTestId']>): Promise<void> => {
  const toggle = row.getByTestId('path-toggle').first();
  if ((await toggle.getAttribute('aria-expanded')) !== 'true') {
    await toggle.click();
  }
  await expect(toggle).toHaveAttribute('aria-expanded', 'true');
};

const openList = async (page: Page): Promise<void> => {
  await signInTo(page, '/account/paths');
  await declineBanner(page);
  await page.getByTestId('paths-view-list').click();
};

for (const viewport of [DESKTOP, PHONE]) {
  test(`each move lists the skills to build, against the CV or the job before, at ${viewport.width}px`, async ({
    page
  }) => {
    await page.setViewportSize(viewport);
    await blockAnalytics(page);
    await mockAll(page, { pathsState: { unlocked: true, cvSkills: PATHS_CV_SKILLS } });
    await openList(page);

    // Financial manager lists seven skills; the CV showed two of them
    const first = listRows(page).first();
    await openRow(first);
    const gaps = first.getByTestId('path-step-gaps').first();
    await expect(gaps.getByTestId('path-step-gap')).toHaveText([
      'develop company strategies',
      'manage staff',
      'audit accounts',
      'assess financial risk',
      'report to the board'
    ]);
    await expect(gaps.getByTestId('path-step-gaps-more')).toHaveCount(0);
    await expect(first.getByTestId('path-gaps-note')).toContainText(
      'You may already have some of these'
    );
    await expect(first.getByTestId('path-gaps-add-cv')).toHaveCount(0);
    await expectNoSideScroll(page);
  });
}

test('without a scored CV, each move is measured against the job before, with Add your CV', async ({
  page
}) => {
  await blockAnalytics(page);
  await mockAll(page, { pathsState: { unlocked: true } });
  await openList(page);
  // reloaded, nothing has loaded the profile: the first move still starts from their own job
  await expect(listRows(page).first()).toBeVisible();
  await page.reload();
  await page.getByTestId('paths-view-list').click();

  // Financial manager against Treasury analyst's budgets, spreadsheets and models: six, five shown
  const first = listRows(page).first();
  await openRow(first);
  const gaps = first.getByTestId('path-step-gaps').first();
  await expect(gaps.getByTestId('path-step-gap')).toHaveCount(5);
  await gaps.getByTestId('path-step-gaps-more').click();
  await expect(gaps.getByTestId('path-step-gap')).toHaveCount(6);
  await expect(gaps.getByTestId('path-step-gap').first()).toHaveText('lead a team');
  await expect(first.getByTestId('path-gaps-add-cv')).toHaveAttribute('href', '/account/cv');

  // a two-move path measures its second move from the first: Management accountant, then
  // Financial manager against it
  const second = listRows(page).nth(1);
  await openRow(second);
  const steps = second.getByTestId('path-step-gaps');
  await expect(steps.nth(0).getByTestId('path-step-gap')).toHaveText(['audit accounts']);
  await expect(steps.nth(1)).toContainText('Management accountant');
});

test('Keep going carries a path on from its end job, and says when that is the top', async ({
  page
}) => {
  await blockAnalytics(page);
  const mocked = await mockAll(page, { pathsState: { unlocked: true } });
  await openList(page);

  const first = listRows(page).first();
  await openRow(first);
  await first.getByTestId('paths-keep-going-button').click();
  const onward = first.getByTestId('paths-keep-going').first();
  await expect(onward).toContainText('Where you could go from Financial manager');
  await expect(onward.getByTestId('paths-keep-going-top')).toHaveCount(0);
  const onwardRows = onward.getByTestId('path-row');
  await expect(onwardRows).toHaveCount(2);
  await expect(onwardRows.first().getByTestId('path-step-title')).toHaveText(/Chief executive/);

  // on again from Chief executive: nothing there pays more
  await openRow(onwardRows.first());
  await onwardRows.first().getByTestId('paths-keep-going-button').click();
  await expect(onward.getByTestId('paths-keep-going-top')).toContainText(
    'may be the top of this path'
  );

  // Hide folds it away; opening it again asks the server no more
  await onward.getByTestId('paths-keep-going-hide').first().click();
  await expect(first.getByTestId('paths-keep-going-button')).toBeVisible();
  await first.getByTestId('paths-keep-going-button').click();
  await expect(onwardRows).not.toHaveCount(0);
  expect(mocked.paths.chosen).toBeNull();
});

test('replacing a chosen path offers Keep it, up to five, and the report lists and removes them', async ({
  page
}) => {
  await blockAnalytics(page);
  const mocked = await mockAll(page, { pathsState: { unlocked: true, chosen: ['1131'] } });
  await openList(page);

  // choose another: the old one can be kept
  await openRow(listRows(page).nth(1));
  await listRows(page).nth(1).getByTestId('path-choose').click();
  await expect.poll(() => mocked.paths.chosen).toEqual(['2421', '1131']);
  const keepIt = page.getByTestId('paths-keep-it');
  await expect(keepIt).toContainText('Financial manager');
  await keepIt.getByTestId('paths-keep-it-keep').click();
  await expect(keepIt).toHaveCount(0);
  await expect.poll(() => mocked.paths.kept).toEqual([['1131']]);
  await expect(page.getByTestId('paths-chosen-report')).toHaveAttribute('href', TREE_REPORT);
  // and after a reload, before anything has loaded the profile
  await page.reload();
  await expect(page.getByTestId('paths-chosen-report')).toHaveAttribute('href', TREE_REPORT);

  // the report: the chosen path, the kept one with Remove, the top five
  await page.getByTestId('paths-chosen-report').click();
  await expect(page).toHaveURL(new RegExp(`${TREE_REPORT}$`));
  await expect(page.getByTestId('report-path-chosen').getByTestId('path-row')).toHaveCount(1);
  const kept = page.getByTestId('report-path-kept-item');
  await expect(kept).toHaveCount(1);
  await expect(page.getByTestId('report-path-top').getByTestId('path-row')).toHaveCount(5);
  await kept.first().getByTestId('report-path-remove').click();
  await expect(kept).toHaveCount(0);
  await expect(page.getByTestId('report-path-kept-empty')).toBeVisible();
  expect(mocked.paths.kept).toEqual([]);

  // and it's on the list, as a free report with the kept count
  await navigateClientSide(page, '/account/reports');
  const row = page.locator('[data-testid="reports-row"][data-report="path_2422"]');
  await expect(row).toContainText('Define Your Path');
  await expect(row).toContainText('Free');
  await expect(row).not.toContainText('kept');
});

test('a sixth kept path is refused, and Keep it says why', async ({ page }) => {
  await blockAnalytics(page);
  const five = [['1131'], ['2421', '1131'], ['2422'], ['2423'], ['2425']];
  const mocked = await mockAll(page, {
    pathsState: { unlocked: true, chosen: ['2133', '1137', '1111'], kept: five }
  });
  await openList(page);
  await openRow(listRows(page).nth(1));
  await listRows(page).nth(1).getByTestId('path-choose').click();
  const keepIt = page.getByTestId('paths-keep-it');
  await expect(keepIt.getByTestId('paths-keep-it-full')).toContainText('5');
  await expect(keepIt.getByTestId('paths-keep-it-keep')).toHaveCount(0);
  await keepIt.getByTestId('paths-keep-it-dismiss').click();
  await expect(keepIt).toHaveCount(0);
  expect(mocked.paths.kept).toHaveLength(5);
});

test('an older tree’s report still removes its kept paths after a job group change', async ({
  page
}) => {
  await blockAnalytics(page);
  const mocked = await mockAll(page, {
    pathsState: { unlocked: true, treeSoc: '2421', kept: [['1131'], ['2421', '1131']] }
  });
  await signInTo(page, '/account/reports/path_2421');
  await expect(page.getByTestId('report-path-tree-note')).toContainText(
    'Chartered and certified accountants'
  );
  await expect(page.getByTestId('report-path-open')).toHaveCount(0);
  // its routes start from that job group, not the job they have now
  const start = page.getByTestId('report-path-kept-item').first().getByTestId('path-you-now');
  await expect(start).toContainText('Chartered and certified accountants');
  await expect(start).not.toContainText('Senior Finance Analyst');
  await expect(start).not.toContainText('You now');
  const kept = page.getByTestId('report-path-kept-item');
  await expect(kept).toHaveCount(2);
  await kept.first().getByTestId('report-path-remove').click();
  await expect(kept).toHaveCount(1);
  expect(mocked.paths.kept).toEqual([['2421', '1131']]);
});

test('a deleted report stays deleted when a path is kept, and comes back with a new chosen path', async ({
  page
}) => {
  await blockAnalytics(page);
  const mocked = await mockAll(page, { pathsState: { unlocked: true, chosen: ['1131'] } });
  await openList(page);
  // a new choice offers Keep it for the old one
  await openRow(listRows(page).nth(1));
  await listRows(page).nth(1).getByTestId('path-choose').click();
  await expect(page.getByTestId('paths-keep-it')).toBeVisible();

  // delete the report before answering: the tree stays unlocked
  await page.getByTestId('paths-chosen-report').click();
  await page.getByTestId('report-delete').click();
  await expect(page.getByTestId('report-delete-path-note')).toBeVisible();
  await page.getByTestId('report-delete-confirm').click();
  await expect(page).toHaveURL(/\/account\/reports$/);
  await expect(page.locator('[data-report="path_2422"]')).toHaveCount(0);
  expect(mocked.paths.unlocked).toBe(true);

  // keeping the old path doesn't make the report again
  await navigateClientSide(page, '/account/paths');
  await page.getByTestId('paths-keep-it-keep').click();
  await expect.poll(() => mocked.paths.kept).toEqual([['1131']]);
  expect(mocked.paths.reportDeleted).toBe(true);
  await navigateClientSide(page, '/account/reports');
  // no CV score here, so with the path report gone the list is empty
  await expect(page.getByTestId('reports-empty')).toBeVisible();

  // a new chosen path does
  await navigateClientSide(page, '/account/paths');
  await page.getByTestId('paths-view-list').click();
  await openRow(listRows(page).nth(2));
  await listRows(page).nth(2).getByTestId('path-choose').click();
  await expect.poll(() => mocked.paths.reportDeleted).toBe(false);
  await navigateClientSide(page, '/account/reports');
  await expect(page.locator('[data-report="path_2422"]')).toHaveCount(1);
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

const US_VERSIONS = (): MockVersion[] => [
  savedVersion(
    1,
    {
      summary: 'Developer.',
      roles: [
        {
          title: 'Software developer',
          employer: null,
          start: '2018-01',
          end: 'present',
          partTime: false,
          responsibilities: ['Built web apps'],
          achievements: [],
          socCode: '15-1252',
          matchedRole: 'Software Developers'
        }
      ],
      careerBreaks: [],
      skills: ['TypeScript'],
      education: [],
      certifications: [],
      projects: [],
      languages: []
    },
    scoredFields()
  )
];

test('a US account’s reports show US dates and dollars', async ({ page }) => {
  await blockAnalytics(page);
  await mockAll(page, {
    profile: MAYA,
    versions: US_VERSIONS(),
    pathsState: { unlocked: true }
  });
  await signInTo(page, '/account/reports', US);
  // reloaded straight onto the list, the dates still follow the account
  await expect(page.getByTestId('reports-list')).toBeVisible();
  await page.reload();
  const pathRow = page.locator('[data-testid="reports-row"][data-report="path_15-1252"]');
  await expect(pathRow).toContainText('Dec 30, 2026');
  const cvRow = page.locator('[data-testid="reports-row"][data-report="cv_score"]');
  await expect(cvRow).toContainText(/[A-Z][a-z]{2} \d{1,2}, \d{4}/);

  await pathRow.click();
  await expect(page.getByTestId('report-path')).toContainText('Dec 30, 2026');
  await expect(page.getByTestId('report-path-top').getByTestId('path-step-pay').first()).toHaveText(
    /\$170,200/
  );
});

test.describe('the report’s PDF and sharing', () => {
  test('previews and downloads the path PDF', async ({ page }) => {
    await blockAnalytics(page);
    const mocked = await mockAll(page, {
      pathsState: { unlocked: true, chosen: ['2421', '1131'], kept: [['1131']] },
      profile: { pdfName: 'Liz Ward' }
    });
    await signInTo(page, TREE_REPORT);
    await page.getByTestId('report-download').click();
    const modal = page.getByTestId('report-pdf-modal');
    await expect(modal.getByTestId('report-pdf-page-1')).toContainText('Liz Ward');
    await expect(modal.getByTestId('report-pdf-path-block')).toHaveCount(1);
    await modal.getByTestId('report-pdf-tab-2').click();
    await expect(modal.getByTestId('report-pdf-path-block')).toHaveCount(1);

    const [download] = await Promise.all([
      page.waitForEvent('download'),
      modal.getByTestId('report-pdf-download').click()
    ]);
    expect(download.suggestedFilename()).toMatch(
      /^define-your-path-report-\d{4}-\d{2}-\d{2}\.pdf$/
    );
    const doc = await PDFDocument.load(await readFile((await download.path())!));
    expect(doc.getPageCount()).toBe(2);
    expect(mocked.reports.pdfs.at(-1)).toMatchObject({
      tool: 'define_your_path',
      name: 'Liz Ward'
    });
  });

  test('shares the route anonymously with the typical end pay, and the public link follows both switches', async ({
    page
  }) => {
    await blockAnalytics(page);
    const mocked = await mockAll(page, {
      pathsState: { unlocked: true, chosen: ['2421', '1131'], kept: [['2423']] }
    });
    await signInTo(page, TREE_REPORT);
    await page.getByTestId('report-share').click();
    const modal = page.getByTestId('report-share-modal');
    await expect(modal.getByTestId('report-share-show-name')).not.toBeChecked();
    await expect(modal.getByTestId('report-share-show-pay')).toBeChecked();
    await expect(modal.getByTestId('report-share-route')).toHaveText(
      'Finance and investment analysts and advisers → Management accountant → Financial manager'
    );
    await expect(modal.getByTestId('report-share-path-extras')).toContainText('£112,000');
    await expect(modal).not.toContainText('Senior Finance Analyst');

    await modal.getByTestId('report-share-link-switch').check();
    const shown = (await modal.getByTestId('report-share-link').textContent())!;
    const link = `/${shown.trim().split('/').slice(1).join('/')}`;
    await page.getByTestId('report-share-close').click();

    // as anyone with the link (the page reads only the public endpoint): the route and the
    // national end pay, nothing else
    await page.goto(link);
    await expect(page.getByTestId('public-report-title')).toContainText('A career path');
    await expect(page.getByTestId('public-path-step')).toHaveText([
      /Management accountant/,
      /Financial manager/
    ]);
    await expect(page.getByTestId('public-path-pay')).toContainText('£112,000');
    const text = await page.locator('body').innerText();
    for (const secret of ['Senior Finance Analyst', '95,000', 'Tax adviser', 'audit accounts']) {
      expect(text).not.toContain(secret);
    }
    await expectNoSideScroll(page);

    // pay off: the link drops it
    await page.goto(TREE_REPORT);
    await page.getByTestId('report-share').click();
    await page.getByTestId('report-share-show-pay').uncheck();
    await expect.poll(() => mocked.reports.pathSharing.showPay).toBe(false);
    await page.goto(link);
    await expect(page.getByTestId('public-path-step')).toHaveCount(2);
    await expect(page.getByTestId('public-path-pay')).toHaveCount(0);
  });
});
