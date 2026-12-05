import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import type { LiveBasis } from '../server/utils/liveCascade';

// The Live market and Government benchmark cards side by side on a results page: their variance
// boxes start on the same line, however many sample lines the live card shows above its figures.
// Every endpoint is mocked (CODE_STANDARDS §10), and the results page is reached by client-side
// navigation so the mocks apply (the SSR engine call never reaches page.route).

const percentiles = (p50: number): Record<string, number> => ({
  mean: p50,
  p10: p50 * 0.6,
  p25: p50 * 0.8,
  p50,
  p75: p50 * 1.25,
  p90: p50 * 1.5
});

const live = (basis: LiveBasis): Record<string, unknown> => ({
  histogram: { 70000: 4, 75000: 6, 80000: 5 },
  buckets: [],
  provider: 'reed',
  count: 15,
  mean: 75000,
  percentiles: { p10: 70000, p25: 73125, p50: 75000, p75: 77500, p90: 80000 },
  sampleSize: 6,
  stale: false,
  basis
});

const engineResponse = (liveBasis: LiveBasis): unknown => ({
  resolution: {
    soc: '2134',
    title: 'Programmers and software development professionals',
    method: 'synonym',
    confidence: 0.95,
    alternatives: [],
    industry: null
  },
  baselines: {
    macroNational: percentiles(38000),
    macroRegional: percentiles(36000),
    microNational: percentiles(69121),
    microRegional: percentiles(69121),
    officialTitle: 'Programmers and software development professionals',
    dataYear: 2026
  },
  basis: 'regional',
  live: live(liveBasis),
  score: null
});

const openResults = async (page: Page, liveBasis: LiveBasis): Promise<void> => {
  await page.route('**/api/engine/benchmark**', (route) =>
    route.fulfill({ status: 200, json: engineResponse(liveBasis) })
  );
  await page.route('**/api/market-data/jobs**', (route) =>
    route.fulfill({
      status: 200,
      json: { mean: 75000, count: 15, results: [], similarResults: [] }
    })
  );
  await page.route('**/api/user/**', (route) =>
    route.fulfill({ status: 200, json: { id: 'mocked-id', success: true } })
  );
  await page.route('**/api/market-data/update-match**', (route) =>
    route.fulfill({ status: 200, json: { success: true } })
  );
  // CI runs e2e against a production build, so never let a test reach the real GA property
  await page.route(/google-analytics\.com|googletagmanager\.com/, (route) => route.abort());

  await page.goto('/');
  await expect(page.locator('h1').first()).toContainText('Am I Underpaid');
  // Decline still answers the banner and keeps analytics consent off for the run
  await page.getByRole('button', { name: 'Decline' }).click();
  await page.evaluate((target) => {
    const nuxtRoot = document.querySelector('#__nuxt');
    // @ts-expect-error -- __vue_app__ is Vue's internal hook, not a typed DOM property
    nuxtRoot?.__vue_app__?.config?.globalProperties?.$router?.push(target);
  }, '/salary/software-engineer/uk/manchester?compare=65000');
};

const verdictTop = async (page: Page, card: string): Promise<number> => {
  const box = await page.locator(`.${card} .card-result--verdict`).boundingBox();
  expect(box).not.toBeNull();
  return box!.y;
};

test.describe('Results page comparison cards', () => {
  // two sample lines (listings + middle half), and three with the wider-area note
  for (const liveBasis of ['exact', 'regional-cache'] as const) {
    test(`the variance boxes line up side by side (${liveBasis} live tier)`, async ({ page }) => {
      await page.setViewportSize({ width: 1280, height: 900 });
      await openResults(page, liveBasis);
      await expect(page.locator('.market-comparison .market-sample-size')).toBeVisible();
      await expect(page.locator('.market-comparison .market-typical-range')).toBeVisible();
      // the wider-area line is the third sample line, the tallest case
      await expect(page.locator('.market-comparison .market-wider-area')).toHaveCount(
        liveBasis === 'exact' ? 0 : 1
      );
      await expect(page.locator('.government-comparison .card-result--verdict')).toContainText(
        'Variance'
      );
      await expect(page.locator('.market-comparison .card-result--verdict')).toContainText(
        'Variance'
      );

      const market = await verdictTop(page, 'market-comparison');
      const government = await verdictTop(page, 'government-comparison');
      expect(Math.abs(market - government)).toBeLessThanOrEqual(1);
    });
  }
});
