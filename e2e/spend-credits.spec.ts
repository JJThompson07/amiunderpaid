import { expect, test } from '@playwright/test';
import type { Locator, Page } from '@playwright/test';
import {
  CHECKOUT_ADDED_TIMEOUT,
  ledgerEntry,
  mockAll,
  savedCv,
  signInTo,
  WELCOME_ENTRY
} from './support/consumerCv';
import type { MockSavedCv } from './support/consumerCv';
import { expectNoSideScroll } from './support/layout';

// 5b (openspec spend-credits, task 6.3): paid CV reads, the default depth, not enough credits with
// a Top up that comes back to the CV, a failed read that takes nothing, spends in History and the
// AI depth setting. Every Firebase, analytics and /api/account/** call is mocked
// (e2e/support/consumerCv.ts), the reads priced and spent with the server's own shared rules;
// nothing reaches Stripe or the AI. The cookie banner is declined and GA/GTM aborted there.

const DESKTOP = { width: 1280, height: 900 };
const PHONE = { width: 390, height: 844 };
const FREE_USED = { freeCvReadUsedAt: '2026-12-17T10:00:00.000Z', freeCvReadDepth: 'base' };

const READ_BEFORE = {
  data: {
    summary: '[Candidate] is a chartered accountant.',
    roles: [],
    careerBreaks: [],
    skills: ['Refinancing'],
    education: [],
    certifications: [],
    projects: [],
    languages: []
  },
  depth: 'base',
  readAt: '2026-12-17T10:00:00.000Z'
};

const CVS = (): MockSavedCv[] => [
  savedCv('cv-new', 'Sam Taylor CV, June 2026', 18, { inUse: true }),
  savedCv('cv-read', 'Older CV', 17, { read: READ_BEFORE })
];

// the welcome 10 and a £5 bundle bought on 20 Dec
const WELCOME_AND_BUNDLE = [
  WELCOME_ENTRY,
  ledgerEntry('purchase_cs_a', 'purchase', 30, 40, '2026-12-20T10:00:00.000Z', {
    bundleId: 'bundle_30',
    currency: 'GBP',
    priceMinor: 500
  })
];

const viewer = (page: Page): Locator => page.getByTestId('saved-cvs-viewer');

test.use({ viewport: DESKTOP });

test.describe('a paid CV read', () => {
  test('a never-read CV costs credits by depth, from the free ones first', async ({ page }) => {
    const mocked = await mockAll(page, {
      cvs: CVS(),
      profile: FREE_USED,
      credits: { entries: WELCOME_AND_BUNDLE }
    });
    await signInTo(page, '/account/cvs?cv=cv-new');
    const detail = viewer(page);
    await expect(detail.getByTestId('cv-depth-cost-base')).toHaveText('1 credit');
    await expect(detail.getByTestId('cv-depth-cost-deeper')).toHaveText('2 credits');
    await expect(detail.getByTestId('cv-depth-cost-deepest')).toHaveText('3 credits');
    await expect(detail.getByTestId('cv-read-balance')).toHaveText('You have 40 credits');
    // nothing is picked without a default, and nothing can be sent yet
    await expect(detail.getByTestId('cv-read-submit')).toBeDisabled();
    await detail.getByTestId('cv-depth-deeper').check();
    await expect(detail.getByTestId('cv-read-submit')).toHaveText('Read with AI · 2 credits');
    await detail.getByTestId('cv-read-submit').click();

    await expect(detail.getByTestId('cv-read-result')).toContainText('Finance Director');
    await expect(page.getByTestId('header-credits-balance')).toHaveText('38');
    expect(mocked.find(({ call }) => call === 'POST /api/account/cv/read')?.body).toEqual({
      cvId: 'cv-new',
      depth: 'deeper',
      expectedCost: 2
    });

    // History shows the spend, and the £5 bundle is still refundable: the 2 came from the welcome
    await page.goto('/account/credits');
    const history = page.getByTestId('credits-history-entry');
    await expect(history.first()).toContainText('CV read · Deeper');
    await expect(history.first()).toContainText('Sam Taylor CV, June 2026');
    await expect(history.first().getByTestId('credits-history-amount')).toHaveText('−2');
    await expect(history.nth(1)).toContainText('Refundable until');
  });

  test('an already-read CV can be read again', async ({ page }) => {
    await mockAll(page, { cvs: CVS(), profile: FREE_USED, credits: { entries: [WELCOME_ENTRY] } });
    await signInTo(page, '/account/cvs?cv=cv-read');
    const detail = viewer(page);
    await expect(detail.getByTestId('cv-read-result')).toBeVisible();
    await expect(detail.getByTestId('saved-cv-reread-title')).toHaveText('Read it again with AI?');
    await detail.getByTestId('cv-depth-base').check();
    await detail.getByTestId('cv-read-submit').click();
    await expect(page.getByTestId('header-credits-balance')).toHaveText('9');
    await expect(page.getByTestId('saved-cv-meta')).toContainText('Base');
  });

  test('shows the prices saved on the admin page, and a change while the page is open takes nothing', async ({
    page
  }) => {
    const mocked = await mockAll(page, {
      cvs: CVS(),
      profile: FREE_USED,
      credits: {
        entries: [WELCOME_ENTRY],
        toolCosts: { cv_reread: { base: 1, deeper: 3, deepest: 4 } }
      }
    });
    await signInTo(page, '/account/cvs?cv=cv-new');
    const detail = viewer(page);
    await expect(detail.getByTestId('cv-depth-cost-deeper')).toHaveText('3 credits');
    await expect(detail.getByTestId('cv-depth-cost-deepest')).toHaveText('4 credits');

    // a new price starts at midnight while the page is open
    mocked.toolCosts = { ...mocked.toolCosts, cv_reread: { base: 1, deeper: 5, deepest: 6 } };
    await detail.getByTestId('cv-depth-deeper').check();
    await detail.getByTestId('cv-read-submit').click();
    await expect(page.getByTestId('saved-cvs-error')).toContainText(
      "The price has changed. It's now 5 credits."
    );
    // the panel shows the new prices, and nothing was taken
    await expect(detail.getByTestId('cv-depth-cost-deeper')).toHaveText('5 credits');
    await expect(detail.getByTestId('cv-read-submit')).toHaveText('Read with AI · 5 credits');
    expect(mocked.credits.some(({ kind }) => kind === 'spend')).toBe(false);

    // the next press pays the price it shows
    await detail.getByTestId('cv-read-submit').click();
    await expect(detail.getByTestId('cv-read-result')).toBeVisible();
    await expect(page.getByTestId('header-credits-balance')).toHaveText('5');
  });

  test('a failed read takes nothing and offers Try again', async ({ page }) => {
    const mocked = await mockAll(page, {
      cvs: CVS(),
      profile: FREE_USED,
      credits: { entries: [WELCOME_ENTRY] },
      read: (route) =>
        route.fulfill({
          status: 503,
          json: {
            statusCode: 503,
            statusMessage: 'CV reading is temporarily unavailable.',
            data: { reason: 'ai-unavailable' }
          }
        })
    });
    await signInTo(page, '/account/cvs?cv=cv-new');
    const detail = viewer(page);
    await detail.getByTestId('cv-depth-deeper').check();
    await detail.getByTestId('cv-read-submit').click();
    await expect(detail.getByTestId('cv-read-failed-paid')).toHaveText(
      "We couldn't read your CV just now. No credits were taken."
    );
    await expect(detail.getByTestId('cv-read-submit')).toHaveText('Try again');
    await expect(detail.getByTestId('cv-read-balance')).toHaveText('You have 10 credits');
    expect(mocked.credits.some(({ kind }) => kind === 'spend')).toBe(false);
  });

  test('a read refused as short after a failed one drops the failure note', async ({ page }) => {
    let attempts = 0;
    await mockAll(page, {
      cvs: CVS(),
      profile: FREE_USED,
      credits: { entries: [WELCOME_ENTRY] },
      read: (route) => {
        attempts++;
        return route.fulfill(
          attempts === 1
            ? {
                status: 503,
                json: {
                  statusCode: 503,
                  statusMessage: 'CV reading is temporarily unavailable.',
                  data: { reason: 'ai-unavailable' }
                }
              }
            : {
                status: 402,
                json: {
                  statusCode: 402,
                  statusMessage: 'Not enough credits.',
                  data: { reason: 'insufficient-credits' }
                }
              }
        );
      }
    });
    await signInTo(page, '/account/cvs?cv=cv-new');
    const detail = viewer(page);
    await detail.getByTestId('cv-depth-base').check();
    await detail.getByTestId('cv-read-submit').click();
    await expect(detail.getByTestId('cv-read-failed-paid')).toBeVisible();
    await detail.getByTestId('cv-read-submit').click();
    await expect(detail.getByTestId('cv-read-failed-paid')).toHaveCount(0);
    await expect(detail.getByTestId('cv-read-submit')).toHaveText('Read with AI · 1 credit');
  });

  test('the first read stays free, with no prices, and can set the default', async ({ page }) => {
    const mocked = await mockAll(page, { cvs: CVS(), credits: { entries: [WELCOME_ENTRY] } });
    await signInTo(page, '/account/cvs?cv=cv-new');
    const detail = viewer(page);
    await expect(detail.getByTestId('cv-read-free')).toBeVisible();
    await expect(detail.getByTestId('cv-depth-cost-base')).toHaveCount(0);
    await expect(detail.getByTestId('cv-read-make-default')).toHaveCount(0);
    await detail.getByTestId('cv-depth-deepest').check();
    await detail.getByTestId('cv-read-make-default').locator('input').check();
    await expect(detail.getByTestId('cv-read-submit')).toHaveText('Read my CV');
    await detail.getByTestId('cv-read-submit').click();
    await expect(detail.getByTestId('cv-read-result')).toBeVisible();
    expect(mocked.account.defaultAiDepth).toBe('deepest');
    expect(mocked.credits.some(({ kind }) => kind === 'spend')).toBe(false);
  });
});

test.describe('the default depth', () => {
  test('"Make this my default" sets it, and the next read picks it with its tag', async ({
    page
  }) => {
    const mocked = await mockAll(page, {
      cvs: CVS(),
      profile: FREE_USED,
      credits: { entries: WELCOME_AND_BUNDLE }
    });
    await signInTo(page, '/account/cvs?cv=cv-new');
    const detail = viewer(page);
    await detail.getByTestId('cv-depth-deeper').check();
    await detail.getByTestId('cv-read-make-default').locator('input').check();
    await detail.getByTestId('cv-read-submit').click();
    await expect(detail.getByTestId('cv-read-result')).toBeVisible();
    expect(mocked.find(({ call }) => call === 'POST /api/account/cv/read')?.body).toEqual({
      cvId: 'cv-new',
      depth: 'deeper',
      makeDefault: true,
      expectedCost: 2
    });

    await page.getByTestId('saved-cv-row').nth(1).click();
    await expect(detail.getByTestId('cv-depth-deeper')).toBeChecked();
    await expect(detail.getByTestId('cv-depth-default-deeper')).toHaveText('Your default');
    await expect(detail.getByTestId('cv-read-make-default')).toHaveCount(0);
    await detail.getByTestId('cv-depth-base').check();
    await expect(detail.getByTestId('cv-read-make-default')).toBeVisible();
  });

  test('settings sets the default and puts it back to "Ask me each time"', async ({ page }) => {
    const mocked = await mockAll(page, { profile: FREE_USED });
    await signInTo(page, '/account/settings#ai-depth');
    const section = page.getByTestId('settings-ai-depth');
    await expect(section).toContainText('The depth we pick for you on every AI step.');
    // a link straight to the section scrolls there, though it mounts after the profile loads
    await expect(section).toBeInViewport();
    await expect(section.getByTestId('settings-ai-depth-ask')).toBeChecked();
    await section.getByTestId('settings-ai-depth-deepest').check();
    await expect.poll(() => mocked.account.defaultAiDepth).toBe('deepest');
    await section.getByTestId('settings-ai-depth-ask').check();
    await expect.poll(() => mocked.account.defaultAiDepth).toBeNull();
    await expect(section.getByTestId('settings-ai-depth-tools')).toHaveAttribute(
      'href',
      '/account/credits#tools'
    );
  });
});

test.describe('not enough credits', () => {
  for (const viewport of [DESKTOP, PHONE]) {
    test(`Top up comes back to the CV with the depth still picked at ${viewport.width}px`, async ({
      page
    }) => {
      await page.setViewportSize(viewport);
      // spent down to 1: the welcome 10 less 9 in earlier reads
      const mocked = await mockAll(page, {
        cvs: CVS(),
        profile: FREE_USED,
        credits: {
          entries: [WELCOME_ENTRY, ledgerEntry('spend_0', 'spend', -9, 1, '2026-12-18T10:00:00Z')]
        }
      });
      await signInTo(page, '/account/cvs?cv=cv-new');
      const detail = viewport === DESKTOP ? viewer(page) : page.locator('[data-cv-id="cv-new"]');
      await detail.getByTestId('cv-depth-deepest').check();
      await expect(detail.getByTestId('cv-read-short')).toContainText(
        'You need 3 credits, you have 1.'
      );
      await expect(detail.getByTestId('cv-read-submit')).toBeDisabled();
      // a depth they can afford stays open
      await detail.getByTestId('cv-depth-base').check();
      await expect(detail.getByTestId('cv-read-short')).toHaveCount(0);
      await expect(detail.getByTestId('cv-read-submit')).toBeEnabled();
      await detail.getByTestId('cv-depth-deepest').check();
      await expectNoSideScroll(page);

      await detail.getByTestId('cv-read-top-up').click();
      await expect(page).toHaveURL(/\/account\/credits\?returnTo=/);
      await page.getByTestId('credits-consent').check();
      await page.getByTestId('credits-buy-bundle_100').click();

      // the note shows once the page has read the address, after its profile and CVs load; only
      // then does it take toppedUp and depth out, so check the address after the note
      const back = viewport === DESKTOP ? viewer(page) : page.locator('[data-cv-id="cv-new"]');
      await expect(back.getByTestId('cv-read-topped-up')).toHaveText(
        '100 credits added. You can read your CV now.',
        { timeout: CHECKOUT_ADDED_TIMEOUT }
      );
      await expect(page).toHaveURL(/\/account\/cvs\?cv=cv-new$/);
      await expect(back.getByTestId('cv-depth-deepest')).toBeChecked();
      await expect(back.getByTestId('cv-read-submit')).toHaveText('Read with AI · 3 credits');
      expect(
        mocked.find(({ call }) => call === 'POST /api/account/credits/checkout')?.body
      ).toMatchObject({ returnTo: '/account/cvs?cv=cv-new&depth=deepest' });
      await expectNoSideScroll(page);

      // a refresh doesn't say it again
      await page.reload();
      await expect(page.getByTestId('cv-read-topped-up')).toHaveCount(0);
    });
  }
});
