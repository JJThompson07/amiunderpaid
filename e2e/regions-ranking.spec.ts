import { expect, test } from '@playwright/test';
import type { Locator, Page, Request } from '@playwright/test';
import { mockAll, REGION_FIGURES, signInTo } from './support/consumerCv';

// "Where your job goes furthest" (openspec regions-ranking, task 6.2): the ranked GB regions for
// the saved job, reached from /account/living. Every /api/account/** call, Firebase Auth,
// Firestore and Algolia are mocked (e2e/support/consumerCv.ts); the ranking mock runs the real
// shared calculation over fixed official figures (REGION_FIGURES), so the figures below are worked
// out from those. The banner is Declined and Google Analytics is never reached (CODE_STANDARDS §10).
//
// PROFILE: £95,000, works in the South East, no home region (living costs use the South East),
// no loan or pension: £5,471 a month, £3,991 after the South East's £1,480 rent.

const ORDER = [
  'North East',
  'North West',
  'West Midlands',
  'Yorkshire and The Humber',
  'East of England',
  'East Midlands',
  'South East',
  'South West',
  'Scotland',
  'London',
  'Wales'
];

const row = (page: Page, gss: string): Locator => page.getByTestId(`regions-row-${gss}`);

const noSideScroll = async (page: Page): Promise<void> => {
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth
  );
  expect(overflow).toBeLessThanOrEqual(0);
};

for (const viewport of [
  { width: 1280, height: 900 },
  { width: 390, height: 844 }
]) {
  test.describe(`at ${viewport.width}px`, () => {
    test.use({ viewport });

    test('How far your pay goes links to the regions, ranked by what typical pay leaves', async ({
      page
    }) => {
      const analytics: Request[] = [];
      page.on('request', (request) => {
        if (/google-analytics\.com|googletagmanager\.com/.test(request.url())) {
          analytics.push(request);
        }
      });
      await mockAll(page);
      await signInTo(page, '/account/living');
      await page.getByTestId('living-regions-link').click();
      await expect(page).toHaveURL(/\/account\/regions$/);

      const table = page.getByTestId('regions-table');
      await expect(table).toBeVisible();
      await expect(table.locator('thead th')).toHaveText([
        '#',
        'Region',
        'Typical pay',
        'Take-home',
        'Avg rent',
        'Left after rent',
        /You'd have left/,
        /Job search/
      ]);
      // the 11 GB regions, best first; Northern Ireland isn't listed
      await expect(page.getByTestId('regions-region')).toHaveCount(11);
      const names = await page
        .getByTestId('regions-region')
        .evaluateAll((cells) => cells.map((cell) => cell.firstChild?.textContent?.trim()));
      expect(names).toEqual(ORDER);
      await expect(table).not.toContainText('Northern Ireland');

      // the North East: estimated, ranked first, £47,000 → £3,113 take-home, £2,383 after £730
      const northEast = row(page, 'E12000001');
      await expect(northEast.getByTestId('regions-rank')).toHaveText('1');
      await expect(northEast.getByTestId('regions-pay')).toContainText('£47,000');
      await expect(northEast.getByTestId('regions-estimated')).toHaveAttribute(
        'title',
        "Estimated from this region's average pay"
      );
      await expect(northEast.getByTestId('regions-take-home')).toHaveText('£3,113');
      await expect(northEast.getByTestId('regions-rent')).toHaveText('£730');
      await expect(northEast.getByTestId('regions-left')).toHaveText('£2,383');
      // their own £5,471 after £730
      await expect(northEast.getByTestId('regions-yours')).toHaveText('£4,741');

      // Wales: no figure at all, unranked at the bottom, never the UK-wide figure
      const wales = row(page, 'W92000004');
      await expect(wales.getByTestId('regions-rank')).toHaveText('–');
      await expect(wales.getByTestId('regions-pay')).toHaveText('No figure');
      await expect(wales.getByTestId('regions-take-home')).toHaveText('–');
      await expect(wales.getByTestId('regions-left')).toHaveText('–');
      await expect(wales.getByTestId('regions-rent')).toHaveText('£860');
      await expect(wales.getByTestId('regions-yours')).toHaveText('£4,611');
      await expect(wales.getByTestId('regions-jobs')).toHaveAttribute(
        'href',
        '/jobs/senior-finance-analyst/uk/wales'
      );

      // Scotland: Scottish bands for both take-home columns (£3,044, and £4,217 not £4,471)
      const scotland = row(page, 'S92000003');
      await expect(scotland.getByTestId('regions-take-home')).toHaveText('£3,044');
      await expect(scotland.getByTestId('regions-yours')).toHaveText('£4,217');

      // where they work: tagged; no home region saved, so no "You live here" claim
      const southEast = row(page, 'E12000008');
      await expect(southEast.getByTestId('regions-tag-work')).toHaveText('You work here');
      await expect(page.getByTestId('regions-tag-live')).toHaveCount(0);
      await expect(southEast).toHaveClass(/bg-secondary-50/);

      // a job search in every region, for the typed title
      await expect(row(page, 'E12000003').getByTestId('regions-jobs')).toHaveAttribute(
        'href',
        '/jobs/senior-finance-analyst/uk/yorkshire-and-the-humber'
      );
      await expect(row(page, 'E12000006').getByTestId('regions-jobs')).toHaveAttribute(
        'href',
        '/jobs/senior-finance-analyst/uk/east-of-england'
      );

      // £3,991 now, more than any region's typical pay leaves
      await expect(page.getByTestId('regions-summary')).toContainText('£3,991');
      await expect(page.getByTestId('regions-summary')).toContainText('North East (£2,383)');
      await expect(page.getByTestId('regions-summary')).toHaveClass(/bg-slate-50/);
      await expect(page.getByTestId('regions-back')).toHaveAttribute('href', '/account/living');
      await expect(page.getByRole('button', { name: /^(Bold|Light)$/ })).toHaveCount(0);
      await expect(table).not.toContainText(/house price/i);

      await noSideScroll(page);
      expect(analytics).toHaveLength(0);
    });

    test('the header stays in view, and on a phone so does the Region column', async ({ page }) => {
      await mockAll(page);
      await signInTo(page, '/account/regions');
      const scroll = page.getByTestId('regions-table-scroll');
      await expect(page.getByTestId('regions-table')).toBeVisible();
      const head = page.getByTestId('regions-head-region');
      await expect(head).toHaveCSS('background-color', /rgb/);

      const before = await head.boundingBox();
      await scroll.evaluate((element) => {
        element.style.maxHeight = '200px';
        element.scrollTop = 200;
      });
      const afterDown = await head.boundingBox();
      const scrollBox = await scroll.boundingBox();
      // the header row sits at the top of the scrolled table
      expect(afterDown!.y).toBeCloseTo(scrollBox!.y, 0);
      expect(before).not.toBeNull();

      if (viewport.width < 600) {
        const cell = row(page, 'E12000001').getByTestId('regions-region');
        await scroll.evaluate((element) => {
          element.scrollTop = 0;
        });
        const left = (await scroll.boundingBox())!.x;
        const scrolled = await scroll.evaluate((element) => {
          element.scrollLeft = 300;
          return element.scrollLeft;
        });
        // the table is wider than a phone, so it does scroll sideways
        expect(scrolled).toBeGreaterThan(0);
        // the Region cell pins to the table's left edge instead of scrolling away with the rest
        expect((await cell.boundingBox())!.x).toBeCloseTo(left, 0);
        await expect(cell).toBeInViewport();
        await noSideScroll(page);
      }
    });
  });
}

test('typical pay leaves more in most regions on a lower salary', async ({ page }) => {
  await mockAll(page, { profile: { salary: 40000 } });
  await signInTo(page, '/account/regions');
  // £40,000: £1,213 a month after rent; every ranked region leaves more
  await expect(page.getByTestId('regions-summary')).toContainText(
    'You have £1,213 a month after rent now. Typical pay for your job leaves more in 10 regions, led by North East (£2,383).'
  );
  await expect(page.getByTestId('regions-summary')).toHaveClass(/bg-positive-50/);
  await expect(row(page, 'E12000001').getByTestId('regions-left')).toHaveClass(/text-positive-700/);
  // Wales has no figure, so nothing to colour
  await expect(row(page, 'W92000004').getByTestId('regions-left')).not.toHaveClass(
    /text-positive-700/
  );
});

test('someone living in Northern Ireland keeps their own figure, outside the table', async ({
  page
}) => {
  await mockAll(page, {
    profile: { location: 'Northern Ireland', locationGss: 'N92000002', liveWhereYouWork: true }
  });
  await signInTo(page, '/account/regions');
  // £5,471 after Northern Ireland's £874
  await expect(page.getByTestId('regions-summary')).toContainText('£4,597');
  await expect(page.getByTestId('regions-summary')).toContainText(
    "Northern Ireland isn't in the table"
  );
  await expect(page.getByTestId('regions-region')).toHaveCount(11);
  await expect(page.getByTestId('regions-tag-live')).toHaveCount(0);
  await expect(page.getByTestId('regions-tag-work')).toHaveCount(0);
});

test('where they live and work are both tagged', async ({ page }) => {
  await mockAll(page, {
    profile: {
      location: 'London',
      locationGss: 'E12000007',
      homeLocation: 'South East',
      homeLocationGss: 'E12000008'
    }
  });
  await signInTo(page, '/account/regions');
  await expect(row(page, 'E12000008').getByTestId('regions-tag-live')).toHaveText('You live here');
  await expect(row(page, 'E12000007').getByTestId('regions-tag-work')).toHaveText('You work here');
});

for (const [name, profile, status] of [
  ['a salary', { salary: null }, 'missing_salary'],
  ['a place', { location: null, locationGss: null }, 'missing_place'],
  ['a job group', { socCode: null }, 'missing_job_group']
] as const) {
  test(`asks for ${name} before showing the regions`, async ({ page }) => {
    await mockAll(page, { profile });
    await signInTo(page, '/account/regions');
    await expect(page.getByTestId(`regions-missing-${status}`)).toBeVisible();
    await expect(page.getByTestId('regions-missing-link')).toHaveAttribute(
      'href',
      '/account/settings#profile'
    );
    await expect(page.getByTestId('regions-table')).toHaveCount(0);
  });
}

test('a failed load offers Try again', async ({ page }) => {
  // fails until the test says otherwise: $fetch retries a 503 GET once by itself
  let down = true;
  await mockAll(page, {
    regionsRanking: (route) =>
      down
        ? route.fulfill({ status: 503, json: { statusMessage: 'Service unavailable.' } })
        : route.fulfill({ json: { status: 'missing_job_group', country: 'uk' } })
  });
  await signInTo(page, '/account/regions');
  await expect(page.getByTestId('regions-error')).toBeVisible();
  down = false;
  await page.getByTestId('regions-retry').click();
  await expect(page.getByTestId('regions-error')).toHaveCount(0);
  await expect(page.getByTestId('regions-missing-missing_job_group')).toBeVisible();
});

test('REGION_FIGURES covers the 11 GB regions', () => {
  expect(REGION_FIGURES).toHaveLength(11);
});
