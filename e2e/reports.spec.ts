import { readFile } from 'node:fs/promises';
import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import { PDFDocument } from 'pdf-lib';
import { mockAll, savedVersion, signInTo } from './support/consumerCv';
import type { MockVersion } from './support/consumerCv';
import { scoredFields, summaryFields } from './support/cvScoreMock';
import { paidReport } from './support/reportsMock';
import { expectNoSideScroll } from './support/layout';

// Reports (openspec report-framework, task 6.2): the list, the CV score as a dashboard report in
// Bold and Light, the PDF panel and file, sharing and the public link, a paid report's versions,
// and deleting. Every Firebase, analytics and /api/** call is mocked (e2e/support/consumerCv.ts,
// e2e/support/reportsMock.ts); the CV score comes from the mocked score server's real rules.

const DESKTOP = { width: 1280, height: 900 };
const PHONE = { width: 390, height: 844 };

const role = (
  title: string,
  start: string,
  end: string,
  lines: string[],
  achievements: string[] = []
): MockVersion['profile']['roles'][number] => ({
  title,
  employer: null,
  start,
  end,
  partTime: false,
  responsibilities: lines,
  achievements,
  socCode: '1131',
  matchedRole: 'Financial managers and directors'
});

const PROFILE: MockVersion['profile'] = {
  summary: 'Finance leader.',
  roles: [
    role(
      'Financial Controller',
      '2019-01',
      '2021-06',
      ['Ran month-end close'],
      ['Cut close time by 40%']
    ),
    role('Finance Director', '2021-07', 'present', ['Led budgeting and refinancing'])
  ],
  careerBreaks: [],
  skills: ['Budgeting', 'Refinancing', 'Financial modelling', 'Excel'],
  education: [],
  certifications: [],
  projects: [],
  languages: []
};

/** Version 2 scored in full (its real score worked out on start), version 1 a past score of 52. */
const VERSIONS = (): MockVersion[] => [
  savedVersion(2, PROFILE, scoredFields()),
  savedVersion(1, PROFILE, summaryFields(52))
];

const PAID = paidReport(
  'paid-1',
  'Data analyst to product analyst',
  [
    { depth: 'deeper', total: 61, createdAt: '2026-12-01T10:00:00.000Z' },
    { depth: 'deeper', total: 66, createdAt: '2026-12-02T10:00:00.000Z' },
    { depth: 'deepest', total: 72, createdAt: '2026-12-03T10:00:00.000Z' }
  ],
  3
);

const total = async (page: Page): Promise<number> =>
  Number(await page.getByTestId('report-gauge-total').first().textContent());

const openReport = async (page: Page): Promise<void> => {
  await signInTo(page, '/account/reports/cv_score');
  await expect(page.getByTestId('report-areas')).toBeVisible();
};

/** The path of a link the share panel shows without its scheme, e.g. `localhost:3000/r/abc`. */
const linkPath = (shown: string): string => `/${shown.trim().split('/').slice(1).join('/')}`;

const turnLinkOn = async (page: Page): Promise<string> => {
  await page.getByTestId('report-share').click();
  await page.getByTestId('report-share-link-switch').check();
  const link = page.getByTestId('report-share-link');
  await expect(link).toBeVisible();
  return linkPath((await link.textContent())!);
};

test.use({ viewport: DESKTOP });

test.describe('your reports', () => {
  for (const viewport of [DESKTOP, PHONE]) {
    test(`lists every report newest first, with filters and tags, at ${viewport.width}px`, async ({
      page
    }) => {
      await page.setViewportSize(viewport);
      const mocks = await mockAll(page, { versions: VERSIONS(), reports: { paid: [PAID] } });
      await signInTo(page, '/account/reports');
      const rows = page.getByTestId('reports-row');
      await expect(rows).toHaveCount(2);
      // the CV score was scored just now, the paid report last changed on 3 Dec
      await expect(rows.nth(0)).toHaveAttribute('data-report', 'cv_score');
      await expect(rows.nth(1)).toHaveAttribute('data-report', 'paid-1');
      await expect(page.getByTestId('reports-filter-all')).toHaveAttribute('aria-pressed', 'true');
      // Define Your Path is live (openspec paths-gaps-and-report); the paid tools aren't yet
      await expect(page.getByTestId('reports-filter-define_your_path')).toBeEnabled();
      for (const id of ['climb_the_ladder', 'make_your_case']) {
        await expect(page.getByTestId(`reports-filter-${id}`)).toBeDisabled();
      }
      await page.getByTestId('reports-filter-cv_score').click();
      await expect(rows).toHaveCount(1);
      await expect(rows.first()).toContainText('CV score');
      {
        await expect(rows.first().getByTestId('reports-row-tag')).toHaveText('Private');
      }
      await expectNoSideScroll(page);
      expect(mocks.map(({ call }) => call)).toContain('GET /api/account/reports');
    });
  }

  test('says how to get a first report when there is none', async ({ page }) => {
    await mockAll(page);
    await signInTo(page, '/account/reports');
    await expect(page.getByTestId('reports-empty')).toBeVisible();
  });
});

test.describe('the CV score report', () => {
  for (const viewport of [DESKTOP, PHONE]) {
    test(`shows the dashboard in Bold, then Light, remembered on the account, at ${viewport.width}px`, async ({
      page
    }) => {
      await page.setViewportSize(viewport);
      const mocks = await mockAll(page, { versions: VERSIONS() });
      await openReport(page);
      const cards = page.getByTestId('report-area-card');
      await expect(cards).toHaveCount(5);
      await expect(cards.first()).toHaveAttribute('data-style', 'bold');
      await expect(page.getByTestId('report-legend')).toContainText('Solid: points earned');
      await expect(page.getByTestId('report-verdict')).toBeVisible();
      await expect(page.getByTestId('report-change')).toContainText(/from your last score \(52/);
      await expect(page.getByTestId('report-glance')).toBeVisible();
      await expect(page.getByTestId('report-split-bar')).toHaveCount(5);
      await expect(page.getByTestId('report-area-hit').first()).toBeVisible();
      await expect(page.getByTestId('report-area-miss').first()).toContainText('−');
      expect(await total(page)).toBe(mocks.versions[0]!.score!.total);

      await page.getByTestId('report-style-light').click();
      await expect(cards.first()).toHaveAttribute('data-style', 'light');
      await expect(page.getByTestId('report-legend')).toContainText('Points earned');
      await expect
        .poll(() => mocks.find(({ call }) => call === 'PATCH /api/account')?.body)
        .toEqual({ reportStyle: 'light' });
      await page.reload();
      await expect(page.getByTestId('report-area-card').first()).toHaveAttribute(
        'data-style',
        'light'
      );

      await page.getByTestId('report-include-past').check();
      await expect(page.getByTestId('report-past')).toContainText('52');
      await expectNoSideScroll(page);
    });
  }

  test('labels only some of many past scores, so the labels never overlap', async ({ page }) => {
    await page.setViewportSize(PHONE);
    const older = Array.from({ length: 9 }, (_, index) =>
      savedVersion(9 - index, PROFILE, summaryFields(40 + (9 - index)))
    );
    await mockAll(page, { versions: [savedVersion(10, PROFILE, scoredFields()), ...older] });
    await openReport(page);
    await page.getByTestId('report-include-past').check();
    const labels = page.getByTestId('report-past-label');
    // the 1st, 3rd, 5th, 7th and 10th (pastChartPoints keeps labels a label's width apart)
    await expect(labels).toHaveCount(5);
    const boxes = await labels.evaluateAll((nodes) =>
      nodes.map((node) => node.getBoundingClientRect()).map(({ left, right }) => ({ left, right }))
    );
    const frame = (await page.getByTestId('report-past').locator('svg').boundingBox())!;
    boxes.forEach((box, index) => {
      expect(box.left).toBeGreaterThanOrEqual(frame.x);
      expect(box.right).toBeLessThanOrEqual(frame.x + frame.width);
      if (index > 0) {
        expect(box.left).toBeGreaterThan(boxes[index - 1]!.right);
      }
    });
  });

  test('links from the score page, the dashboard and Your progress', async ({ page }) => {
    await mockAll(page, { versions: VERSIONS() });
    await signInTo(page, '/account/score');
    await page.getByTestId('cv-score-view-report').click();
    await expect(page).toHaveURL(/\/account\/reports\/cv_score$/);
    await page.goto('/account');
    await expect(page.getByTestId('reports-card-newest')).toContainText('CV score');
    await page.getByTestId('reports-card-newest').click();
    await expect(page).toHaveURL(/\/account\/reports\/cv_score$/);
    await page.goto('/account/progress');
    const item = page.locator('[data-testid="progress-history-item"][data-kind="report"]');
    await expect(item).toContainText('CV score report');
    await expect(item.locator('a')).toHaveAttribute('href', '/account/reports/cv_score');
  });
});

test.describe('the PDF', () => {
  test('previews both pages in the style being viewed and downloads a real file in each', async ({
    page
  }) => {
    const mocks = await mockAll(page, { versions: VERSIONS() });
    // the name on PDFs, set in settings
    await signInTo(page, '/account/settings');
    await page.getByTestId('settings-pdf-name').fill('Liz Ward');
    await page.getByTestId('settings-pdf-name-save').click();
    await expect.poll(() => mocks.account.pdfName).toBe('Liz Ward');

    await page.goto('/account/reports/cv_score');
    await page.getByTestId('report-style-light').click();
    await page.getByTestId('report-include-past').check();
    await page.getByTestId('report-download').click();
    const modal = page.getByTestId('report-pdf-modal');
    await expect(modal.getByTestId('report-pdf-preview')).toHaveAttribute('data-style', 'light');
    await expect(modal.getByTestId('report-pdf-style-light')).toBeChecked();
    await expect(modal.getByTestId('report-pdf-prepared')).toContainText('Prepared for Liz Ward');
    await expect(modal.getByTestId('report-pdf-past')).toBeVisible();
    await modal.getByTestId('report-pdf-tab-2').click();
    await expect(modal.getByTestId('report-pdf-card')).toHaveCount(5);
    await modal.getByTestId('report-pdf-style-bold').check();
    await expect(modal.getByTestId('report-pdf-preview')).toHaveAttribute('data-style', 'bold');

    for (const style of ['bold', 'light'] as const) {
      if (!(await modal.isVisible())) {
        await page.getByTestId('report-download').click();
      }
      await modal.getByTestId(`report-pdf-style-${style}`).check();
      const [download] = await Promise.all([
        page.waitForEvent('download'),
        modal.getByTestId('report-pdf-download').click()
      ]);
      expect(download.suggestedFilename()).toMatch(/^cv-score-report-\d{4}-\d{2}-\d{2}\.pdf$/);
      const bytes = await readFile((await download.path())!);
      expect(bytes.subarray(0, 5).toString('latin1')).toBe('%PDF-');
      const doc = await PDFDocument.load(bytes);
      expect(doc.getPageCount()).toBe(2);
      expect(JSON.parse(doc.getSubject()!)).toEqual({ style, name: 'Liz Ward', includePast: true });
    }
    await expect(modal).toBeHidden();
  });

  test('says so when too many PDFs were made, instead of a broken download', async ({ page }) => {
    await mockAll(page, { versions: VERSIONS(), reports: { pdfLimited: true } });
    await openReport(page);
    await page.getByTestId('report-download').click();
    await page.getByTestId('report-pdf-download').click();
    await expect(page.getByTestId('report-pdf-error')).toBeVisible();
    await expect(page.getByTestId('report-pdf-modal')).toBeVisible();
  });
});

test.describe('sharing', () => {
  test('shares anonymously by default, shows the display name only when asked, and the link turns off and on', async ({
    page,
    context
  }) => {
    await context.grantPermissions(['clipboard-read', 'clipboard-write']).catch(() => undefined);
    const mocks = await mockAll(page, { versions: VERSIONS(), profile: { pdfName: 'Liz Ward' } });
    await openReport(page);
    await page.getByTestId('report-share').click();
    const modal = page.getByTestId('report-share-modal');
    await expect(modal.getByTestId('report-share-who')).toHaveText('A CV scored');
    await expect(modal.getByTestId('report-share-show-name')).not.toBeChecked();
    await modal.getByTestId('report-share-show-name').check();
    await expect(modal.getByTestId('report-share-who')).toHaveText("Liz's CV scored");
    await expect(modal).not.toContainText('Liz Ward');

    const [image] = await Promise.all([
      page.waitForEvent('download'),
      modal.getByTestId('report-share-image-download').click()
    ]);
    expect(image.suggestedFilename()).toBe('cv-score.png');

    await modal.getByTestId('report-share-link-switch').check();
    await expect(modal.getByTestId('report-share-link')).toBeVisible();
    const first = linkPath((await modal.getByTestId('report-share-link').textContent())!);
    expect(first).toMatch(/^\/r\/[A-Za-z0-9_-]{16,}$/);
    await modal.getByTestId('report-share-link-switch').uncheck();
    await expect(modal.getByTestId('report-share-link-off')).toContainText("isn't shared");
    await modal.getByTestId('report-share-link-switch').check();
    const second = linkPath((await modal.getByTestId('report-share-link').textContent())!);
    expect(second).not.toBe(first);
    expect([...mocks.reports.links.keys()]).toEqual([second.slice(3)]);
  });

  test('the public page shows the score and bars only, and the latest score, until the link is off', async ({
    page
  }) => {
    const mocks = await mockAll(page, { versions: VERSIONS(), profile: { pdfName: 'Liz Ward' } });
    await openReport(page);
    const path = await turnLinkOn(page);
    await page.getByTestId('report-share-close').click();
    const firstTotal = mocks.versions[0]!.score!.total;

    // the public page needs no sign-in: it reads only the public endpoint
    await page.goto(path);
    const report = page.getByTestId('public-report');
    await expect(report).toBeVisible();
    await expect(page.getByTestId('public-report-title')).toContainText(
      `A CV scored ${firstTotal} out of 100`
    );
    await expect(page.getByTestId('report-public-areas').locator('li')).toHaveCount(5);
    await expect(page.getByTestId('public-report-cta')).toBeVisible();
    const text = await page.locator('main, body').first().innerText();
    for (const secret of [
      'Liz Ward',
      'Finance leader',
      'Senior Finance Analyst',
      '95,000',
      'Ran month-end close'
    ]) {
      expect(text).not.toContain(secret);
    }
    await expectNoSideScroll(page);

    // scored again: the link shows the new score
    const latest = structuredClone(mocks.versions[0]!);
    latest.version = 3;
    (latest.score as { total: number }).total = firstTotal + 5;
    (latest.score as { scoredAt: string }).scoredAt = new Date().toISOString();
    mocks.versions.unshift(latest);
    await page.reload();
    await expect(page.getByTestId('public-report-title')).toContainText(
      `scored ${firstTotal + 5} out of 100`
    );

    // turned off: one opaque answer
    await page.goto('/account/reports/cv_score');
    await page.getByTestId('report-share').click();
    await page.getByTestId('report-share-link-switch').uncheck();
    await expect(page.getByTestId('report-share-link-off')).toBeVisible();
    await page.goto(path);
    await expect(page.getByTestId('public-report-gone')).toBeVisible();
    await expect(page.getByTestId('public-report-cta')).toBeVisible();
    await page.goto('/r/nothingHereAtAll0000');
    await expect(page.getByTestId('public-report-gone')).toBeVisible();
  });
});

test.describe('a paid report', () => {
  test('compares versions, changes the favourite and shares another version', async ({ page }) => {
    const mocks = await mockAll(page, { versions: VERSIONS(), reports: { paid: [PAID] } });
    await signInTo(page, '/account/reports/paid-1');
    const cards = page.getByTestId('report-version-card');
    await expect(cards).toHaveCount(2);
    await expect(cards.nth(1)).toHaveAttribute('data-version', '3');
    await expect(cards.nth(1).getByTestId('report-version-favourite')).toBeVisible();
    await expect(page.getByTestId('report-versions-regenerate')).toBeDisabled();
    await expect(page.getByTestId('report-versions-regenerate')).toHaveText(
      'Regenerate (none left)'
    );

    await cards.nth(0).getByTestId('report-version-make-favourite').click();
    await expect(
      page.getByTestId('report-version-card').locator('[data-testid="report-version-favourite"]')
    ).toHaveCount(1);
    await expect.poll(() => mocks.reports.paid[0]!.item.favouriteVersion).toBe(1);

    await page.getByTestId('report-versions-share').click();
    const modal = page.getByTestId('report-share-modal');
    await modal.getByTestId('report-share-version').selectOption('2');
    await modal.getByTestId('report-share-link-switch').check();
    await page.goto(linkPath((await modal.getByTestId('report-share-link').textContent())!));
    await expect(page.getByTestId('public-report-title')).toContainText('scored 66 out of 100');
  });
});

test.describe('deleting a report', () => {
  test('warns, deletes the report and kills its link', async ({ page }) => {
    const mocks = await mockAll(page, { versions: VERSIONS(), reports: { paid: [PAID] } });
    await openReport(page);
    const path = await turnLinkOn(page);
    await page.getByTestId('report-share-close').click();
    await page.getByTestId('report-delete').click();
    const modal = page.getByTestId('report-delete-modal');
    await expect(modal).toContainText("You can't undo this.");
    await modal.getByTestId('report-delete-keep').click();
    await expect(modal).toBeHidden();
    await page.getByTestId('report-delete').click();
    await page.getByTestId('report-delete-confirm').click();
    await expect(page).toHaveURL(/\/account\/reports$/);
    await expect(page.getByTestId('reports-row')).toHaveCount(1);
    await expect(page.getByTestId('reports-row').first()).toHaveAttribute('data-report', 'paid-1');
    expect(mocks.reports.links.size).toBe(0);
    await page.goto(path);
    await expect(page.getByTestId('public-report-gone')).toBeVisible();

    // a paid report warns that its credits don't come back
    await page.goto('/account/reports/paid-1');
    await page.getByTestId('report-delete').click();
    await expect(page.getByTestId('report-delete-credits')).toBeVisible();
  });
});
