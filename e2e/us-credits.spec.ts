import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import type { PROFILE } from './support/consumerCv';
import {
  CHECKOUT_ADDED_TIMEOUT,
  CHECKOUT_SESSION_ID,
  mockAll,
  signInTo
} from './support/consumerCv';
import { switchCreditsTaxOff, switchOff } from './support/usAccounts';

// openspec us-credits (10e): credits in dollars for people who live in the US, with US sales tax
// behind its own switch (off at launch). Every e2e build has the switch on; switchCreditsTaxOff
// shows the launch state. Every Firebase, analytics and /api/account/** call is mocked
// (e2e/support/consumerCv.ts): checkout never reaches Stripe, it "returns" straight to the page,
// and the tax a taxed checkout charges is the mock's. The cookie banner is answered with Decline
// and GA/GTM are aborted (CODE_STANDARDS §10).

const US = 'http://ami-us.localhost:3000';
const DESKTOP = { width: 1280, height: 900 };
const PHONE = { width: 390, height: 844 };

// Maya works and lives in California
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
  homeLocation: null,
  homeLocationGss: null,
  liveWhereYouWork: true,
  studentLoan: null,
  pensionPct: null,
  pensionMethod: null,
  filingStatus: 'single',
  retirement401kPct: 5
};

const buy = async (page: Page, bundleId: 'bundle_30' | 'bundle_100'): Promise<void> => {
  await page.getByTestId('credits-consent').check();
  await page.getByTestId(`credits-buy-${bundleId}`).click();
  await expect(page).toHaveURL(new RegExp(`checkout=success&session_id=${CHECKOUT_SESSION_ID}$`));
  await expect(page.getByTestId('credits-checkout-added')).toBeVisible({
    timeout: CHECKOUT_ADDED_TIMEOUT
  });
};

const noOverflow = async (page: Page, width: number): Promise<void> => {
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
    width
  );
};

test.describe('credits in dollars', () => {
  for (const viewport of [DESKTOP, PHONE]) {
    test.describe(`at ${viewport.width}px`, () => {
      test.use({ viewport });

      test('a US resident pays in dollars, with no sales tax while it is off', async ({ page }) => {
        await switchCreditsTaxOff(page);
        await mockAll(page, { profile: MAYA });
        await signInTo(page, '/account/credits', US);

        await expect(page.getByTestId('credits-price-bundle_30')).toHaveText('$6.99');
        await expect(page.getByTestId('credits-price-bundle_100')).toHaveText('$12.99');
        await expect(page.getByTestId('credits-bundle-bundle_100')).toContainText(
          '44% less per credit'
        );
        await expect(page.getByTestId('credits-buy-bundle_30')).toHaveText('Buy for $6.99');
        await expect(page.getByTestId('credits-buy')).not.toContainText('sales tax');
        await expect(page.getByTestId('credits-terms')).toContainText(
          "Prices include everything: there's nothing added at checkout."
        );
        await noOverflow(page, viewport.width);

        await buy(page, 'bundle_100');
        const bought = page.getByTestId('credits-history-entry').first();
        await expect(bought).toContainText('Bought 100 credits · $12.99');
        await expect(bought).not.toContainText('sales tax');

        await page.goto(`${US}/privacy-policy`);
        await expect(page.getByTestId('privacy-consumers-us-1')).toBeVisible();
        await expect(page.getByTestId('privacy-consumers-us-tax')).toHaveCount(0);
      });

      test('with sales tax on, it is said upfront and shown on the purchase', async ({ page }) => {
        await mockAll(page, { profile: MAYA, credits: { taxMinor: 58 } });
        await signInTo(page, '/account/credits', US);

        await expect(page.getByTestId('credits-price-bundle_30')).toContainText(
          '$6.99 + sales tax where it applies'
        );
        await expect(page.getByTestId('credits-price-bundle_100')).toContainText(
          '$12.99 + sales tax where it applies'
        );
        await expect(page.getByTestId('credits-terms')).toContainText(
          'Any sales tax is worked out and shown at checkout before you pay.'
        );
        await expect(page.getByTestId('credits-terms')).not.toContainText('Prices include');
        await noOverflow(page, viewport.width);

        await buy(page, 'bundle_30');
        const bought = page.getByTestId('credits-history-entry').first();
        await expect(bought).toContainText('Bought 30 credits · $7.57');
        await expect(bought).toContainText('$6.99 + $0.58 sales tax');

        await page.goto(`${US}/privacy-policy`);
        await expect(page.getByTestId('privacy-consumers-us-tax')).toContainText('ZIP code');
      });
    });
  }

  test('the currency follows where the user lives, not the site or where they work', async ({
    page
  }) => {
    // works in California, lives in the North West: pounds, and no US tax note, on the US site
    await mockAll(page, {
      profile: {
        ...MAYA,
        liveWhereYouWork: false,
        homeLocation: 'North West',
        homeLocationGss: 'E12000002'
      }
    });
    await signInTo(page, '/account/credits', US);
    await expect(page.getByTestId('credits-price-bundle_30')).toHaveText('£5');
    await expect(page.getByTestId('credits-price-bundle_100')).toHaveText('£10');
    await expect(page.getByTestId('credits-bundle-bundle_100')).toContainText(
      '40% less per credit'
    );
    await expect(page.getByTestId('credits-buy')).not.toContainText('sales tax');
  });

  test('someone working in the UK and living in the US pays in dollars', async ({ page }) => {
    await mockAll(page, {
      profile: { liveWhereYouWork: false, homeLocation: 'New York', homeLocationGss: 'US-NY' }
    });
    await signInTo(page, '/account/credits');
    await expect(page.getByTestId('credits-price-bundle_30')).toContainText('$6.99');
    await expect(page.getByTestId('credits-bundle-bundle_100')).toContainText(
      '44% less per credit'
    );
  });

  test('with US accounts off, everyone pays in pounds and the US passages are hidden', async ({
    page
  }) => {
    await switchOff(page, 'usAccountsEnabled');
    await mockAll(page, { profile: MAYA, usAccountsOff: true });
    await signInTo(page, '/account/credits', US);
    await expect(page.getByTestId('credits-price-bundle_30')).toHaveText('£5');
    await expect(page.getByTestId('credits-buy')).not.toContainText('sales tax');

    await page.goto(`${US}/privacy-policy`);
    await expect(page.getByTestId('privacy-consumers-11')).toBeVisible();
    await expect(page.getByTestId('privacy-consumers-us-1')).toHaveCount(0);
    await expect(page.getByTestId('privacy-consumers-us-tax')).toHaveCount(0);
  });
});
