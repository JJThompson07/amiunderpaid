import { expect, type Page, test } from '@playwright/test';
import { blockAnalytics } from './support/analytics';
import { ledgerEntry, mockAll, PATHS_TREE_JOBS, signInTo } from './support/consumerCv';
import { expectNoSideScroll } from './support/layout';
import { navigateClientSide } from './support/navigate';
import { mockDive } from './support/pathDiveMock';
import type { PathDiveJobView } from '../shared/utils/pathDive';

// "How do I get here?" (openspec paths-dive, task 5.1): starting a plan, the toast that follows it
// from page to page, the plan page (Version C), rewrites and favourites, and the plan in the
// report. Plans are priced by their moves, and a part plan is extended for the gap
// (paths-dive-length). Every /api/account/** call, Firebase Auth and Firestore are mocked
// (e2e/support/consumerCv.ts, with the dive server in e2e/support/pathDiveMock.ts): nothing calls
// an AI. Signing in sets analytics_consent=denied, the banner is Declined where it shows, and
// Google Analytics is blocked (CODE_STANDARDS §10).

const DESKTOP = { width: 1280, height: 900 };
const PHONE = { width: 390, height: 844 };
const TREE = '2422';
const TREE_REPORT = `/account/reports/path_${TREE}`;
/** Two polls of 2.5 s and a margin: a plan the mock isn't holding is ready by then. */
const WRITTEN = { timeout: 15_000 };

const stepOf = (
  soc: string
): { soc: string; title: string; groupTitle: string; overlap: number } => ({
  soc,
  title: PATHS_TREE_JOBS[soc]!.t,
  groupTitle: PATHS_TREE_JOBS[soc]!.g,
  overlap: 0.3
});
const diveOn = (socs: string[]): ReturnType<typeof mockDive> =>
  mockDive(TREE, socs, socs.map(stepOf), 'Senior Finance Analyst');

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

const listRows = (page: Page): ReturnType<Page['getByTestId']> =>
  page.getByTestId('paths-free').getByTestId('path-row');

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

/** The row's own button, not one of a Keep going list inside it. */
const rowDive = (row: ReturnType<Page['getByTestId']>): ReturnType<Page['getByTestId']> =>
  row.getByTestId('path-dive').first();

for (const viewport of [DESKTOP, PHONE]) {
  test(`plans a Keep going route and follows it from page to page, then opens it, at ${viewport.width}px`, async ({
    page
  }) => {
    await page.setViewportSize(viewport);
    await blockAnalytics(page);
    const mocked = await mockAll(page, {
      pathsState: { unlocked: true },
      pathsDive: { hold: true }
    });
    await openList(page);

    // Business analyst → Technology director → Chief executive, then on to Financial manager
    const row = listRows(page).filter({
      has: page.getByTestId('path-route').filter({ hasText: /Business analyst.*Chief executive/ })
    });
    await openRow(row);
    // up to 3 moves: 2 credits, no length to choose
    await expect(rowDive(row).getByTestId('path-dive-cost')).toHaveText('2 credits');
    await expect(rowDive(row).getByTestId('path-dive-lengths')).toHaveCount(0);
    await row.getByTestId('paths-keep-going-button').click();
    const onward = row.getByTestId('paths-keep-going').getByTestId('path-row').nth(1);
    await openRow(onward);
    await expect(onward.getByTestId('path-route')).toContainText('Financial manager');
    // up to 5 moves is still the first price, so no length to choose
    await expect(rowDive(onward).getByTestId('path-dive-lengths')).toHaveCount(0);
    await expect(rowDive(onward).getByTestId('path-dive-cost')).toHaveText('2 credits');
    await rowDive(onward).getByTestId('path-dive-start').click();
    await expect
      .poll(() => mocked.dive.starts[0])
      .toMatchObject({
        socs: ['2133', '1137', '1111', '1131'],
        segmentLengths: [3, 1],
        rewrite: false,
        plannedMoves: 4,
        expectedCost: 2
      });

    // the toast says what's happening; one plan at a time
    const toast = page.getByTestId('path-dive-toast');
    await expect(toast).toContainText('Writing your plan to Financial manager');
    await expect(toast.getByTestId('path-dive-stage')).toContainText(
      'Reading the jobs on your path'
    );
    await expect(toast).toContainText('Step 1 of 4');
    await expect(rowDive(onward).getByTestId('path-dive-start')).toHaveText(/Writing your plan/);
    await expect(rowDive(row).getByTestId('path-dive-start')).toHaveText(
      /Another plan is being written/
    );
    await expect(rowDive(row).getByTestId('path-dive-start')).toBeDisabled();
    await expectNoSideScroll(page);

    // it follows them to the dashboard, where the plan's notice waits too
    await navigateClientSide(page, '/account');
    await expect(toast).toContainText('Writing your plan to Financial manager');
    await expect(page.getByTestId('path-dive-notice')).toContainText(
      'Writing your plan to Financial manager'
    );
    const box = (await page.getByTestId('path-dive-toast').boundingBox())!;
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width).toBeLessThanOrEqual(viewport.width);

    // written: the next stage, then ready, charged once
    mocked.dive.hold = false;
    await expect(toast.getByTestId('path-dive-stage')).toContainText(
      'Writing your actions',
      WRITTEN
    );
    await expect(toast).toContainText('Your plan is ready', WRITTEN);
    await expect(page.getByTestId('path-dive-notice')).toContainText(
      'Your plan to get to Financial manager is ready'
    );
    expect(
      mocked.credits.filter(
        (entry) => entry.kind === 'spend' && entry.toolId === 'define_your_path_dive'
      )
    ).toHaveLength(1);

    await toast.getByTestId('path-dive-see-plan').click();
    await expect(page).toHaveURL(/\/account\/paths\/plan\/2422__2133_1137_1111_1131$/);
    await expect(page.getByTestId('path-dive-toast')).toHaveCount(0);

    // Version C: the first move in focus, Start here, its colours and watch-out, the rest after
    await expect(page.getByTestId('dive-plan-focus-title')).toHaveText('Business analyst');
    await expect(page.getByTestId('dive-plan-route').locator('li')).toHaveText([
      /you now/,
      /Business analyst/,
      /Technology director/,
      /Chief executive/,
      /Financial manager/
    ]);
    const actions = page.getByTestId('dive-plan-action');
    await expect(actions).toHaveCount(3);
    await expect(actions.first().getByTestId('dive-plan-start-here')).toBeVisible();
    await expect(actions.nth(1).getByTestId('dive-plan-start-here')).toHaveCount(0);
    await expect(actions.first().getByTestId('dive-plan-action-type')).toHaveText(/Practise/);
    await expect(actions.first().getByTestId('dive-plan-action-type')).toHaveClass(
      /text-secondary-700/
    );
    await expect(actions.nth(1).getByTestId('dive-plan-action-type')).toHaveClass(
      /text-violet-700/
    );
    await expect(actions.nth(2).getByTestId('dive-plan-action-type')).toHaveClass(/text-plum-700/);
    await expect(page.getByTestId('dive-plan-watch-out')).toContainText('less hands-on');
    const later = page.getByTestId('dive-plan-later-move');
    await expect(later).toHaveCount(3);
    const show = later.first().getByTestId('dive-plan-show-detail');
    await expect(show).toHaveAttribute('aria-expanded', 'false');
    await show.click();
    await expect(show).toHaveAttribute('aria-expanded', 'true');
    await expect(later.first().getByTestId('dive-plan-detail')).toContainText(
      'A short online course is enough to start.'
    );
    await expect(page.getByTestId('dive-plan-climb')).toContainText('Financial manager');
    await expect(page.getByTestId('dive-plan-rewrite')).toContainText('Write it again · 2 credits');
    await expectNoSideScroll(page);
  });
}

test('a Keep going route of 6 moves offers how far to plan, each length at its price', async ({
  page
}) => {
  await page.setViewportSize(DESKTOP);
  await blockAnalytics(page);
  const mocked = await mockAll(page, {
    pathsState: { unlocked: true },
    pathsDive: { hold: true }
  });
  await openList(page);
  const row = listRows(page).filter({
    has: page.getByTestId('path-route').filter({ hasText: /Business analyst.*Chief executive/ })
  });
  await openRow(row);
  await row.getByTestId('paths-keep-going-button').click();
  // on from Chief executive to Actuary, Management consultant and Programmer: 6 moves
  const longer = row.getByTestId('paths-keep-going').getByTestId('path-row').nth(2);
  await openRow(longer);
  await expect(longer.getByTestId('path-route')).toContainText('Programmer');
  const lengths = rowDive(longer).getByTestId('path-dive-lengths');
  await expect(lengths.getByTestId('path-dive-length-5')).toHaveText(/First 5 moves · 2 credits/);
  await expect(lengths.getByTestId('path-dive-length-6')).toHaveText(/All 6 moves · 3 credits/);
  // the first price step by default, and the price follows the choice
  await expect(rowDive(longer).getByTestId('path-dive-cost')).toHaveText('2 credits');
  await lengths.getByTestId('path-dive-length-6').click();
  await expect(rowDive(longer).getByTestId('path-dive-cost')).toHaveText('3 credits');
  await rowDive(longer).getByTestId('path-dive-start').click();
  await expect
    .poll(() => mocked.dive.starts[0])
    .toMatchObject({
      socs: ['2133', '1137', '1111', '2425', '2431', '2134'],
      segmentLengths: [3, 3],
      rewrite: false,
      plannedMoves: 6,
      expectedCost: 3
    });
});

test('a plan that fails costs nothing and can be tried again', async ({ page }) => {
  // waits out the page's 2.5 s poll more than once: about 13 s alone, so a loaded run could
  // reach the 30 s limit
  test.slow();
  await page.setViewportSize(DESKTOP);
  await blockAnalytics(page);
  const mocked = await mockAll(page, {
    pathsState: { unlocked: true },
    pathsDive: { outcome: 'failed' }
  });
  await openList(page);
  const first = listRows(page).first();
  await openRow(first);
  await rowDive(first).getByTestId('path-dive-start').click();

  const toast = page.getByTestId('path-dive-toast');
  await expect(toast).toContainText("We couldn't write your plan", WRITTEN);
  await expect(toast).toContainText("You haven't been charged");
  expect(mocked.credits.some((entry) => entry.kind === 'spend')).toBe(false);

  mocked.dive.outcome = 'ready';
  await toast.getByTestId('path-dive-retry').click();
  await expect(toast).toContainText('Your plan is ready', WRITTEN);
  await expect.poll(() => mocked.dive.starts.length).toBe(2);
  expect(mocked.dive.starts[1]).toMatchObject({ socs: mocked.dive.starts[0]!.socs });
  // the path opens its plan now
  await expect(rowDive(first).getByTestId('path-dive-open')).toHaveText(/See your plan/);
});

test('one plan at a time: a plan started elsewhere refuses another, and a new price is shown', async ({
  page
}) => {
  await page.setViewportSize(DESKTOP);
  await blockAnalytics(page);
  const mocked = await mockAll(page, { pathsState: { unlocked: true } });
  await openList(page);
  const first = listRows(page).first();
  await openRow(first);

  // the price goes up while the page is open: refused, and the button shows the new one
  mocked.toolCosts.define_your_path_dive = { base: 3, baseMoves: 5, stepMoves: 5, step: 1 };
  await rowDive(first).getByTestId('path-dive-start').click();
  await expect(rowDive(first).getByTestId('path-dive-error')).toContainText(
    "The price has changed. It's now 3 credits."
  );
  await expect(rowDive(first).getByTestId('path-dive-cost')).toHaveText('3 credits');
  expect(mocked.dive.job).toBeNull();

  // another tab started a plan: the server refuses this one and the page shows the other
  const elsewhere: PathDiveJobView = {
    jobId: 'job-elsewhere',
    socCode: TREE,
    socs: ['2423'],
    segmentLengths: [1],
    diveId: `${TREE}__2423`,
    endJobTitle: PATHS_TREE_JOBS['2423']!.t,
    isRewrite: false,
    isExtend: false,
    plannedMoves: 1,
    previousPlannedMoves: null,
    movesToWrite: 1,
    status: 'writing',
    stage: 'checking_skills',
    usesCvProfile: false,
    errorReason: null,
    startedAt: new Date().toISOString(),
    dismissed: false
  };
  mocked.dive.job = elsewhere;
  mocked.dive.hold = true;
  await rowDive(first).getByTestId('path-dive-start').click();
  await expect(rowDive(first).getByTestId('path-dive-error')).toContainText(
    'Another plan is being written'
  );
  await expect(page.getByTestId('path-dive-toast')).toContainText(
    `Writing your plan to ${PATHS_TREE_JOBS['2423']!.t}`
  );
  await expect(page.getByTestId('path-dive-stage')).toContainText(
    'Looking at the skills each move needs'
  );
  await expect(rowDive(first).getByTestId('path-dive-start')).toHaveText(
    /Another plan is being written/
  );
});

test('writes a plan again for its price, picks a favourite, and moves on with their job', async ({
  page
}) => {
  await page.setViewportSize(DESKTOP);
  await blockAnalytics(page);
  // enough credits for one rewrite, not two
  const mocked = await mockAll(page, {
    pathsState: { unlocked: true, chosen: ['2421', '1131'] },
    pathsDive: { dives: [diveOn(['2421', '1131'])] },
    credits: {
      entries: [ledgerEntry('welcome', 'welcome', 3, 3, '2026-12-15T10:00:00.000Z')]
    }
  });
  await signInTo(page, `/account/paths/plan/${TREE}__2421_1131`);
  await declineBanner(page);

  await expect(page.getByTestId('dive-plan-focus-title')).toHaveText('Management accountant');
  await expect(page.getByTestId('dive-plan-action').first()).toContainText('(v1, 2421)');
  const rewrite = page.getByTestId('dive-plan-rewrite');
  await expect(rewrite).toContainText('Write it again · 2 credits');

  // a double click starts one rewrite, without a refusal for the second
  await rewrite.dblclick();
  await expect(rewrite).toHaveText(/Writing your plan/);
  expect(mocked.dive.starts).toHaveLength(1);
  expect(mocked.dive.starts[0]).toMatchObject({ rewrite: true, expectedCost: 2 });
  await expect(page.getByRole('alert')).toHaveCount(0);
  await expect(page.getByTestId('dive-plan-action').first()).toContainText('(v2, 2421)', WRITTEN);
  await expect(rewrite).toContainText('Write it again · 2 credits');
  // a rewrite costs the plan's full price (Josh, 1 Jan 2027)
  const spends = (): unknown[] =>
    mocked.credits.filter(
      (entry) => entry.kind === 'spend' && entry.toolId === 'define_your_path_dive'
    );
  expect(spends()).toEqual([expect.objectContaining({ amount: -2 })]);
  const versions = page.getByTestId('dive-plan-version');
  await expect(versions).toHaveCount(2);
  await expect(versions.nth(1)).toHaveAttribute('aria-pressed', 'true');

  // compare: back to version 1, which is still the favourite, then make version 2 it
  await versions.first().click();
  await expect(page.getByTestId('dive-plan-action').first()).toContainText('(v1, 2421)');
  await expect(page.getByTestId('dive-plan-is-favourite')).toBeVisible();
  await versions.nth(1).click();
  await page.getByTestId('dive-plan-favourite').click();
  await expect(page.getByTestId('dive-plan-is-favourite')).toBeVisible();
  expect(mocked.dive.dives[0]!.favouriteVersion).toBe(2);

  // 1 credit left: too few for another, so it offers a top-up
  await rewrite.click();
  await expect(page.getByTestId('dive-plan-error-message')).toContainText('enough credits');
  await expect(page.getByTestId('dive-plan-rewrite-top-up')).toHaveAttribute(
    'href',
    /\/account\/credits\?returnTo=.*#buy$/
  );
  await expect(versions).toHaveCount(2);
  expect(spends()).toHaveLength(1);

  // they became a Management accountant: the next move takes the panel
  (mocked.account as Record<string, unknown>).socCode = '2421';
  await page.reload();
  await expect(page.getByTestId('dive-plan-focus-title')).toHaveText('Financial manager');
  await expect(page.getByTestId('dive-plan-later-move').first()).toContainText(
    'Management accountant'
  );
  await expect(page.getByTestId('dive-plan-done')).toBeVisible();
});

/**
 * Business analyst → Technology director → Chief executive, then Keep going to Actuary,
 * Management consultant and Programmer: 6 moves, of which the first 5 are planned.
 */
const CHAIN = ['2133', '1137', '1111', '2425', '2431', '2134'];
const CHAIN_PLAN = `/account/paths/plan/${TREE}__${CHAIN.join('_')}`;
const END_TITLE = PATHS_TREE_JOBS['2134']!.t;
const partPlan = (): ReturnType<typeof mockDive> =>
  mockDive(TREE, CHAIN, CHAIN.map(stepOf), 'Senior Finance Analyst', [3, 3], 5);

for (const viewport of [DESKTOP, PHONE]) {
  test(`extends a part plan for the gap in price, then rewrites it whole at its price, at ${viewport.width}px`, async ({
    page
  }) => {
    // two plans written, each waiting out the 2.5 s poll: about 14 s alone
    test.slow();
    await page.setViewportSize(viewport);
    await blockAnalytics(page);
    const mocked = await mockAll(page, {
      pathsState: { unlocked: true },
      pathsDive: { dives: [partPlan()], hold: true }
    });
    await signInTo(page, CHAIN_PLAN);
    await declineBanner(page);

    // it says what it covers, and what's still to plan
    await expect(page.getByTestId('dive-plan-coverage')).toHaveText(/Covers moves 1 to 5 of 6/);
    await expect(page.getByTestId('dive-plan-unplanned-move')).toHaveText([/Programmer/]);
    await expect(page.getByTestId('dive-plan-later-move')).toHaveCount(4);
    const extend = page.getByTestId('dive-plan-extend');
    await expect(extend.getByTestId('dive-plan-extend-6')).toHaveText(/All 6 moves · 1 credit/);
    const rewrite = page.getByTestId('dive-plan-rewrite');
    await expect(rewrite).toContainText('Write it again · 2 credits');

    // the gap goes up while the page is open: refused, and the new gap is shown
    mocked.toolCosts.define_your_path_dive = { base: 2, baseMoves: 5, stepMoves: 5, step: 2 };
    await extend.getByTestId('dive-plan-extend-start').click();
    await expect(page.getByTestId('dive-plan-error-message')).toContainText(
      "The price has changed. It's now 2 credits."
    );
    await expect(extend.getByTestId('dive-plan-extend-6')).toHaveText(/All 6 moves · 2 credits/);
    expect(mocked.dive.job).toBeNull();

    // extended at the new gap: the toast says it's adding moves
    await extend.getByTestId('dive-plan-extend-start').click();
    await expect
      .poll(() => mocked.dive.starts.at(-1))
      .toMatchObject({ socs: CHAIN, plannedMoves: 6, extend: true, expectedCost: 2 });
    const toast = page.getByTestId('path-dive-toast');
    await expect(toast).toContainText(`Adding moves to your plan to ${END_TITLE}`);
    await expect(extend.getByTestId('dive-plan-extend-start')).toHaveText(/Adding moves/);
    await expect(rewrite).toBeDisabled();
    await expectNoSideScroll(page);
    mocked.dive.hold = false;
    await expect(toast).toContainText('Your plan is ready', WRITTEN);

    // the whole route is planned, the longer version is the favourite, and a rewrite now costs
    // the price of all 6 moves (the new prices: 2, and 2 more past 5)
    await expect(page.getByTestId('dive-plan-coverage')).toHaveCount(0);
    await expect(page.getByTestId('dive-plan-unplanned')).toHaveCount(0);
    await expect(page.getByTestId('dive-plan-extend')).toHaveCount(0);
    await expect(page.getByTestId('dive-plan-later-move')).toHaveCount(5);
    await expect(page.getByTestId('dive-plan-later-move').last()).toContainText(END_TITLE);
    await expect(rewrite).toContainText('Write it again · 4 credits');
    const versions = page.getByTestId('dive-plan-version');
    await expect(versions).toHaveText([/Version 1 · 5 moves/, /Version 2 · 6 moves/]);
    await expect(page.getByTestId('dive-plan-is-favourite')).toBeVisible();
    const spends = (): { amount: number }[] =>
      mocked.credits.filter(
        (entry) => entry.kind === 'spend' && entry.toolId === 'define_your_path_dive'
      );
    expect(spends().map((spend) => spend.amount)).toEqual([-2]);

    // the shorter version can be read, never made the favourite
    await versions.first().click();
    await expect(page.getByTestId('dive-plan-shorter-version')).toBeVisible();
    await expect(page.getByTestId('dive-plan-favourite')).toHaveCount(0);
    await versions.nth(1).click();

    // a rewrite of the extended plan covers all 6 moves, at their price
    await rewrite.click();
    await expect(versions).toHaveCount(3, WRITTEN);
    await expect(page.getByTestId('dive-plan-later-move').last()).toContainText('(v3, 2134)');
    expect(spends().map((spend) => spend.amount)).toEqual([-2, -4]);
  });
}

test('a part plan’s kept path says what’s still to plan on the report and on the paths page', async ({
  page
}) => {
  await page.setViewportSize(DESKTOP);
  await blockAnalytics(page);
  await mockAll(page, {
    pathsState: { unlocked: true, chosen: ['2421', '1131'] },
    pathsDive: { dives: [partPlan()] }
  });
  await signInTo(page, TREE_REPORT);
  await declineBanner(page);

  const keptSection = page.getByTestId('report-path-kept');
  const unplanned = keptSection.getByTestId('report-path-plan-unplanned');
  await expect(unplanned).toContainText("Move 6 isn't planned yet");
  await expect(unplanned).toContainText(END_TITLE);
  await expect(keptSection.getByTestId('report-path-plan-extend')).toHaveAttribute(
    'href',
    `${CHAIN_PLAN}#extend`
  );
  // the plan numbers its moves out of the whole route
  await expect(keptSection.getByTestId('report-path-plan-move').first()).toContainText('of 6');
});

test('a planned path is kept outside the five, its plan in the report and PDF, never on the public link', async ({
  page
}) => {
  await page.setViewportSize(DESKTOP);
  await blockAnalytics(page);
  const kept = [['2423'], ['1131'], ['2425'], ['2431'], ['2134']];
  await mockAll(page, {
    pathsState: { unlocked: true, chosen: ['2421', '1131'], kept },
    pathsDive: { dives: [diveOn(['2421', '1131']), diveOn(['2133', '1137', '1111'])] }
  });
  await signInTo(page, TREE_REPORT);
  await declineBanner(page);

  // the chosen path's plan under it, with no Remove; the other plan on its kept path
  const chosen = page.getByTestId('report-path-chosen');
  await expect(chosen.getByTestId('report-path-plan')).toContainText('(v1, 2421)');
  await expect(chosen.getByTestId('report-path-plan-link')).toHaveAttribute(
    'href',
    `/account/paths/plan/${TREE}__2421_1131`
  );
  await expect(chosen.getByTestId('report-path-remove')).toHaveCount(0);
  const keptSection = page.getByTestId('report-path-kept');
  await expect(keptSection.getByTestId('report-path-kept-item')).toHaveCount(6);
  await expect(keptSection).toContainText('5 / 5');
  await expect(keptSection.getByTestId('report-path-plan')).toContainText('(v1, 2133)');
  await expect(keptSection.getByTestId('report-path-remove')).toHaveCount(5);

  // the PDF: the chosen path's plan on its own pages, never the kept one's
  await page.getByTestId('report-download').click();
  const tabs = page.getByRole('tab');
  expect(await tabs.count()).toBeGreaterThanOrEqual(3);
  await page.getByTestId('report-pdf-tab-2').click();
  await expect(page.getByTestId('report-pdf-plan')).toContainText('(v1, 2421)');
  const modalText = await page.getByTestId('report-pdf-preview').innerText();
  expect(modalText).not.toContain('(v1, 2133)');
  await tabs.last().click();
  await expect(page.getByTestId('report-pdf-preview')).toContainText('Paths you kept');
  await page.getByTestId('report-pdf-close').click();

  // the public link: the route, never a plan
  await page.getByTestId('report-share').click();
  const modal = page.getByTestId('report-share-modal');
  await expect(modal).not.toContainText('Take on requirements work');
  await modal.getByTestId('report-share-link-switch').check();
  const shown = (await modal.getByTestId('report-share-link').textContent())!;
  const link = `/${shown.trim().split('/').slice(1).join('/')}`;
  await page.getByTestId('report-share-close').click();
  await page.goto(link);
  await expect(page.getByTestId('public-report-title')).toContainText('A career path');
  const text = await page.locator('body').innerText();
  for (const secret of ['Take on requirements work', 'Learn process mapping', 'less hands-on']) {
    expect(text).not.toContain(secret);
  }
});
