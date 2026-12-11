import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';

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

// a client-side navigation, as a visitor clicking around would make
const navigate = async (page: Page, path: string): Promise<void> => {
  await page.waitForFunction(() => {
    const nuxtRoot = document.querySelector('#__nuxt');
    // @ts-expect-error -- __vue_app__ is Vue's internal hook, not a typed DOM property
    return Boolean(nuxtRoot?.__vue_app__?.config?.globalProperties?.$router);
  });
  await page.evaluate(async (target) => {
    const nuxtRoot = document.querySelector('#__nuxt');
    // @ts-expect-error -- __vue_app__ is Vue's internal hook, not a typed DOM property
    const router = nuxtRoot?.__vue_app__?.config?.globalProperties?.$router;
    await router.isReady();
    await router.push(target);
  }, path);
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
      await navigate(page, next);
      await navigate(page, start);
      await page.waitForTimeout(SESSION_WAIT_MS);
      expect(seen).toEqual([]);
    });

    test(`${site}: nothing is tracked after Decline`, async ({ page }) => {
      const seen = await recordTracking(page);
      await page.goto(start);
      await page.getByRole('button', { name: 'Decline' }).click();
      await expect(page.getByRole('button', { name: 'Decline' })).toBeHidden();
      await navigate(page, next);
      await page.reload();
      await navigate(page, start);
      await page.waitForTimeout(SESSION_WAIT_MS);
      expect(seen).toEqual([]);
    });
  }
});
