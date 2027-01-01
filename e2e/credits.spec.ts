import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import {
  CHECKOUT_ADDED_TIMEOUT,
  CHECKOUT_SESSION_ID,
  ledgerEntry,
  mockAll,
  signInTo,
  WELCOME_ENTRY
} from './support/consumerCv';

// 5a (openspec credits, task 7): the header pill, /account/credits and the delete warning. Every
// Firebase, analytics and /api/account/** call is mocked (e2e/support/consumerCv.ts), the credits
// with the shared gauge and history rules; checkout never reaches Stripe, it "returns" straight
// to the page. The cookie banner is declined and GA/GTM aborted there.

const DESKTOP = { width: 1280, height: 900 };
const PHONE = { width: 390, height: 844 };

test.use({ viewport: DESKTOP });

// The checkout return asks 15 times, 1.5s apart, each ask waiting on a real (mocked) request
// before it sets the next timer. One 22.5s jump of the fake clock can end before a slow CI
// machine has answered them all (seen on PR #229), so move it on an ask at a time until the
// page says the credits are taking longer than usual.
const untilSlow = async (page: Page): Promise<void> => {
  const slow = page.getByTestId('credits-checkout-slow');
  // retried every 50ms, not toPass's default back-off up to 1s: the 15 asks took about 20s that way
  await expect(async () => {
    await page.clock.runFor(1500);
    await expect(slow).toBeVisible({ timeout: 100 });
  }).toPass({ intervals: [50], timeout: 30_000 });
};

// bought 100 on top of the welcome 10, then spent down to 6 by a later tool
const RUNNING_LOW = [
  WELCOME_ENTRY,
  ledgerEntry('purchase_cs_old', 'purchase', 100, 110, '2026-12-16T10:00:00.000Z', {
    bundleId: 'bundle_100',
    currency: 'GBP',
    priceMinor: 1000,
    remainingCredits: 0
  }),
  ledgerEntry('spend_1', 'spend', -104, 6, '2026-12-17T10:00:00.000Z')
];

test.describe('the credits page', () => {
  for (const viewport of [DESKTOP, PHONE]) {
    test(`shows a new user's welcome credits, the bundles and costs at ${viewport.width}px`, async ({
      page
    }) => {
      await page.setViewportSize(viewport);
      await mockAll(page);
      await signInTo(page, '/account/credits');

      const gauge = page.getByTestId('credits-gauge');
      await expect(gauge.getByTestId('credits-balance')).toHaveText('10');
      await expect(gauge.getByTestId('credits-gauge-note')).toHaveText(
        'Your 10 free welcome credits.'
      );
      // an untouched welcome grant isn't "running low"
      await expect(page.getByTestId('credits-low')).toHaveCount(0);

      await expect(page.getByTestId('credits-bundle-bundle_100')).toContainText(
        '40% less per credit'
      );
      // Buy waits for the tickbox
      await expect(page.getByTestId('credits-buy-bundle_30')).toBeDisabled();
      await page.getByTestId('credits-consent').check();
      await expect(page.getByTestId('credits-buy-bundle_30')).toBeEnabled();

      // depth-priced tools change with the depth; Define Your Path's unlock is one credit on every
      // tab (openspec paths-unlock), a path plan 2 to 4 by its moves (paths-dive-length), and a
      // detailed comparison of two paths one credit on every tab (paths-compare)
      const costs = page.getByTestId('credits-tool-cost');
      await expect(costs).toHaveText([
        '1 credit',
        '1 credit',
        '2–4 credits',
        '1 credit',
        '1 credit',
        '3 credits',
        '3 credits',
        '10 credits'
      ]);
      await page.getByTestId('credits-depth-deeper').click();
      await expect(costs).toHaveText([
        '2 credits',
        '1 credit',
        '2–4 credits',
        '1 credit',
        '2 credits',
        '4 credits',
        '4 credits',
        '12 credits'
      ]);
      await page.getByTestId('credits-depth-deepest').click();
      await expect(costs).toHaveText([
        '3 credits',
        '1 credit',
        '2–4 credits',
        '1 credit',
        '3 credits',
        '5 credits',
        '5 credits',
        '15 credits'
      ]);
      await expect(page.getByTestId('credits-tool-climb_interview_prep')).toContainText(
        'interview prep'
      );
      await expect(page.getByTestId('credits-tool-cv_reread')).not.toContainText('Coming soon');
      await expect(page.getByTestId('credits-tool-define_your_path')).not.toContainText(
        'Coming soon'
      );
      await expect(page.getByTestId('credits-tool-define_your_path_dive')).not.toContainText(
        'Coming soon'
      );
      await expect(page.getByTestId('credits-tools').getByText('Coming soon')).toHaveCount(4);
      await expect(page.getByTestId('credits-depth-note')).toHaveText(
        'Our strongest AI, for when it really matters.'
      );

      await expect(page.getByTestId('credits-history-entry')).toHaveText([/Welcome credits/]);

      // the gauge sits beside the bundles on a wide screen and above them on a phone
      const gaugeBox = (await gauge.boundingBox())!;
      const buyBox = (await page.getByTestId('credits-buy').boundingBox())!;
      if (viewport.width >= 900) {
        expect(buyBox.x).toBeGreaterThan(gaugeBox.x + gaugeBox.width - 1);
      } else {
        expect(buyBox.y).toBeGreaterThan(gaugeBox.y + gaugeBox.height - 1);
        // nothing runs off the side
        expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
          viewport.width
        );
      }
    });
  }

  test('lists the prices saved on the admin page, and never the free CV score read', async ({
    page
  }) => {
    await mockAll(page, {
      credits: {
        toolCosts: {
          cv_reread: { base: 2, deeper: 3, deepest: 4 },
          define_your_path: 2
        }
      }
    });
    await signInTo(page, '/account/credits');
    await expect(
      page.getByTestId('credits-tool-cv_reread').getByTestId('credits-tool-cost')
    ).toHaveText('2 credits');
    await expect(
      page.getByTestId('credits-tool-define_your_path').getByTestId('credits-tool-cost')
    ).toHaveText('2 credits');
    await page.getByTestId('credits-depth-deepest').click();
    await expect(
      page.getByTestId('credits-tool-cv_reread').getByTestId('credits-tool-cost')
    ).toHaveText('4 credits');
    await expect(page.getByTestId('credits-tool-cv_score')).toHaveCount(0);
  });

  test('buys a bundle and waits for the credits to arrive', async ({ page }) => {
    const calls = await mockAll(page, { credits: { fulfilAfter: 2 } });
    await signInTo(page, '/account/credits');

    await page.getByTestId('credits-consent').check();
    await page.getByTestId('credits-buy-bundle_100').click();

    await expect(page).toHaveURL(
      new RegExp(`/account/credits\\?checkout=success&session_id=${CHECKOUT_SESSION_ID}$`)
    );
    await expect(page.getByTestId('credits-checkout-adding')).toBeVisible();
    await expect(page.getByTestId('credits-checkout-added')).toHaveText(
      "100 credits added. We've emailed your receipt.",
      { timeout: CHECKOUT_ADDED_TIMEOUT }
    );
    await expect(page.getByTestId('credits-balance')).toHaveText('110');
    await expect(page.getByTestId('credits-gauge-note')).toContainText(
      'Full since your last top-up'
    );
    await expect(page.getByTestId('credits-history-entry').first()).toContainText(
      'Bought 100 credits · £10'
    );
    await expect(page.getByTestId('credits-history-entry').first()).toContainText(
      'Refundable until'
    );
    await expect(page.getByTestId('header-credits-balance')).toHaveText('110');

    const checkout = calls.find(({ call }) => call === 'POST /api/account/credits/checkout');
    expect(checkout?.body).toEqual({ bundleId: 'bundle_100', consentAccepted: true });
  });

  test('says so when the credits take longer than usual, and checks again', async ({ page }) => {
    await page.clock.install();
    await mockAll(page, { credits: { fulfilAfter: 100 } });
    await signInTo(page, '/account/credits');
    await page.getByTestId('credits-consent').check();
    await page.getByTestId('credits-buy-bundle_30').click();
    await expect(page.getByTestId('credits-checkout-adding')).toBeVisible();

    // 15 asks, 1.5s apart
    await untilSlow(page);
    await page.getByTestId('credits-checkout-check-again').click();
    await expect(page.getByTestId('credits-checkout-adding')).toBeVisible();
  });

  test('stops asking once the page is left, even mid-request', async ({ page }) => {
    let release: () => void = () => undefined;
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    let polls = 0;
    await mockAll(page, {
      credits: {
        fulfilAfter: 100,
        read: async (route) => {
          if (new URL(route.request().url()).searchParams.has('sessionId')) {
            polls += 1;
            await held;
          }
          return false;
        }
      }
    });
    await signInTo(page, '/account/credits');
    await page.getByTestId('credits-consent').check();
    await page.getByTestId('credits-buy-bundle_30').click();
    await expect(page.getByTestId('credits-checkout-adding')).toBeVisible();

    // the breadcrumb's Account link, where the page's own back link was (account-navigation)
    await page.getByTestId('account-breadcrumb-0').click();
    await expect(page).toHaveURL(/\/account$/);
    const afterLeaving = polls;
    release();
    // well past the next 1.5s poll
    await page.waitForTimeout(4000);
    expect(polls).toBe(afterLeaving);
  });

  test('clears the load error when checking again after every ask failed', async ({ page }) => {
    await page.clock.install();
    let failing = true;
    let release: () => void = () => undefined;
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    await mockAll(page, {
      credits: {
        fulfilAfter: 100,
        read: async (route) => {
          if (failing) {
            return route.fulfill({ status: 503, json: { statusMessage: 'Unavailable.' } });
          }
          // the new round's first ask waits, so the page is checked while it's in flight
          await held;
          return false;
        }
      }
    });
    // straight back from checkout, with every read failing (the header pill's too)
    await signInTo(page, `/account/credits?checkout=success&session_id=${CHECKOUT_SESSION_ID}`);
    await untilSlow(page);
    await expect(page.getByTestId('credits-load-error')).toBeVisible();

    failing = false;
    await page.getByTestId('credits-checkout-check-again').click();
    await expect(page.getByTestId('credits-checkout-adding')).toBeVisible();
    await expect(page.getByTestId('credits-load-error')).toHaveCount(0);
    release();
  });

  test('notes a cancelled checkout', async ({ page }) => {
    await mockAll(page);
    await signInTo(page, '/account/credits?checkout=cancelled');
    await expect(page.getByTestId('credits-checkout-cancelled')).toBeVisible();
    await expect(page.getByTestId('credits-balance')).toHaveText('10');
  });

  test('warns when running low, on the page and the header pill', async ({ page }) => {
    await mockAll(page, { credits: { entries: RUNNING_LOW } });
    await signInTo(page, '/account/credits');

    await expect(page.getByTestId('credits-balance')).toHaveText('6');
    await expect(page.getByTestId('credits-gauge-note')).toHaveText(
      '6 of the 110 from your last top-up left.'
    );
    await expect(page.getByTestId('credits-low')).toContainText('Running low');
    await expect(page.getByTestId('header-credits')).toHaveClass(/ring-2/);
    // spent credits can't be refunded
    await expect(page.getByTestId('credits-history-entry').nth(1)).not.toContainText(
      'Refundable until'
    );
  });

  test('asks for verification before buying', async ({ page }) => {
    await mockAll(page, { verified: false });
    await signInTo(page, '/account/credits');
    await expect(page.getByTestId('credits-balance')).toHaveText('0');
    await expect(page.getByTestId('credits-verify')).toBeVisible();
    await expect(page.getByTestId('credits-consent')).toBeDisabled();
    await expect(page.getByTestId('credits-buy-bundle_30')).toBeDisabled();
  });

  test('offers another go when the balance fails to load', async ({ page }) => {
    let fail = true;
    await mockAll(page, {
      credits: {
        read: async (route) =>
          fail ? route.fulfill({ status: 503, json: { statusMessage: 'Unavailable.' } }) : false
      }
    });
    await signInTo(page, '/account/credits');
    await expect(page.getByTestId('credits-load-error')).toBeVisible();
    fail = false;
    await page.getByTestId('credits-load-error').getByRole('button').click();
    await expect(page.getByTestId('credits-balance')).toBeVisible();
  });
});

test.describe('around the account', () => {
  test('a signed-out visitor is sent to log in, and sees no pill', async ({ page }) => {
    await mockAll(page);
    await page.goto('/account/credits');
    await expect(page).toHaveURL(/\/account\/login\?redirect=(\/|%2F)account(\/|%2F)credits$/);
    await expect(page.getByTestId('header-log-in')).toBeVisible();
    await expect(page.getByTestId('header-credits')).toHaveCount(0);
  });

  test('the header pill shows the balance and opens the credits page', async ({ page }) => {
    await mockAll(page);
    await signInTo(page, '/account');
    const pill = page.getByTestId('header-credits');
    await expect(pill.getByTestId('header-credits-balance')).toHaveText('10');
    await expect(pill).not.toHaveClass(/ring-2/);
    await pill.click();
    await expect(page).toHaveURL(/\/account\/credits$/);
  });

  test('verifying on the saved CVs page shows the welcome credits in the pill', async ({
    page
  }) => {
    const mocks = await mockAll(page, { verified: false });
    await signInTo(page, '/account/cvs');
    await expect(page.getByTestId('header-credits-balance')).toHaveText('0');

    mocks.verified = true;
    await page.getByRole('button', { name: "I've verified my email" }).click();
    await expect(page.getByTestId('verify-email')).toHaveCount(0);
    await expect(page.getByTestId('header-credits-balance')).toHaveText('10');
  });

  test('deleting the account warns about remaining credits', async ({ page }) => {
    await mockAll(page);
    await signInTo(page, '/account/settings');
    await page.getByTestId('delete-account-open').click();
    await expect(page.getByTestId('delete-account-credits')).toHaveText(
      "You have 10 credits. Deleting your account removes them, and they can't be refunded."
    );
  });

  test('says nothing about credits when there are none', async ({ page }) => {
    await mockAll(page, { credits: { entries: [] } });
    await signInTo(page, '/account/settings');
    await page.getByTestId('delete-account-open').click();
    await expect(page.getByTestId('delete-account-modal')).toBeVisible();
    await expect(page.getByTestId('delete-account-credits')).toHaveCount(0);
  });
});
