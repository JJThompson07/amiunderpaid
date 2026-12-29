import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import { navigateClientSide } from './support/navigate';

// Analytics wait for consent (CODE_STANDARDS §9.8, codebase audit C2, 2026-12-03): no Google tag,
// no Google Analytics request and no visit count before the banner is answered, or after Decline.
// Every such request is answered here with an empty response and recorded, never passed through,
// and the test never clicks Accept (CODE_STANDARDS §10: CI runs against the live GA property).

const TRACKING = /googletagmanager\.com|google-analytics\.com|\/api\/analytics\/session/;

const recordTracking = async (page: Page): Promise<string[]> => {
  const seen: string[] = [];
  await page.route(TRACKING, (route) => {
    seen.push(route.request().url());
    return route.fulfill({ status: 204, body: '' });
  });
  return seen;
};

// the session count waits 2s after mount; give it the chance to fire
const SESSION_WAIT_MS = 2500;

test.describe('Analytics consent', () => {
  for (const [site, start, next] of [
    ['amiunderpaid', '/', '/how-it-works'],
    ['benchmarkmyrole', '/signup', '/login']
  ] as const) {
    test(`${site}: nothing is tracked before the banner is answered`, async ({ page }) => {
      const seen = await recordTracking(page);
      await page.goto(start);
      await expect(page.getByRole('button', { name: 'Decline' })).toBeVisible();
      await navigateClientSide(page, next);
      await navigateClientSide(page, start);
      await page.waitForTimeout(SESSION_WAIT_MS);
      expect(seen).toEqual([]);
    });

    test(`${site}: nothing is tracked after Decline`, async ({ page }) => {
      const seen = await recordTracking(page);
      await page.goto(start);
      await page.getByRole('button', { name: 'Decline' }).click();
      await expect(page.getByRole('button', { name: 'Decline' })).toBeHidden();
      await navigateClientSide(page, next);
      await page.reload();
      await navigateClientSide(page, start);
      await page.waitForTimeout(SESSION_WAIT_MS);
      expect(seen).toEqual([]);
    });
  }
});
