import { expect, type Page, test } from '@playwright/test';
import {
  CHECKOUT_ADDED_TIMEOUT,
  ledgerEntry,
  mockAll,
  signInTo,
  WELCOME_ENTRY
} from './support/consumerCv';
import { blockAnalytics } from './support/analytics';
import { navigateClientSide } from './support/navigate';

// Define Your Path's unlock (openspec paths-unlock, task 5.1): one credit for the whole tree, the
// filters worked out in the browser, the strongest 25 on the web with Show all, the list 20 at a
// time, licence lines with their source, and a chosen path saved to the account and shown on the
// dashboard. Every /api/account/** call, Firebase Auth and Firestore are mocked
// (e2e/support/consumerCv.ts, whose PATHS_TREE_* is a 27-route UK tree). The banner is Declined
// and Google Analytics is blocked and never reached (CODE_STANDARDS §10).

const DESKTOP = { width: 1280, height: 900 };
const PHONE = { width: 390, height: 844 };
const RPR = 'https://www.regulated-professions.service.gov.uk/';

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

const filtersOpen = async (page: Page, viewport: typeof DESKTOP): Promise<void> => {
  if (viewport === PHONE) {
    const toggle = page.getByTestId('paths-filters-toggle');
    if ((await toggle.getAttribute('aria-expanded')) !== 'true') {
      await toggle.click();
    }
  }
};

for (const viewport of [DESKTOP, PHONE]) {
  test(`one credit unlocks the whole tree, once, at ${viewport.width}px`, async ({ page }) => {
    await page.setViewportSize(viewport);
    const analytics = await blockAnalytics(page);
    // a tree from before the family names were imported: one list, 20 at a time (the grouped list
    // is tested below)
    const mocked = await mockAll(page, { pathsState: { families: {} } });
    await signInTo(page, '/account/paths');
    await declineBanner(page);

    await page.getByTestId('paths-view-list').click();
    const locked = page.getByTestId('paths-locked');
    await expect(locked.getByTestId('paths-unlock-balance')).toHaveText(/You have 10 credits/);
    // a double tap is still one charge
    await locked.getByTestId('paths-unlock').dblclick();

    await expect(page.getByTestId('paths-unlocked')).toHaveText(/Unlocked/);
    await expect(page.getByTestId('paths-locked')).toHaveCount(0);
    await expect(page.getByTestId('paths-free-from-tree')).toHaveCount(0);
    if (viewport === DESKTOP) {
      await expect(page.getByTestId('header-credits')).toContainText('9');
    }
    expect(mocked.credits.filter((entry) => entry.toolId === 'define_your_path')).toHaveLength(1);

    // the list: 20 at a time
    // the list's rows, not the chosen path panel's
    const rows = page.getByTestId('paths-free').getByTestId('path-row');
    await expect(rows).toHaveCount(20);
    await page.getByTestId('paths-list-more').click();
    await expect(rows).toHaveCount(27);
    await expect(page.getByTestId('paths-list-more')).toHaveCount(0);

    // a licence says which, and where that comes from; a professional body has no link
    await rows.nth(9).getByTestId('path-toggle').click();
    const licence = rows.nth(9).getByTestId('path-step-requirement');
    await expect(licence).toHaveText(/Needs a licence: School Teacher/);
    await expect(licence.getByTestId('path-step-requirement-link')).toHaveAttribute('href', RPR);
    await rows.nth(5).getByTestId('path-toggle').click();
    const body = rows.nth(5).getByTestId('path-step-requirement');
    await expect(body).toHaveText(/professional qualification: Fellow of the Institute/);
    await expect(body.getByTestId('path-step-requirement-link')).toHaveCount(0);

    // a reload keeps it unlocked, with no second charge
    await page.reload();
    await expect(page.getByTestId('paths-unlocked')).toBeVisible();
    expect(mocked.credits.filter((entry) => entry.toolId === 'define_your_path')).toHaveLength(1);
    expect(analytics).toEqual([]);
  });
}

test('short of credits, Top up comes back to the paths with the credits added', async ({
  page
}) => {
  await blockAnalytics(page);
  const mocked = await mockAll(page, {
    credits: {
      entries: [WELCOME_ENTRY, ledgerEntry('spend_0', 'spend', -10, 0, '2026-12-18T10:00:00Z')]
    }
  });
  await signInTo(page, '/account/paths');
  await declineBanner(page);
  await page.getByTestId('paths-view-list').click();

  const locked = page.getByTestId('paths-locked');
  await expect(locked.getByTestId('paths-unlock-short')).toHaveText(
    /You need 1 credit to unlock your paths/
  );
  await expect(locked.getByTestId('paths-unlock')).toBeDisabled();
  await locked.getByTestId('paths-unlock-top-up').click();
  await expect(page).toHaveURL(/\/account\/credits\?returnTo=/);
  await page.getByTestId('credits-consent').check();
  await page.getByTestId('credits-buy-bundle_30').click();

  await expect(page.getByTestId('paths-topped-up')).toHaveText(
    /30 credits added. You can unlock your paths now/,
    { timeout: CHECKOUT_ADDED_TIMEOUT }
  );
  await expect(page).toHaveURL(/\/account\/paths$/);
  expect(
    mocked.find(({ call }) => call === 'POST /api/account/credits/checkout')?.body
  ).toMatchObject({ returnTo: '/account/paths' });
  await page.getByTestId('paths-unlock').click();
  await expect(page.getByTestId('paths-unlocked')).toBeVisible();
  await expect(page.getByTestId('paths-topped-up')).toHaveCount(0);
});

test('a new price while the page is open is shown before anything is charged', async ({ page }) => {
  const mocked = await mockAll(page, { credits: { toolCosts: { define_your_path: 2 } } });
  await signInTo(page, '/account/paths');
  await declineBanner(page);
  await page.getByTestId('paths-view-list').click();
  const locked = page.getByTestId('paths-locked');
  // the price saved on the admin page
  await expect(locked.getByTestId('paths-unlock')).toHaveText(/Unlock all paths · 2 credits/);

  // a new price starts at midnight while the page is open
  mocked.toolCosts = { ...mocked.toolCosts, define_your_path: 3 };
  await locked.getByTestId('paths-unlock').click();
  await expect(locked.getByTestId('paths-unlock-error')).toContainText(
    "The price has changed. It's now 3 credits."
  );
  await expect(locked.getByTestId('paths-unlock')).toHaveText(/Unlock all paths · 3 credits/);
  expect(mocked.credits.some((entry) => entry.toolId === 'define_your_path')).toBe(false);

  // the next press pays the price it shows
  await locked.getByTestId('paths-unlock').click();
  await expect(page.getByTestId('paths-unlocked')).toBeVisible();
  expect(mocked.credits.find((entry) => entry.toolId === 'define_your_path')?.amount).toBe(-3);
});

test('an unverified email is asked to confirm before it can unlock', async ({ page }) => {
  await blockAnalytics(page);
  await mockAll(page, { verified: false });
  await signInTo(page, '/account/paths');
  await page.getByTestId('paths-view-list').click();
  await expect(page.getByTestId('paths-unlock-verify')).toHaveText(/Confirm your email address/);
  await expect(page.getByTestId('paths-unlock')).toBeDisabled();
});

test('a job on a tree they paid for opens free', async ({ page }) => {
  await blockAnalytics(page);
  await mockAll(page, { pathsState: { unlocked: true, freeFromTree: true } });
  await signInTo(page, '/account/paths');
  await expect(page.getByTestId('paths-unlocked')).toBeVisible();
  await expect(page.getByTestId('paths-free-from-tree')).toHaveText(
    /this job is on paths you already unlocked/
  );
});

for (const viewport of [DESKTOP, PHONE]) {
  test(`the filters narrow the tree, say what they'd leave, and are remembered at ${viewport.width}px`, async ({
    page
  }) => {
    await page.setViewportSize(viewport);
    await blockAnalytics(page);
    // the single list, so the counts are the filters' alone (the grouped list is tested below)
    const mocked = await mockAll(page, {
      pathsState: { unlocked: true, chosen: ['2421', '1131'], families: {} }
    });
    const paySocs: string[][] = [];
    page.on('request', (request) => {
      const url = new URL(request.url());
      if (url.pathname === '/api/account/paths/pay') {
        paySocs.push((url.searchParams.get('socs') ?? '').split(','));
      }
    });
    await signInTo(page, '/account/paths');
    await declineBanner(page);
    await page.getByTestId('paths-view-list').click();

    const count = page.getByTestId('paths-filters-count');
    await expect(count).toHaveText(/27 paths.*to 14 different jobs/);
    await filtersOpen(page, viewport);
    await expect(page.getByTestId('paths-filter-noManagement-leaves')).toHaveText(/leaves 12/);
    await expect(page.getByTestId('paths-filter-noHardRequirements-leaves')).toHaveText(
      /leaves 18/
    );
    await expect(page.getByTestId('paths-filter-cut-0.1')).toHaveAttribute(
      'aria-label',
      /would leave 15 paths/
    );

    // the saved path, pinned, says why the filters hide it and turns that filter off
    await page.getByTestId('paths-filter-noManagement').click();
    await expect(page.getByTestId('paths-filter-noManagement')).toHaveAttribute(
      'aria-pressed',
      'true'
    );
    await expect(count).toHaveText(/12 paths/);
    await expect(page.getByTestId('paths-filters-chosen-hidden')).toBeVisible();
    await expect(page.getByTestId('paths-free').getByTestId('path-row')).toHaveCount(12);
    const hidden = page.getByTestId('paths-chosen-hidden');
    await expect(hidden).toHaveText(/Financial manager manages people/);
    await hidden.getByTestId('paths-chosen-turn-off-noManagement').click();
    await expect(page.getByTestId('paths-chosen-hidden')).toHaveCount(0);
    await expect(count).toHaveText(/27 paths/);

    // nothing fits: Undo the last change, or clear them all
    await filtersOpen(page, viewport);
    await page.getByTestId('paths-filter-samePayOrMore').click();
    await page.getByTestId('paths-filter-noManagement').click();
    await expect(count).toHaveText(/5 paths/);
    await page.getByTestId('paths-filter-noHardRequirements').click();
    await expect(page.getByTestId('paths-filters-none')).toHaveText(
      /No paths fit all your filters/
    );
    await page.getByTestId('paths-filters-undo').click();
    await expect(count).toHaveText(/5 paths/);
    await expect(page.getByTestId('paths-filter-noHardRequirements')).toHaveAttribute(
      'aria-pressed',
      'false'
    );

    // remembered across a reload and arriving from a server-rendered page (CODE_STANDARDS §2)
    await page.reload();
    await expect(page.getByTestId('paths-filters-count')).toHaveText(/5 paths/);
    await navigateClientSide(page, '/account');
    await expect(page.getByTestId('what-next-paths')).toBeVisible();
    await navigateClientSide(page, '/account/paths');
    await expect(page.getByTestId('paths-filters-count')).toHaveText(/5 paths/);

    await page.getByTestId('paths-filters-clear').click();
    await expect(page.getByTestId('paths-filters-count')).toHaveText(/27 paths/);
    // the filters read nothing themselves: the only reads price Chartered surveyor, which no
    // Managing people brought into view from beyond the first 25 routes
    expect(paySocs.length).toBeGreaterThan(0);
    expect(new Set(paySocs.flat())).toEqual(new Set(['2451']));
    expect(mocked.filter(({ call }) => call === 'GET /api/account/paths')).toHaveLength(3);
  });
}

test('before the family names are imported, the web draws the strongest 25, all on request, and prices what comes into view', async ({
  page
}) => {
  await blockAnalytics(page);
  const mocked = await mockAll(page, { pathsState: { unlocked: true, families: {} } });
  await signInTo(page, '/account/paths');
  await declineBanner(page);

  const web = page.getByTestId('paths-web-count');
  await expect(web).toHaveText(/Showing the 25 strongest of 27 paths.*filters choose which/);
  await expect(page.locator('[data-testid="web-node"][data-node-id="2:2451"]')).toHaveCount(0);
  // a licensed job carries a badge
  await expect(
    page.locator('[data-testid="web-node"][data-node-id="1:2314"]').getByTestId('web-node-licence')
  ).toHaveCount(1);

  const priced = page.waitForRequest(
    (request) => request.url().includes('/api/account/paths/pay') && request.url().includes('2451')
  );
  await page.getByTestId('paths-web-show-all').click();
  await priced;
  await expect(web).toHaveText(/Showing all 27 paths.*zoom in to read the jobs/);
  await expect(page.locator('[data-testid="web-node"][data-node-id="2:2451"]')).toHaveCount(1);
  await expect(
    page.locator('[data-testid="web-node"][data-node-id="2:2451"]').getByTestId('web-node-title')
  ).toHaveText('Chartered surveyor');
  await page.getByTestId('paths-web-show-all').click();
  await expect(web).toHaveText(/Showing the 25 strongest of 27 paths/);
  expect(mocked.filter(({ call }) => call === 'GET /api/account/paths/pay')).toHaveLength(1);
});

test('a chosen path saves from the web and the list, and shows on the dashboard', async ({
  page
}) => {
  await blockAnalytics(page);
  const mocked = await mockAll(page, { pathsState: { unlocked: true } });
  await signInTo(page, '/account/paths');
  await declineBanner(page);

  // from the web: Done saves it
  await page.getByTestId('paths-choose-start-button').click();
  await expect(page.getByTestId('paths-chosen-note')).toHaveText(/Tap Done to save it/);
  // grouped, a job has a box in each area it's in: these are Most suited's Functional managers
  const managers = '[data-testid="web-node"][data-area="strong:113"]';
  await page.locator(`${managers}[data-node-id="1:2421"]`).click();
  await page.locator(`${managers}[data-node-id="2:1131"]`).click();
  await page.getByTestId('paths-chosen-done').click();
  await expect(page.getByTestId('paths-chosen-status')).toHaveText(/Saved/);
  await expect(page.getByTestId('paths-chosen-note')).toHaveText(/Saved to your account/);
  await expect.poll(() => mocked.paths.chosen).toEqual(['2421', '1131']);
  // the saved path is always drawn, and stays after a reload
  await page.reload();
  await expect(page.getByTestId('paths-chosen-status')).toHaveText(/Saved/);

  // a chooser left open on the web ends on the list, where the saved path shows again
  await page.getByTestId('paths-chosen-change').click();
  await expect(page.getByTestId('paths-chosen-status')).toHaveText(/Choosing/);
  await page.getByTestId('paths-view-list').click();
  await expect(page.getByTestId('paths-chosen-status')).toHaveText(/Saved/);

  // from the list: Choose this path replaces it
  const rows = page.getByTestId('paths-free').getByTestId('path-row');
  await expect(rows.nth(1).getByTestId('path-chosen')).toHaveText(/Your chosen path/);
  await rows.nth(0).getByTestId('path-choose').click();
  await expect.poll(() => mocked.paths.chosen).toEqual(['1131']);
  await expect(rows.nth(0).getByTestId('path-chosen')).toBeVisible();

  // the dashboard's next move shows it
  await navigateClientSide(page, '/account');
  const card = page.getByTestId('what-next-paths');
  await expect(card).toHaveText(/Unlocked/);
  await expect(card.getByTestId('what-next-paths-route')).toHaveText(/Financial manager/);
  await expect(card.getByTestId('what-next-paths-next')).toHaveText(
    /Next step: Financial manager, typically £112,000 \(\+£17,000\)/
  );

  // Clear takes it off the dashboard too
  await card.click();
  await page.getByTestId('paths-chosen-clear').click();
  await expect.poll(() => mocked.paths.chosen).toBeNull();
  await navigateClientSide(page, '/account');
  await expect(page.getByTestId('what-next-paths-route')).toHaveCount(0);
});

test('a save that fails from the full-screen web says so in its bar', async ({ page }) => {
  await blockAnalytics(page);
  const mocked = await mockAll(page, { pathsState: { unlocked: true } });
  // registered after mockAll, so it answers first
  await page.route('**/api/account/paths/chosen', (route) =>
    route.fulfill({ status: 503, json: { statusMessage: 'Unavailable.' } })
  );
  await signInTo(page, '/account/paths');
  await declineBanner(page);

  await page.getByTestId('paths-choose-start-button').click();
  await page.getByTestId('web-full').click();
  const bar = page.getByTestId('web-bar');
  await page.locator('[data-testid="web-node"][data-node-id="1:1131"]').click();
  await bar.getByTestId('web-done').click();
  await expect(bar.getByTestId('web-error')).toBeVisible();
  await expect(bar.getByTestId('web-done')).toBeEnabled();
  expect(mocked.paths.chosen).toBeNull();
});

// openspec paths-grouped-web: the unlocked routes in three groups by how well they suit, each split
// into job family areas with their top 5 (PATHS_TREE_FAMILIES)
for (const viewport of [DESKTOP, PHONE]) {
  test(`the web and the list group the paths by fit and family at ${viewport.width}px`, async ({
    page
  }) => {
    await page.setViewportSize(viewport);
    await blockAnalytics(page);
    await mockAll(page, { pathsState: { unlocked: true } });
    await signInTo(page, '/account/paths');
    await declineBanner(page);

    // the groups' buttons, with their counts; no single web's count bar
    const nav = page.getByTestId('paths-groups-nav');
    await expect(nav.getByTestId('paths-groups-jump-strong')).toHaveText(/Most suited.*13/);
    await expect(nav.getByTestId('paths-groups-jump-good')).toHaveText(/Alternative paths.*13/);
    await expect(nav.getByTestId('paths-groups-jump-possible')).toHaveText(
      /Less likely but possible.*1/
    );
    await expect(page.getByTestId('paths-web-count')).toHaveCount(0);

    // it opens on Most suited, whose first family is in view; every family is its own area
    const web = page.getByTestId('web-box');
    const groups = web.getByTestId('web-group');
    await expect(groups).toHaveCount(3);
    const first = web.locator('[data-testid="web-area"][data-area="strong:113"]');
    await expect(first.getByTestId('web-area-title')).toHaveText(
      'Functional managers and directors'
    );
    await web.scrollIntoViewIfNeeded();
    await expect(first).toBeInViewport({ ratio: 0.2 });
    await expect(web.locator('[data-testid="web-area"][data-area^="strong:"]')).toHaveCount(9);
    // a phone stacks the areas in one column, a wide screen puts them side by side
    const a = await first.boundingBox();
    const b = await web.locator('[data-testid="web-area"][data-area="strong:111"]').boundingBox();
    expect(Math.abs(a!.x - b!.x) < 1).toBe(viewport === PHONE);

    // Tab from Most suited's last box reaches Alternative's first Show all, brought into view
    const alternative = web.locator('[data-testid="web-area"][data-area="good:113"]');
    const showAll = alternative.getByTestId('web-area-toggle');
    await expect(showAll).not.toBeInViewport();
    await web
      .locator('[data-testid="web-node"][data-area="strong:412"][data-node-id="1:4122"]')
      .focus();
    await page.keyboard.press('Tab');
    await expect(showAll).toBeFocused();
    await expect(showAll).toBeInViewport();

    // a group's button brings it into view
    const lessLikely = web.locator('[data-testid="web-area"][data-area="possible:245"]');
    await nav.getByTestId('paths-groups-jump-possible').click();
    await expect(lessLikely).toBeInViewport({ ratio: 0.2 });
    await expect(alternative).not.toBeInViewport();
    await nav.getByTestId('paths-groups-jump-good').click();
    await expect(alternative).toBeInViewport({ ratio: 0.2 });

    // Show all 8 in one area draws its other 3 routes (2 new boxes: one starts from a job already
    // drawn), where the web is, and back to the top 5
    const nodes = web.locator('[data-testid="web-node"][data-area="good:113"]');
    await expect(nodes).toHaveCount(6);
    await alternative.getByTestId('web-area-toggle').click();
    await expect(alternative.getByTestId('web-area-toggle')).toHaveText(/Show top 5/);
    await expect(nodes).toHaveCount(8);
    await expect(alternative.getByTestId('web-area-toggle')).toBeInViewport();
    await alternative.getByTestId('web-area-toggle').click();
    await expect(nodes).toHaveCount(6);

    // a job in two areas: its routes from both, each saying which area it's from (beside the web on
    // a wide screen, below it on a phone)
    await page.getByTestId('web-fit').click();
    await web
      .locator('[data-testid="web-node"][data-area="strong:113"][data-node-id="1:2421"]')
      .click();
    const selected = page.getByTestId('paths-selected');
    await expect(selected.getByTestId('paths-selected-title')).toHaveText(
      /2 routes through Management accountant/
    );
    await expect(selected.getByTestId('path-area')).toHaveText([
      /Most suited.* · Functional managers and directors/,
      /Alternative.* · Finance professionals/
    ]);
    // Actuary is move 1 of 4 routes and move 2 of 2: all 6, in every area
    await web.locator('[data-testid="web-node"][data-node-id="1:2425"]').first().click();
    await expect(selected.getByTestId('paths-selected-title')).toHaveText(
      /6 routes through Actuary/
    );
    const later = web.locator('[data-testid="web-node"][data-node-id="2:2425"]');
    await expect(later).not.toHaveCount(0);
    await expect(
      web.locator('[data-testid="web-node"][data-node-id="2:2425"].opacity-30')
    ).toHaveCount(0);
    // tapped at move 2, the same 6, named by the job
    await later.first().click();
    await expect(selected.getByTestId('paths-selected-title')).toHaveText(
      /6 routes through Actuary/
    );

    // the list: the same groups under headings, each family's top 5 and its own Show all
    await page.getByTestId('paths-view-list').click();
    const list = page.getByTestId('paths-free');
    await expect(list.locator('h3')).toHaveText([
      /Most suited/,
      /Alternative paths/,
      /Less likely but possible/
    ]);
    const area = list.locator('[data-testid="paths-area"][data-area="good:113"]');
    await expect(area.locator('h4')).toHaveText(/Alternative.*Functional managers and directors/);
    await expect(area.getByTestId('path-row')).toHaveCount(5);
    await area.getByTestId('paths-area-toggle').click();
    await expect(area.getByTestId('path-row')).toHaveCount(8);

    // a filter that empties families says how many it hides
    await filtersOpen(page, viewport);
    await page.getByTestId('paths-filter-noManagement').click();
    await expect(page.getByTestId('paths-groups-hidden')).toHaveText(
      /Your filters hide \d+ job famil/
    );
    await expect(list.locator('[data-testid="paths-area"][data-area="strong:113"]')).toHaveCount(0);
  });
}

test('a saved path the filters hide is drawn in its area but not counted', async ({ page }) => {
  await blockAnalytics(page);
  await mockAll(page, { pathsState: { unlocked: true, chosen: ['2421', '1131'] } });
  await signInTo(page, '/account/paths');
  await declineBanner(page);

  // Financial manager manages people: every Most suited route to it is hidden but the saved one
  await page.getByTestId('paths-filter-noManagement').click();
  const web = page.getByTestId('web-box');
  const managers = web.locator('[data-testid="web-area"][data-area="strong:113"]');
  await expect(managers).toHaveCount(1);
  await expect(
    web.locator('[data-testid="web-node"][data-area="strong:113"][data-node-id="2:1131"]')
  ).toHaveCount(1);
  await expect(managers.getByTestId('web-area-toggle')).toHaveCount(0);

  // the web's counts are the filters' own, the same as the list's, which leaves it to the panel
  const jump = page.getByTestId('paths-groups-jump-strong');
  const webCount = await jump.textContent();
  await page.getByTestId('paths-view-list').click();
  await expect(jump).toHaveText(webCount!);
  await expect(
    page.getByTestId('paths-free').locator('[data-testid="paths-area"][data-area="strong:113"]')
  ).toHaveCount(0);
});
