import { expect, type Locator, type Page, test } from '@playwright/test';
import { blockAnalytics } from './support/analytics';
import type { PROFILE } from './support/consumerCv';
import { mockAll, signInTo } from './support/consumerCv';
import { expectNoSideScroll } from './support/layout';
import { navigateClientSide } from './support/navigate';
import { compareResultFor } from './support/pathDiveMock';
import { pathCompareId } from '../shared/utils/pathCompare';
import { routeKey } from '../shared/utils/skills';

// Compare two paths (openspec paths-compare, task 4.1): the free comparison panel from a list
// row, the web's selection, Keep going and the chosen path; swapping either side; the sticky
// column heads on phones; and the paid detailed summary (1 credit) with its rewrites, favourite,
// reopening in either order, and the report. Every /api/account/** call, Firebase Auth and
// Firestore are mocked (e2e/support/consumerCv.ts, the job in e2e/support/pathDiveMock.ts): nothing
// calls an AI. Signing in sets analytics_consent=denied, the banner is Declined where it shows,
// and Google Analytics is blocked (CODE_STANDARDS §10).

const DESKTOP = { width: 1280, height: 900 };
const PHONE = { width: 390, height: 844 };
const TREE = '2422';
/** Two polls of 2.5 s and a margin: a job the mock isn't holding is ready by then. */
const WRITTEN = { timeout: 15_000 };
/** Their chosen path: Management accountant → Financial manager. */
const CHOSEN = ['2421', '1131'];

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

const listRows = (page: Page): Locator => page.getByTestId('paths-free').getByTestId('path-row');

const rowFor = (page: Page, route: RegExp): Locator =>
  listRows(page).filter({ has: page.getByTestId('path-route').filter({ hasText: route }) });

const openRow = async (row: Locator): Promise<void> => {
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

/** Opens the comparison from a list row (its own button, not a Keep going row's). */
const compareFromRow = async (page: Page, route: RegExp): Promise<Locator> => {
  const row = rowFor(page, route);
  await openRow(row);
  await row.getByTestId('path-compare').first().click();
  const panel = page.getByTestId('path-compare-panel');
  await expect(panel).toBeVisible();
  return panel;
};

/** Picks a side's path by searching the tree for a job on it. */
const swapTo = async (
  panel: Locator,
  side: 'a' | 'b',
  search: string,
  route: RegExp
): Promise<void> => {
  await panel.getByTestId(`path-compare-swap-${side}`).click();
  await pickBySearch(panel, search, route);
};

const pickBySearch = async (panel: Locator, search: string, route: RegExp): Promise<void> => {
  await panel.getByTestId('path-compare-picker-search').fill(search);
  await panel.getByTestId('path-compare-picker-result').filter({ hasText: route }).first().click();
  await expect(panel.getByTestId('path-compare-picker')).toHaveCount(0);
};

for (const viewport of [DESKTOP, PHONE]) {
  test(`compares a path with their chosen one, free, and closes back to the page as it was, at ${viewport.width}px`, async ({
    page
  }) => {
    await page.setViewportSize(viewport);
    await blockAnalytics(page);
    const mocked = await mockAll(page, { pathsState: { unlocked: true, chosen: CHOSEN } });
    await openList(page);
    const panel = await compareFromRow(page, /Business analyst.*Chief executive/);

    // A is their chosen path (teal), B the one they asked about (blue)
    await expect(panel.getByTestId('path-compare-head-a')).toContainText('Financial manager');
    await expect(panel.getByTestId('path-compare-head-a')).toHaveClass(/bg-primary-50/);
    await expect(panel.getByTestId('path-compare-head-b')).toContainText('Chief executive');
    await expect(panel.getByTestId('path-compare-head-b')).toHaveClass(/bg-secondary-50/);
    await expect(panel.getByTestId('path-compare-short')).toContainText('In short');
    await expect(panel.getByTestId('path-compare-short')).toContainText(/pays £[\d,]+ more/);
    await expect(panel.getByTestId('path-compare-end-pay-a')).toContainText('£112,000');
    await expect(panel.getByTestId('path-compare-step-pay-b')).toContainText('Business analyst');
    await expect(panel.getByTestId('path-compare-rating-b')).toContainText('3 moves');
    await expect(panel.getByTestId('path-compare-skills-shared')).toContainText('Needed on both');
    await expect(panel.getByTestId('path-compare-skills-only-a')).toContainText(
      'Only Financial manager'
    );
    await expect(panel.getByTestId('path-compare-offer')).toContainText(
      'Want a detailed comparison summary?'
    );
    await expect(panel.getByTestId('path-compare-buy')).toContainText(
      'Compare in detail · 1 credit'
    );

    // on a phone the two heads stay on screen while the comparison scrolls
    await panel.getByTestId('path-compare-row-time').scrollIntoViewIfNeeded();
    for (const side of ['a', 'b']) {
      const box = (await panel.getByTestId(`path-compare-head-${side}`).boundingBox())!;
      expect(box.y).toBeGreaterThanOrEqual(0);
      expect(box.x + box.width).toBeLessThanOrEqual(viewport.width);
    }
    await expectNoSideScroll(page);

    // nothing is sent or stored for the free comparison, and closing leaves the page as it was
    await page.keyboard.press('Escape');
    await expect(panel).toHaveCount(0);
    await expect(
      rowFor(page, /Business analyst.*Chief executive/)
        .getByTestId('path-toggle')
        .first()
    ).toHaveAttribute('aria-expanded', 'true');
    await expect(page.getByTestId('paths-view-list')).toHaveAttribute('aria-pressed', 'true');
    expect(mocked.dive.compareStarts).toHaveLength(0);
  });
}

test('swaps either side, from their kept paths or any path found by a job on it', async ({
  page
}) => {
  await page.setViewportSize(DESKTOP);
  await blockAnalytics(page);
  await mockAll(page, {
    pathsState: { unlocked: true, chosen: CHOSEN, kept: [['2423']] }
  });
  await openList(page);
  const panel = await compareFromRow(page, /Business analyst.*Chief executive/);

  // B from the search: a route through Actuary, which needs a licence
  await swapTo(panel, 'b', 'actuary', /Treasury analyst.*Actuary/);
  await expect(panel.getByTestId('path-compare-head-b')).toContainText('Actuary');
  await expect(panel.getByTestId('path-compare-licences-b')).toContainText('Actuary');
  await expect(panel.getByTestId('path-compare-licences-a')).toContainText(
    'None needed on the way'
  );

  // A from their kept paths; the path on B can't be picked for A too
  await panel.getByTestId('path-compare-swap-a').click();
  const kept = panel.getByTestId('path-compare-picker-kept');
  await expect(kept.filter({ hasText: 'Tax adviser' })).toBeEnabled();
  await kept.filter({ hasText: 'Tax adviser' }).click();
  await expect(panel.getByTestId('path-compare-head-a')).toContainText('Tax adviser');
  await panel.getByTestId('path-compare-swap-a').click();
  await panel.getByTestId('path-compare-picker-search').fill('actuary');
  await expect(
    panel.getByTestId('path-compare-picker-result').filter({ hasText: /Treasury analyst.*Actuary/ })
  ).toHaveCount(0);
  await panel.getByTestId('path-compare-picker-cancel').click();
  await expect(panel.getByTestId('path-compare-head-a')).toContainText('Tax adviser');

  // focus goes into the picker and back to that side's Swap, so Escape still closes the dialog
  await panel.getByTestId('path-compare-swap-b').click();
  await expect(panel.getByTestId('path-compare-picker-search')).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(panel).toHaveCount(0);
});

test('after a swap, focus is back on Swap and Escape closes the comparison', async ({ page }) => {
  await page.setViewportSize(DESKTOP);
  await blockAnalytics(page);
  await mockAll(page, { pathsState: { unlocked: true, chosen: CHOSEN } });
  await openList(page);
  const panel = await compareFromRow(page, /Business analyst.*Chief executive/);
  await swapTo(panel, 'b', 'tax', /Tax adviser/);
  await expect(panel.getByTestId('path-compare-swap-b')).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(panel).toHaveCount(0);
});

test('with no chosen path, the path asked about is A and they pick B', async ({ page }) => {
  await page.setViewportSize(DESKTOP);
  await blockAnalytics(page);
  await mockAll(page, { pathsState: { unlocked: true } });
  await openList(page);
  const row = rowFor(page, /Business analyst.*Chief executive/);
  await openRow(row);
  await row.getByTestId('path-compare').first().click();
  const panel = page.getByTestId('path-compare-panel');
  await expect(panel.getByTestId('path-compare-picker')).toContainText('Choose path B');
  await expect(panel.getByTestId('path-compare-picker-search')).toBeFocused();
  await pickBySearch(panel, 'tax', /Tax adviser/);
  await expect(panel.getByTestId('path-compare-head-a')).toContainText('Chief executive');
  await expect(panel.getByTestId('path-compare-head-b')).toContainText('Tax adviser');
  await panel.getByTestId('path-compare-close').click();
  await expect(panel).toHaveCount(0);
});

test('compares a Keep going route whole, from their job', async ({ page }) => {
  await page.setViewportSize(DESKTOP);
  await blockAnalytics(page);
  await mockAll(page, { pathsState: { unlocked: true, chosen: CHOSEN } });
  await openList(page);
  const row = rowFor(page, /Business analyst.*Chief executive/);
  await openRow(row);
  await row.getByTestId('paths-keep-going-button').click();
  const onward = row.getByTestId('paths-keep-going').getByTestId('path-row').nth(1);
  await openRow(onward);
  await onward.getByTestId('path-compare').first().click();
  const panel = page.getByTestId('path-compare-panel');
  // both end at Financial manager, so each is named with its letter too
  await expect(panel.getByTestId('path-compare-head-b')).toContainText('Financial manager');
  await expect(panel.getByTestId('path-compare-step-pay-b')).toContainText('Business analyst');
  await expect(panel.getByTestId('path-compare-step-pay-b')).toContainText('Chief executive');
  await expect(panel.getByTestId('path-compare-rating-b')).toContainText('4 moves');
  await expect(panel.getByTestId('path-compare-skills-only-b')).toContainText(
    /Only .*B: Financial manager/
  );
});

test('from the chosen path panel, with B to pick', async ({ page }) => {
  await page.setViewportSize(DESKTOP);
  await blockAnalytics(page);
  await mockAll(page, { pathsState: { unlocked: true, chosen: CHOSEN } });
  await signInTo(page, '/account/paths');
  await declineBanner(page);
  // the chosen path panel: compares it, with B to pick
  const chosenPanel = page.getByTestId('paths-chosen');
  await openRow(chosenPanel.getByTestId('path-row').first());
  await chosenPanel.getByTestId('path-compare').first().click();
  const panel = page.getByTestId('path-compare-panel');
  await expect(panel.getByTestId('path-compare-picker')).toContainText('Choose path B');
  await page.keyboard.press('Escape');
  await expect(panel).toHaveCount(0);
});

test('buys a detailed comparison, keeps both paths, rewrites it, and reopens it free the other way round', async ({
  page
}) => {
  // a comparison and its rewrite, each waiting out the 2.5 s poll: about 17 s alone, and it timed
  // out at 30 s on a loaded Firefox run (BACKLOG, 1 Jan 2027)
  test.slow();
  await page.setViewportSize(DESKTOP);
  await blockAnalytics(page);
  const mocked = await mockAll(page, {
    pathsState: { unlocked: true, chosen: CHOSEN },
    pathsDive: { hold: true }
  });
  await openList(page);
  const panel = await compareFromRow(page, /Business analyst.*Chief executive/);
  await panel.getByTestId('path-compare-buy').click();
  await expect
    .poll(() => mocked.dive.compareStarts[0])
    .toMatchObject({
      a: { socs: CHOSEN, segmentLengths: [2] },
      b: { socs: ['2133', '1137', '1111'], segmentLengths: [3] },
      rewrite: false,
      expectedCost: 1
    });
  const toast = page.getByTestId('path-dive-toast');
  await expect(toast).toContainText('Comparing Financial manager and Chief executive');
  await expect(toast.getByTestId('path-dive-stage')).toContainText(
    'Reading the jobs on both paths'
  );
  await expect(panel.getByTestId('path-compare-buy')).toContainText('Writing your comparison');
  // one AI write at a time: a plan waits for it
  await expect(page.getByTestId('paths-free').getByTestId('path-dive-start').first()).toHaveText(
    /Another plan is being written/
  );

  mocked.dive.hold = false;
  await expect(panel.getByTestId('path-compare-verdict')).toContainText(
    'The first path suits you better (v1)',
    WRITTEN
  );
  await expect(toast).toContainText('Your comparison is ready');
  await expect(panel.getByTestId('path-compare-better-fit')).toContainText('Financial manager');
  await expect(panel.getByTestId('path-compare-trade-offs-a')).toContainText('Less hands-on work');
  await expect(panel.getByTestId('path-compare-risks-b')).toContainText('A crowded field');
  expect(
    mocked.credits.filter(
      (entry) => entry.kind === 'spend' && entry.toolId === 'define_your_path_compare'
    )
  ).toHaveLength(1);

  // write it again, full price; the new version shows, then the first is made the favourite back
  await panel.getByTestId('path-compare-rewrite').click();
  await expect(panel.getByTestId('path-compare-verdict')).toContainText('(v2)', WRITTEN);
  expect(mocked.dive.compareStarts[1]).toMatchObject({ rewrite: true, expectedCost: 1 });
  await panel.getByTestId('path-compare-make-favourite').click();
  await expect(panel.getByTestId('path-compare-detail-version')).toContainText('your favourite');
  await panel.getByTestId('path-compare-version').first().click();
  await expect(panel.getByTestId('path-compare-verdict')).toContainText('(v1)');

  // the other way round (B, A): opened free, turned to the columns on screen
  await swapTo(panel, 'a', 'tax', /Tax adviser/);
  await swapTo(panel, 'b', 'accountant', /Management accountant.*Financial manager/);
  await swapTo(panel, 'a', 'executive', /Business analyst.*Chief executive/);
  await expect(panel.getByTestId('path-compare-verdict')).toBeVisible();
  await expect(panel.getByTestId('path-compare-better-fit')).toContainText('Financial manager');
  await expect(panel.getByTestId('path-compare-trade-offs-b')).toContainText('Less hands-on work');
  expect(mocked.dive.compareStarts).toHaveLength(2);
  await page.keyboard.press('Escape');

  // both paths are kept outside the five, and the report lists the comparison on its page only
  await page.goto(`/account/reports/path_${TREE}`);
  await declineBanner(page);
  const comparison = page.getByTestId('report-path-comparison');
  await expect(comparison).toHaveCount(1);
  await expect(comparison).toContainText('2 versions');
  await expect(page.getByTestId('report-path-kept-by-compare')).toHaveCount(1);
  await page.getByTestId('report-download').click();
  await expect(page.getByTestId('report-pdf-preview')).not.toContainText('suits you better');
  await page.getByTestId('report-pdf-close').click();
  await page.getByTestId('report-share').click();
  const modal = page.getByTestId('report-share-modal');
  await expect(modal).not.toContainText('suits you better');

  // the public link: the route, never a comparison
  await modal.getByTestId('report-share-link-switch').check();
  const shown = (await modal.getByTestId('report-share-link').textContent())!;
  const link = `/${shown.trim().split('/').slice(1).join('/')}`;
  await page.getByTestId('report-share-close').click();
  await page.goto(link);
  await expect(page.getByTestId('public-report-title')).toContainText('A career path');
  const text = await page.locator('body').innerText();
  for (const secret of ['suits you better', 'Less hands-on work', 'A crowded field']) {
    expect(text).not.toContain(secret);
  }
});

test('a raised price is refused before anything is written or charged', async ({ page }) => {
  await page.setViewportSize(DESKTOP);
  await blockAnalytics(page);
  const mocked = await mockAll(page, { pathsState: { unlocked: true, chosen: CHOSEN } });
  await openList(page);
  const panel = await compareFromRow(page, /Business analyst.*Chief executive/);
  mocked.toolCosts = { ...mocked.toolCosts, define_your_path_compare: 2 };
  await panel.getByTestId('path-compare-buy').click();
  await expect(panel.getByTestId('path-compare-error')).toBeVisible();
  // the page reads today's price
  await expect(panel.getByTestId('path-compare-buy')).toContainText('2 credits');
  expect(mocked.dive.job).toBeNull();
  expect(
    mocked.credits.filter((entry) => entry.toolId === 'define_your_path_compare')
  ).toHaveLength(0);
});

test('from the web’s selected job', async ({ page }) => {
  await page.setViewportSize(DESKTOP);
  await blockAnalytics(page);
  await mockAll(page, { pathsState: { unlocked: true, chosen: CHOSEN } });
  await signInTo(page, '/account/paths');
  await declineBanner(page);
  // grouped, Business analyst's box is in Most suited's Chief executives area, beyond the first
  // area the web opens on: the whole web first
  await page.getByTestId('web-fit').click();
  await page
    .locator('[data-testid="web-node"][data-area="strong:111"][data-node-id="1:2133"]')
    .click();
  const selected = page.getByTestId('paths-selected');
  await openRow(selected.getByTestId('path-row').first());
  await selected.getByTestId('path-compare').first().click();
  const panel = page.getByTestId('path-compare-panel');
  await expect(panel.getByTestId('path-compare-head-a')).toContainText('Financial manager');
  await expect(panel.getByTestId('path-compare-head-b')).toContainText('Business analyst');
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

test('a US account compares in dollars', async ({ page }) => {
  await page.setViewportSize(DESKTOP);
  await blockAnalytics(page);
  await mockAll(page, { profile: MAYA, pathsState: { unlocked: true } });
  await signInTo(page, '/account/paths', 'http://ami-us.localhost:3000');
  await declineBanner(page);
  await page.getByTestId('paths-view-list').click();
  const row = listRows(page).first();
  await openRow(row);
  await row.getByTestId('path-compare').first().click();
  const panel = page.getByTestId('path-compare-panel');
  await pickBySearch(panel, 'tax', /Tax adviser/);
  await expect(panel.getByTestId('path-compare-end-pay-a')).toContainText('$');
  // the tree's US figures have no pay for Tax adviser: said so, never a pound figure
  await expect(panel.getByTestId('path-compare-end-pay-b')).not.toContainText('£');
  await expect(panel.getByTestId('path-compare-short')).toContainText("doesn't have one published");

  // the credits page lists the comparison at its price
  await page.keyboard.press('Escape');
  await page.goto('http://ami-us.localhost:3000/account/credits');
  await expect(
    page.getByTestId('credits-tool-define_your_path_compare').getByTestId('credits-tool-cost')
  ).toHaveText('1 credit');
});

test('See comparison opens a comparison written since the paths were last loaded', async ({
  page
}) => {
  await page.setViewportSize(DESKTOP);
  await blockAnalytics(page);
  const mocked = await mockAll(page, { pathsState: { unlocked: true, chosen: CHOSEN } });
  await signInTo(page, '/account/paths');
  await declineBanner(page);
  await expect(page.getByTestId('paths-view')).toBeVisible();
  await navigateClientSide(page, '/account');

  // written while they were elsewhere: the paths they loaded earlier don't have it yet
  const id = saveComparison(mocked);
  await slowPathsRead(page);
  await navigateClientSide(page, `/account/paths?compare=${encodeURIComponent(id)}`);
  const panel = page.getByTestId('path-compare-panel');
  await expect(panel.getByTestId('path-compare-verdict')).toContainText('(v1)');
  await expect(page).not.toHaveURL(/compare=/);
});

test('See comparison on the paths page waits for the paths read after the comparison', async ({
  page
}) => {
  await page.setViewportSize(DESKTOP);
  await blockAnalytics(page);
  const mocked = await mockAll(page, { pathsState: { unlocked: true, chosen: CHOSEN } });
  await signInTo(page, '/account/paths');
  await declineBanner(page);
  await expect(page.getByTestId('paths-view')).toBeVisible();
  // the page's own read answered long ago; the comparison is saved and its read is slow
  const id = saveComparison(mocked);
  await slowPathsRead(page);
  await navigateClientSide(page, `/account/paths?compare=${encodeURIComponent(id)}`);
  const panel = page.getByTestId('path-compare-panel');
  await expect(panel.getByTestId('path-compare-verdict')).toContainText('(v1)');
  await expect(page).not.toHaveURL(/compare=/);
});

/** A comparison saved on the mock server, as a finished job leaves it: its id. */
const saveComparison = (mocked: Awaited<ReturnType<typeof mockAll>>): string => {
  const other = ['2133', '1137', '1111'];
  const id = pathCompareId(TREE, CHOSEN, other);
  const now = new Date().toISOString();
  mocked.dive.comparisons.push({
    id,
    socCode: TREE,
    routeAKey: routeKey(CHOSEN),
    routeBKey: routeKey(other),
    endTitleA: 'Financial manager',
    endTitleB: 'Chief executive',
    versionCount: 1,
    favouriteVersion: 1,
    versions: [{ version: 1, usedCvProfile: false, result: compareResultFor(1), createdAt: now }],
    createdAt: now,
    updatedAt: now
  });
  mocked.paths.compared = [CHOSEN, other];
  return id;
};

/** The next paths reads answer after the cached paths have shown. */
const slowPathsRead = (page: Page): Promise<void> =>
  page.route('**/api/account/paths', async (route) => {
    await new Promise((resolve) => setTimeout(resolve, 800));
    await route.fallback();
  });
