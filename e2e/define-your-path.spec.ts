import { expect, type Locator, type Page, test } from '@playwright/test';
import { mockAll, pathsReady, pathView, PROFILE, signInTo } from './support/consumerCv';
import { switchUsAccountsOff } from './support/usAccounts';
import { blockAnalytics } from './support/analytics';
import { navigateClientSide } from './support/navigate';

// Define Your Path (openspec define-your-path, task 5.2): the five strongest paths as compact rows
// that open in place, one at a time, each step shaded by its pay, then the locked count with no
// locked data; an honest note for a job with no links; and the two ways in from the dashboard.
// Every /api/account/** call, Firebase Auth and Firestore are mocked (e2e/support/consumerCv.ts):
// the default paths answer is `pathsReady`. The banner is Declined and Google Analytics is blocked
// and never reached (CODE_STANDARDS §10).
//
// PROFILE: Liz, Senior Finance Analyst, £95,000, works in the South East.

const US = 'http://ami-us.localhost:3000';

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
  // the web opens first (6c); the list is a tap away
  await expect(page.getByTestId('paths-view-web')).toHaveAttribute('aria-pressed', 'true');
  await page.getByTestId('paths-view-list').click();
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
  // the unlock (openspec paths-unlock): one credit, from the welcome ten
  await expect(locked.getByTestId('paths-unlock')).toHaveText(/Unlock all paths · 1 credit/);
  await expect(locked.getByTestId('paths-unlock-balance')).toHaveText(/You have 10 credits/);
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
  await page.getByTestId('paths-view-list').click();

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
  await expect(page.getByTestId('paths-web')).toHaveCount(0);
  await expect(page.getByTestId('paths-view')).toHaveCount(0);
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
  // the web in dollars, with dollar filler in the ghost boxes
  await expect(page.getByTestId('web-node').first()).toHaveText(/\$170,200/);
  await expect(page.getByTestId('web-ghost').first()).toHaveText(/\$••,•••/);
  await page.getByTestId('paths-view-list').click();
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

// ---- 6c: the web (openspec paths-web)

// Two routes share Management accountant → Financial manager (one stops there, one goes on to
// Chief executive), Business analyst → Technology director is its own, and two end at move 1.
const webPaths = (): ReturnType<typeof pathsReady> => {
  const ready = pathsReady(PROFILE);
  if (ready.status !== 'ready') {
    throw new Error('expected ready');
  }
  ready.paths = [
    pathView('strong', 0.33, 95000, [
      ['Management accountant', '2421', 'Chartered and certified accountants', 98000],
      ['Financial manager', '1131', 'Financial managers and directors', 112000]
    ]),
    pathView('good', 0.31, 95000, [
      ['Management accountant', '2421', 'Chartered and certified accountants', 98000],
      ['Financial manager', '1131', 'Financial managers and directors', 112000],
      ['Chief executive', '1111', 'Chief executives and senior officials', 150700]
    ]),
    pathView('good', 0.22, 95000, [
      ['Business analyst', '2133', 'IT business analysts, architects and systems designers', 95300],
      ['Technology director', '1137', 'Information technology directors', 120400]
    ]),
    pathView('possible', 0.18, 95000, [
      ['Treasury analyst', '2422', 'Finance and investment analysts and advisers', 61200]
    ]),
    pathView('possible', 0.14, 95000, [['Tax adviser', '2423', 'Taxation experts', null]])
  ];
  return ready;
};

const openWeb = async (page: Page, ready = webPaths()): Promise<void> => {
  await blockAnalytics(page);
  await mockAll(page, { paths: (route) => route.fulfill({ json: ready }) });
  await signInTo(page, '/account/paths');
  await expect(page.getByTestId('web-node').first()).toBeVisible();
};

const node = (page: Page, id: string): Locator =>
  page.locator(`[data-testid="web-node"][data-node-id="${id}"]`);

/** The web's zoom, from Vue Flow's viewport transform. */
const webZoom = (page: Page): Promise<number> =>
  page
    .locator('.vue-flow__transformationpane')
    .evaluate((el) => new DOMMatrix(getComputedStyle(el).transform).a);

test.describe('the web on a desktop', () => {
  test.use({ viewport: { width: 1280, height: 900 } });

  test('opens first, draws each job once with solid and dashed lines, and remembers the list', async ({
    page
  }) => {
    const analytics = await blockAnalytics(page);
    await openWeb(page);
    await expect(page.getByTestId('paths-view-web')).toHaveAttribute('aria-pressed', 'true');
    // Management accountant and Financial manager are shared by two routes: one box each
    await expect(page.getByTestId('web-node')).toHaveCount(7);
    await expect(node(page, '2:1131')).toHaveAttribute(
      'aria-label',
      /Move 2: Financial manager, Financial managers and directors\. £112,000/
    );
    await expect(page.getByTestId('web-you')).toHaveAttribute(
      'aria-label',
      /Senior Finance Analyst, £95,000/
    );
    await expect(page.getByTestId('web-key')).toHaveText(/close move.*bigger change/);
    // each control's icon sits in the middle of its button
    for (const id of ['web-zoom-in', 'web-zoom-out', 'web-fit', 'web-full']) {
      const button = (await page.getByTestId(id).boundingBox())!;
      const icon = (await page.getByTestId(id).locator('svg').boundingBox())!;
      expect(Math.abs(icon.x + icon.width / 2 - (button.x + button.width / 2))).toBeLessThan(2);
      expect(Math.abs(icon.y + icon.height / 2 - (button.y + button.height / 2))).toBeLessThan(2);
    }
    // one line between buttons, none doubling the box's own border at the top or the bottom
    const border = (id: string, side: 'Top' | 'Bottom'): Promise<string> =>
      page.getByTestId(id).evaluate((el, edge) => getComputedStyle(el)[`border${edge}Width`], side);
    expect(await border('web-zoom-in', 'Top')).toBe('0px');
    expect(await border('web-zoom-out', 'Top')).toBe('1px');
    expect(await border('web-full', 'Bottom')).toBe('0px');
    // dashed for a bigger change, solid for a close move
    const dashes = await page
      .locator('.vue-flow__edge-path')
      .evaluateAll((paths) => paths.map((path) => getComputedStyle(path).strokeDasharray));
    expect(dashes.filter((dash) => dash === 'none').length).toBeGreaterThan(0);
    expect(dashes.some((dash) => dash.startsWith('6'))).toBe(true);
    // locked: four blurred ghosts with filler only, and the count once, under the web
    await expect(page.getByTestId('web-ghost')).toHaveCount(4);
    await expect(page.getByTestId('web-ghost').first()).toHaveText(
      /Hidden job title.*Hidden job group.*£••,•••/
    );
    await expect(page.getByTestId('paths-locked-count')).toHaveCount(1);
    await expect(page.getByTestId('paths-locked-count')).toHaveText(
      /780 more paths.*34 different jobs/
    );

    await page.getByTestId('paths-view-list').click();
    await expect(page.getByTestId('paths-view-list')).toHaveAttribute('aria-pressed', 'true');
    await expect(page.getByTestId('paths-web')).toHaveCount(0);
    await expect(page.getByTestId('paths-locked-row')).toHaveCount(3);
    await expect(page.getByTestId('paths-locked-row').first()).toHaveText(
      /Hidden job group.*Hidden job title.*£••,•••/
    );
    // close move or bigger change on each opened step
    await expect(page.getByTestId('path-step-fit').first()).toHaveText(/Close move/);
    await page.reload();
    await expect(page.getByTestId('paths-view-list')).toHaveAttribute('aria-pressed', 'true');
    await expect(page.getByTestId('path-row')).toHaveCount(5);
    // and when arriving from a page the server rendered, whose header links send the defaults
    await page.goto('/about');
    await navigateClientSide(page, '/account/paths');
    await expect(page.getByTestId('paths-view-list')).toHaveAttribute('aria-pressed', 'true');
    await expect(page.getByTestId('path-row')).toHaveCount(5);
    await page.getByTestId('paths-view-web').click();
    await expect(page.getByTestId('web-node')).toHaveCount(7);
    expect(analytics).toEqual([]);
  });

  test('a tapped job lights its routes and lists them, the first open; You now clears it', async ({
    page
  }) => {
    await openWeb(page);
    await node(page, '2:1131').click();
    await expect(node(page, '2:1131')).toHaveAttribute('aria-pressed', 'true');
    await expect(node(page, '1:2133')).toHaveClass(/opacity-30/);
    await expect(node(page, '1:2421')).not.toHaveClass(/opacity-30/);
    const selected = page.getByTestId('paths-selected');
    await expect(page.getByTestId('paths-selected-title')).toHaveText(
      /2 routes through Financial manager/
    );
    const toggles = selected.getByTestId('path-toggle');
    await expect(toggles).toHaveCount(2);
    await expect(toggles.nth(0)).toHaveAttribute('aria-expanded', 'true');
    await toggles.nth(1).click();
    await expect(toggles.nth(0)).toHaveAttribute('aria-expanded', 'false');
    // another job: its routes, the first open again
    await node(page, '1:2133').click();
    await expect(page.getByTestId('paths-selected-title')).toHaveText(
      /1 route through Business analyst/
    );
    await expect(selected.getByTestId('path-toggle').nth(0)).toHaveAttribute(
      'aria-expanded',
      'true'
    );
    await expect(page.getByTestId('web-status')).toHaveText(/1 route through Business analyst/);
    await page.getByTestId('web-you').click();
    await expect(page.getByTestId('paths-selected')).toHaveCount(0);
    await expect(page.getByTestId('web-status')).toHaveText(/Highlight cleared/);
    await expect(node(page, '1:2133')).not.toHaveClass(/opacity-30/);
    // empty space clears it too
    await node(page, '1:2421').click();
    await expect(page.getByTestId('paths-selected')).toBeVisible();
    await page.locator('.vue-flow__pane').click({ position: { x: 8, y: 8 } });
    await expect(page.getByTestId('paths-selected')).toHaveCount(0);
  });

  test('choosing a path follows the lines and stops only where a free path ends', async ({
    page
  }) => {
    await openWeb(page);
    // from a tapped job, the moves its routes share come filled in
    await node(page, '2:1131').click();
    await page.getByTestId('paths-selected-choose').click();
    const chosen = page.getByTestId('paths-chosen');
    await expect(chosen).toHaveText(/Your chosen path/);
    await expect(page.getByTestId('web-you')).toHaveAttribute(
      'aria-label',
      /Starts your path again/
    );
    await expect(node(page, '1:2421')).toHaveClass(/ring-primary-600/);
    await expect(node(page, '2:1131')).toHaveClass(/ring-primary-600/);
    await expect(node(page, '3:1111')).toHaveClass(/ring-warning-400/);
    // the line to an amber next job stays clear; a line off the path is dimmed
    const edgeOpacity = (id: string): Promise<string> =>
      page
        .locator(`.vue-flow__edge[data-id="${id}"] .vue-flow__edge-path`)
        .evaluate((path) => getComputedStyle(path).opacity);
    expect(await edgeOpacity('2:1131->3:1111')).toBe('1');
    expect(await edgeOpacity('you-now->1:2133')).toBe('0.25');
    await expect(page.getByTestId('paths-chosen-done')).toBeEnabled();
    await expect(page.getByTestId('paths-chosen-hint')).toHaveText(/or tap Done/);
    await node(page, '3:1111').click();
    await expect(chosen.getByTestId('path-step-title')).toHaveText([
      'Management accountant',
      'Financial manager',
      'Chief executive'
    ]);
    await page.getByTestId('paths-chosen-back').click();
    await expect(chosen.getByTestId('path-step-title')).toHaveCount(2);
    // tapping the last chosen job steps back too
    await node(page, '2:1131').click();
    await expect(chosen.getByTestId('path-step-title')).toHaveCount(1);
    await expect(page.getByTestId('paths-chosen-done')).toBeDisabled();

    await page.getByTestId('paths-chosen-restart').click();
    await expect(node(page, '1:2133')).toHaveClass(/ring-warning-400/);
    // a job the lines don't allow next does nothing
    await node(page, '2:1137').click();
    await expect(chosen.getByTestId('path-step-title')).toHaveCount(0);
    await node(page, '1:2133').click();
    await expect(page.getByTestId('paths-chosen-done')).toBeDisabled();
    await node(page, '2:1137').click();
    await page.getByTestId('paths-chosen-done').click();
    await expect(page.getByTestId('paths-chosen-status')).toHaveText(/Done/);
    await expect(chosen.getByTestId('path-step-title')).toHaveText([
      'Business analyst',
      'Technology director'
    ]);
    await expect(page.getByTestId('paths-chosen-note')).toHaveText(/For this visit only/);
    // once Done, tapping another job changes nothing
    await node(page, '1:2422').click();
    await expect(page.getByTestId('paths-chosen-status')).toHaveText(/Done/);
    await expect(chosen.getByTestId('path-step-title')).toHaveCount(2);
    // You now starts again; Clear leaves choosing
    await page.getByTestId('web-you').click();
    await expect(chosen.getByTestId('path-step-title')).toHaveCount(0);
    await page.getByTestId('paths-chosen-clear').click();
    await expect(page.getByTestId('paths-chosen')).toHaveCount(0);
    await page.getByTestId('paths-choose-start-button').click();
    await expect(page.getByTestId('paths-chosen-hint')).toHaveText(/Pick a first move/);
  });

  test('full screen covers the page, keeps focus inside and leaves by button, Escape or back', async ({
    page
  }) => {
    // See routes smooth-scrolls to them for up to a second, and a Choose click aimed at the moving
    // button misses about 1 run in 15 in Firefox (30 Dec 2026); reduced motion makes it a jump
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await openWeb(page);
    const full = page.getByTestId('web-full');
    const dialog = page.getByRole('dialog', { name: 'Your paths, full screen' });
    await full.click();
    await expect(dialog).toBeVisible();
    await expect(full).toBeFocused();
    await expect(full).toHaveAttribute('aria-pressed', 'true');
    for (let n = 0; n < 25; n += 1) {
      await page.keyboard.press('Tab');
      expect(await dialog.evaluate((el) => el.contains(document.activeElement))).toBe(true);
    }
    await page.keyboard.press('Escape');
    await expect(dialog).toHaveCount(0);
    await expect(full).toBeFocused();

    // a click on empty canvas keeps focus in the layer: Tab stays inside, Escape still leaves
    await full.click();
    await page.locator('.vue-flow__pane').click({ position: { x: 8, y: 8 } });
    expect(await dialog.evaluate((el) => el.contains(document.activeElement))).toBe(true);
    await page.keyboard.press('Tab');
    expect(await dialog.evaluate((el) => el.contains(document.activeElement))).toBe(true);
    await page.locator('.vue-flow__pane').click({ position: { x: 8, y: 8 } });
    await page.keyboard.press('Escape');
    await expect(dialog).toHaveCount(0);

    await full.click();
    await expect(dialog).toBeVisible();
    await page.goBack();
    await expect(dialog).toHaveCount(0);
    await expect(page).toHaveURL(/\/account\/paths$/);
    await expect(page.getByTestId('web-node').first()).toBeVisible();

    // a tapped job in full screen: the bar, then its routes on the page
    await full.click();
    await node(page, '2:1131').click();
    await expect(page.getByTestId('web-bar')).toHaveText(/2 routes through Financial manager/);
    await page.getByTestId('web-see-routes').click();
    await expect(dialog).toHaveCount(0);
    await expect(page.getByTestId('paths-selected')).toBeInViewport();
    // choosing in full screen: the hint and the buttons in the bar
    await page.getByTestId('paths-selected-choose').click();
    await full.click();
    await expect(page.getByTestId('web-bar')).toHaveText(/or tap Done/);
    await page.getByTestId('web-done').click();
    await expect(page.getByTestId('web-done')).toBeDisabled();
    // Done disabled itself and dropped focus, but Tab stays in the layer and Escape still leaves
    await page.keyboard.press('Tab');
    expect(await dialog.evaluate((el) => el.contains(document.activeElement))).toBe(true);
    await page.keyboard.press('Escape');
    await expect(dialog).toHaveCount(0);
    await expect(page.getByTestId('paths-chosen-status')).toHaveText(/Done/);
  });

  test('a plain scroll over the web scrolls the page; Ctrl+scroll zooms only the web', async ({
    page
  }) => {
    await openWeb(page);
    const box = (await page.getByTestId('web-box').boundingBox())!;
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    const zoom = await webZoom(page);
    const before = await page.evaluate(() => window.scrollY);
    await page.mouse.wheel(0, 300);
    await expect.poll(() => page.evaluate(() => window.scrollY)).toBeGreaterThan(before);
    expect(await webZoom(page)).toBeCloseTo(zoom);

    // Ctrl+scroll and a trackpad pinch (a wheel event with ctrlKey): the web zooms, and the event
    // is cancelled so the browser doesn't zoom the page too; a plain wheel event is left alone
    const scrolled = await page.evaluate(() => window.scrollY);
    const cancelled = await page.locator('.vue-flow__pane').evaluate((pane) => {
      const r = pane.getBoundingClientRect();
      const wheel = (ctrlKey: boolean): boolean => {
        const event = new WheelEvent('wheel', {
          deltaY: -200,
          ctrlKey,
          clientX: r.x + r.width / 2,
          clientY: r.y + r.height / 2,
          bubbles: true,
          cancelable: true
        });
        pane.dispatchEvent(event);
        return event.defaultPrevented;
      };
      return { plain: wheel(false), ctrl: wheel(true) };
    });
    expect(cancelled).toEqual({ plain: false, ctrl: true });
    await expect.poll(() => webZoom(page)).toBeGreaterThan(zoom);
    expect(await page.evaluate(() => window.scrollY)).toBe(scrolled);
  });

  test('Tab brings a box out of view into view; tapping a box at the edge leaves the web still', async ({
    page
  }) => {
    // the pans are instant, so each check sees where the web ends up
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await openWeb(page);
    for (let n = 0; n < 3; n += 1) {
      await page.getByTestId('web-zoom-in').click();
    }
    const transform = (): Promise<string> =>
      page
        .locator('.vue-flow__transformationpane')
        .evaluate((el) => getComputedStyle(el).transform);
    // zoomed in, some boxes are cut off by the web's edge or out of it altogether
    const boxes = await page.getByTestId('web-box').evaluate((web) => {
      const r = web.getBoundingClientRect();
      const edge: { id: string; x: number; y: number }[] = [];
      const away: string[] = [];
      for (const el of web.querySelectorAll<HTMLElement>('[data-testid="web-node"]')) {
        const b = el.getBoundingClientRect();
        const [left, right] = [Math.max(b.left, r.left), Math.min(b.right, r.right)];
        const [top, bottom] = [Math.max(b.top, r.top), Math.min(b.bottom, r.bottom)];
        const whole =
          b.left >= r.left && b.right <= r.right && b.top >= r.top && b.bottom <= r.bottom;
        if (!whole) {
          away.push(el.dataset.nodeId!);
        }
        if (right <= left || bottom <= top) {
          continue;
        }
        const [x, y] = [(left + right) / 2, (top + bottom) / 2];
        // a cut-off box whose visible part takes the tap (not the zoom buttons over it)
        if (!whole && right - left > 20 && bottom - top > 20) {
          if (document.elementFromPoint(x, y)?.closest('[data-testid="web-node"]') === el) {
            edge.push({ id: el.dataset.nodeId!, x: x - b.left, y: y - b.top });
          }
        }
      }
      return { edge, away };
    });
    expect(boxes.edge.length).toBeGreaterThan(0);
    expect(boxes.away.length).toBeGreaterThan(1);

    // a tap focuses the box, but the web doesn't slide away under the visitor's next tap
    const [cut] = boxes.edge;
    const before = await transform();
    await node(page, cut!.id).click({ position: { x: cut!.x, y: cut!.y } });
    await expect(node(page, cut!.id)).toBeFocused();
    await page.waitForTimeout(300);
    expect(await transform()).toBe(before);

    // Tab to another box that isn't wholly in view: it comes to the middle
    const target = node(
      page,
      boxes.away.find((id) => id !== cut!.id)!
    );
    for (
      let n = 0;
      n < 60 && !(await target.evaluate((el) => el === document.activeElement));
      n += 1
    ) {
      await page.keyboard.press('Tab');
    }
    await expect(target).toBeFocused();
    await expect(target).toBeInViewport({ ratio: 1 });
  });
});

test.describe('the web on a phone', () => {
  test.use({ viewport: { width: 390, height: 844 } });

  test('runs down by default, readable, in a box the page scrolls past, and remembers across', async ({
    page
  }) => {
    await openWeb(page);
    await expect(page.getByTestId('web-direction-down')).toHaveAttribute('aria-pressed', 'true');
    // opens at 60% or more, with You now in view once the web is (the menu button and the
    // breadcrumbs sit above it, openspec account-navigation)
    expect(await webZoom(page)).toBeGreaterThanOrEqual(0.6);
    await page.getByTestId('web-box').scrollIntoViewIfNeeded();
    await expect(page.getByTestId('web-you')).toBeInViewport();
    // the box is shorter than the screen, so the page scrolls past it
    const box = (await page.getByTestId('web-box').boundingBox())!;
    expect(box.height).toBeLessThanOrEqual(844 * 0.66);
    const scrollable = await page.evaluate(
      () => document.documentElement.scrollHeight > window.innerHeight
    );
    expect(scrollable).toBe(true);
    // down: move 2 sits below move 1
    const m1 = (await node(page, '1:2421').boundingBox())!;
    const m2 = (await node(page, '2:1131').boundingBox())!;
    expect(m2.y).toBeGreaterThan(m1.y);

    await page.getByTestId('web-direction-across').click();
    await expect(page.getByTestId('web-direction-across')).toHaveAttribute('aria-pressed', 'true');
    await expect
      .poll(async () => (await node(page, '2:1131').boundingBox())!.x)
      .toBeGreaterThan((await node(page, '1:2421').boundingBox())!.x);
    await page.reload();
    await expect(page.getByTestId('web-direction-across')).toHaveAttribute('aria-pressed', 'true');
  });

  test('the longest real UK and US titles and groups fit their boxes', async ({ page }) => {
    const UK_LONGEST = 'Chartered architectural technologists, planning officers and consultants';
    const US_LONGEST =
      'First-Line Supervisors of Transportation and Material Moving Workers, Except Aircraft Cargo Handling Supervisors';
    const ready = webPaths();
    if (ready.status !== 'ready') {
      throw new Error('expected ready');
    }
    ready.paths[3] = pathView('possible', 0.18, 95000, [[UK_LONGEST, '2452', UK_LONGEST, 61200]]);
    ready.paths[4] = pathView('possible', 0.14, 95000, [
      [US_LONGEST, '53-1047', US_LONGEST, 64000]
    ]);
    await openWeb(page, ready);
    for (const direction of ['down', 'across'] as const) {
      await page.getByTestId(`web-direction-${direction}`).click();
      await expect(node(page, '1:53-1047')).toHaveAttribute('aria-label', new RegExp(US_LONGEST));
      // nothing spills out of a box, and the title and group each stop at two lines
      const overflow = await page.getByTestId('web-node').evaluateAll((boxes) =>
        boxes.flatMap((box) => {
          const outer = box.getBoundingClientRect();
          const faults: string[] = [];
          if (box.scrollHeight > box.clientHeight + 1 || box.scrollWidth > box.clientWidth + 1) {
            faults.push(`box: ${box.textContent}`);
          }
          for (const part of box.children) {
            const r = part.getBoundingClientRect();
            if (r.bottom > outer.bottom + 1 || r.right > outer.right + 1) {
              faults.push(`spills: ${part.textContent}`);
            }
            const lineHeight = parseFloat(getComputedStyle(part).lineHeight);
            if (part.classList.contains('line-clamp-2') && r.height > 2 * lineHeight + 1) {
              faults.push(`more than two lines: ${part.textContent}`);
            }
          }
          return faults;
        })
      );
      expect(overflow).toEqual([]);
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
        390
      );
    }
  });
});

test('the privacy policy lists the remembered web and list choices', async ({ page }) => {
  await blockAnalytics(page);
  await page.goto('/privacy-policy');
  await expect(page.getByTestId('privacy-cookies-4-accounts')).toHaveText(
    /web or a list.*down or across.*not used for tracking/
  );
  await expect(page.getByTestId('privacy-cookies-4')).toHaveCount(0);
});
