import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import { calculateTakeHome } from '../shared/utils/takeHomePay';

// openspec amiunderpaid-seo-funnel: the Living costs section and the no-panel-on-results rule.
// Every endpoint is mocked (CODE_STANDARDS §10), and results pages are reached by client-side
// navigation so the mocks apply (the SSR engine call never reaches page.route).

const percentiles = (p50: number): Record<string, number> => ({
  mean: p50,
  p10: p50 * 0.6,
  p25: p50 * 0.8,
  p50,
  p75: p50 * 1.25,
  p90: p50 * 1.5
});

const economics = (taxRegion: 'rUK' | 'scotland', area: string): Record<string, unknown> => ({
  country: 'UK',
  taxRegion,
  cpih: { month: '2026-10', annualChangePct: 3.4 },
  rent: { month: '2026-10', average: 1300, gss: 'E08000003', name: area, level: 'lad' },
  housePrice: { month: '2026-09', average: 260000, gss: 'E08000003', name: area, level: 'lad' },
  atRoleMedian: {
    annualPay: 52000,
    basis: 'regional',
    takeHomeMonthly: 3360.5,
    rentShareOfTakeHome: 0.387,
    housePriceToEarnings: 5
  },
  payChangeYoY: 4.2,
  payYear: 2026
});

const engineResponse = (economicsBlock: Record<string, unknown> | null): unknown => ({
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
    microNational: percentiles(60000),
    microRegional: percentiles(52000),
    officialTitle: 'Programmers and software development professionals',
    dataYear: 2026
  },
  basis: economicsBlock ? 'regional' : undefined,
  ...(economicsBlock ? { economics: economicsBlock } : {}),
  live: null,
  score: null
});

const mockRoutes = async (
  page: Page,
  economicsBlock: Record<string, unknown> | null
): Promise<void> => {
  await page.route('**/api/engine/benchmark**', (route) =>
    route.fulfill({ status: 200, json: engineResponse(economicsBlock) })
  );
  await page.route('**/api/market-data/jobs**', (route) =>
    route.fulfill({ status: 200, json: { mean: 0, count: 0, results: [], similarResults: [] } })
  );
  await page.route('**/api/user/**', (route) =>
    route.fulfill({ status: 200, json: { id: 'mocked-id', success: true } })
  );
  await page.route('**/api/market-data/update-match**', (route) =>
    route.fulfill({ status: 200, json: { success: true } })
  );
  // CI runs e2e against a production build, so never let a test reach the real GA property
  await page.route(/google-analytics\.com|googletagmanager\.com/, (route) => route.abort());
};

const navigateClientSide = async (page: Page, path: string): Promise<void> => {
  // returns the push so evaluate waits for the navigation to finish
  await page.evaluate(async (target) => {
    const nuxtRoot = document.querySelector('#__nuxt');
    // @ts-expect-error -- __vue_app__ is Vue's internal hook, not a typed DOM property
    const router = nuxtRoot?.__vue_app__?.config?.globalProperties?.$router;
    await router?.push(target);
  }, path);
};

const openResults = async (
  page: Page,
  path: string,
  economicsBlock: Record<string, unknown> | null
): Promise<void> => {
  await mockRoutes(page, economicsBlock);
  await page.goto('/');
  await expect(page.locator('h1').first()).toContainText('Am I Underpaid');
  // Decline still answers the banner and keeps analytics consent off for the run
  await page.getByRole('button', { name: 'Decline' }).click();
  await navigateClientSide(page, path);
  await expect(page.locator('h1').first()).toContainText('Software Engineer', {
    ignoreCase: true
  });
};

test.describe('Living costs', () => {
  test('a UK location page shows the four cards, each with a source line', async ({ page }) => {
    await openResults(
      page,
      '/salary/software-engineer/uk/manchester',
      economics('rUK', 'Manchester')
    );

    const section = page.getByTestId('living-costs');
    await expect(section).toBeVisible();
    await expect(section).toContainText('Living costs in Manchester');
    for (const card of ['take-home', 'rent', 'house-price', 'inflation']) {
      await expect(page.getByTestId(`living-costs-${card}`)).toBeVisible();
      await expect(
        page.getByTestId(`living-costs-${card}`).getByRole('link', { name: /^Source:/ })
      ).toHaveAttribute('href', /^\/data-sources#/);
    }
    await expect(page.getByTestId('living-costs-rent')).toContainText('38.7% of take-home');
    await expect(page.getByTestId('living-costs-house-price')).toContainText('5.0× annual pay');
    // no salary entered: no visitor-specific line
    await expect(page.getByTestId('living-costs-take-home-yours')).toHaveCount(0);
  });

  test("shows the visitor's take-home at £52,000 with Scottish bands in Edinburgh", async ({
    page
  }) => {
    await openResults(
      page,
      '/salary/software-engineer/uk/edinburgh?compare=52000',
      economics('scotland', 'City of Edinburgh')
    );

    const expected = calculateTakeHome({ gross: 52000, taxRegion: 'scotland' });
    const monthly = `£${Math.round(expected.netMonthly).toLocaleString('en-GB')}/month`;
    const yours = page.getByTestId('living-costs-take-home-yours');
    await expect(yours).toContainText('Your take-home at £52,000');
    await expect(yours).toContainText(monthly);
    await expect(page.getByTestId('living-costs-take-home')).toContainText(
      'Scottish income tax bands'
    );
    await expect(page.getByTestId('living-costs-rent-yours')).toBeVisible();
  });

  test("a pension changes the visitor's take-home, and the choice carries to the next page", async ({
    page
  }) => {
    // openspec pension-in-take-home: the user's payslip, £65k, Plan 1, 5% salary sacrifice
    await openResults(
      page,
      '/salary/software-engineer/uk/manchester?compare=65000',
      economics('rUK', 'Manchester')
    );
    const yours = page.getByTestId('living-costs-take-home-yours');
    const method = page.getByTestId('living-costs-pension-method');
    await expect(method).toBeDisabled();

    await page.getByTestId('living-costs-student-loan').selectOption('plan1');
    await page.getByTestId('living-costs-pension-pct').fill('5');
    await expect(method).toBeEnabled();
    await expect(method).toHaveValue('salary_sacrifice');
    await expect(yours).toContainText('£3,603/month');
    // the role-median figure is path-only and ignores the visitor's pension
    await expect(page.getByTestId('living-costs-take-home')).toContainText('£3,361/month');
    await expect(page.getByTestId('living-costs-pension-relief')).toHaveCount(0);

    // clearing the box mid-edit leaves it empty (no pension) instead of writing 0 back in, and
    // an out-of-range value is kept while typing but tidied to the clamped value on blur
    const pct = page.getByTestId('living-costs-pension-pct');
    await pct.fill('');
    await expect(pct).toHaveValue('');
    await expect(yours).toContainText('£3,736/month');
    await pct.fill('150');
    await pct.blur();
    await expect(pct).toHaveValue('100');
    await pct.fill('5');
    await expect(yours).toContainText('£3,603/month');

    await method.selectOption('relief_at_source');
    await expect(yours).toContainText('£3,519/month');
    await expect(page.getByTestId('living-costs-pension-relief')).toContainText('£650 a year');

    expect(
      await page.evaluate(() => [
        localStorage.getItem('living_costs_pension_pct'),
        localStorage.getItem('living_costs_pension_method')
      ])
    ).toEqual(['5', 'relief_at_source']);
    await navigateClientSide(page, '/salary/software-engineer/uk/leeds?compare=65000');
    await expect(page).toHaveURL(/\/uk\/leeds\?compare=65000$/);
    await expect(page.getByTestId('living-costs-pension-pct')).toHaveValue('5');
    await expect(page.getByTestId('living-costs-pension-method')).toHaveValue('relief_at_source');
  });

  test('the privacy policy names the remembered student loan and pension choices', async ({
    page
  }) => {
    await page.route(/google-analytics\.com|googletagmanager\.com/, (route) => route.abort());
    await page.goto('/privacy-policy');
    await expect(page.locator('body')).toContainText(
      'your student loan plan and pension percentage and type on the living costs breakdown'
    );
  });

  test('a USA page has no Living costs section', async ({ page }) => {
    await openResults(page, '/salary/software-engineer/usa/texas', null);
    await expect(page.locator('h1').first()).toBeVisible();
    await expect(page.getByTestId('living-costs')).toHaveCount(0);
  });
});

test.describe('Cross-brand links on result pages', () => {
  test('a /salary page has no BenchmarkMyRole panel, but the footer link is there', async ({
    page
  }) => {
    await openResults(
      page,
      '/salary/software-engineer/uk/manchester',
      economics('rUK', 'Manchester')
    );

    await expect(page.getByTestId('living-costs')).toBeVisible();
    await expect(page.getByTestId('bmr-cta-panel')).toHaveCount(0);
    await expect(page.getByTestId('bmr-cta-footer')).toHaveAttribute(
      'href',
      // exactly production in CI (a production build), the local host locally (nuxt dev), so a
      // dev link leaking into a production build fails CI (shared/utils/crossBrand.ts)
      `${process.env.CI ? 'https://www.benchmarkmyrole.com' : 'http://bmr.localhost:3000'}/?utm_source=amiunderpaid&utm_medium=footer`
    );
  });

  test('/data-sources shows the panel and an anchor for every Living costs source', async ({
    page
  }) => {
    await page.route(/google-analytics\.com|googletagmanager\.com/, (route) => route.abort());
    await page.goto('/data-sources');
    await expect(page.getByTestId('bmr-cta-panel')).toBeVisible();
    for (const anchor of ['tax-rates', 'private-rents', 'house-prices', 'cpih']) {
      await expect(page.locator(`#${anchor}`)).toBeVisible();
    }
    await expect(page.getByTestId('data-sources-licence')).toContainText(
      'Open Government Licence v3.0'
    );
  });

  test('/data-sources credits ESCO and says we modified it (e2e builds have the consumer switch on)', async ({
    page
  }) => {
    await page.route(/google-analytics\.com|googletagmanager\.com/, (route) => route.abort());
    await page.goto('/data-sources#esco');
    const esco = page.locator('#esco');
    await expect(esco).toBeVisible();
    await expect(esco).toContainText(
      'This service uses the ESCO classification of the European Commission.'
    );
    await expect(page.getByTestId('data-source-esco-modified')).toContainText(
      'mapping ESCO v1.2.1 occupations onto UK SOC 2020 unit groups'
    );
    await expect(esco.getByRole('link')).toHaveAttribute('href', 'https://esco.ec.europa.eu/');
    await expect(page.getByTestId('data-sources-licence')).toContainText('ESCO classification');
  });
});
