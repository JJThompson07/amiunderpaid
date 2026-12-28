import { expect, test } from '@playwright/test';
import type { Page, Request } from '@playwright/test';
import { calculateUsTakeHome } from '../shared/utils/usTakeHomePay';
import { mockAll, PROFILE, salaryEntry, signInTo, US_STATE_FIGURES } from './support/consumerCv';
import { switchUsAccountsOff } from './support/usAccounts';

// openspec us-take-home-living (us-living.html): Maya works and lives in California on $142,000
// with 5% into a 401(k), filing single. Her dashboard, How far your pay goes, settings, the
// 51-state ranking and the public US salary page; a visitor from the UK; the switch off; and the
// best-estimate line on the UK pages too. Firebase Auth, Firestore, Algolia, the engine, the
// exchange rate and every /api/account/** call are mocked (CODE_STANDARDS §10): nothing reaches
// Firebase, BLS, the Census Bureau, the ECB, Reed or Google Analytics, and the cookie banner is
// answered with Decline.
// cspell:ignore algolianet

const US = 'http://ami-us.localhost:3000';
const SALARY_PATH = '/salary/software-developer/usa/california';
const BEST_ESTIMATE = /best estimates worked out from these sources' statistics/;

const MAYA = {
  displayName: 'Maya',
  country: 'usa',
  salary: 142000,
  payCurrency: 'USD' as const,
  jobTitle: 'Software developer',
  socCode: '15-1252',
  matchedRole: 'Software Developers',
  location: 'California',
  locationGss: 'US-CA',
  liveWhereYouWork: true,
  filingStatus: 'single' as const,
  retirement401kPct: 5
};
// a year's rise, from October 2025: a month BLS published no CPI for (the 2025 shutdown)
const MAYA_HISTORY = [
  salaryEntry('maya-2', 142000, '2026-11-01T12:00:00.000Z'),
  salaryEntry('maya-1', 135000, '2025-10-15T12:00:00.000Z')
];

const usd = (value: number): string => `$${Math.round(value).toLocaleString('en-US')}`;
const takeHome = (retirement401kPct: number, gross = 142000): string =>
  usd(calculateUsTakeHome({ gross, state: 'US-CA', retirement401kPct }).netMonthly);

const VIEWPORTS = [
  { name: 'desktop', size: { width: 1280, height: 900 } },
  { name: 'phone', size: { width: 390, height: 844 } }
];

// nothing reaches Google: mockAll aborts the requests, and this records any that were tried
const watchAnalytics = (page: Page): Request[] => {
  const tried: Request[] = [];
  page.on('request', (request) => {
    if (/google-analytics\.com|googletagmanager\.com/.test(request.url())) {
      tried.push(request);
    }
  });
  return tried;
};

// A US state page's engine answer: path-only figures at the role's typical pay in California
const usEngine = {
  resolution: {
    soc: '15-1252',
    title: 'Software Developers',
    method: 'synonym',
    confidence: 0.95,
    alternatives: [],
    industry: null
  },
  baselines: {
    macroNational: null,
    macroRegional: null,
    microNational: { mean: 140000, p10: 80000, p25: 105000, p50: 133000, p75: 165000, p90: 200000 },
    microRegional: { mean: 158000, p10: 92000, p25: 120000, p50: 151000, p75: 185000, p90: 220000 },
    officialTitle: 'Software Developers',
    dataYear: 2025
  },
  basis: 'regional',
  economics: {
    country: 'USA',
    stateCode: 'US-CA',
    stateName: 'California',
    taxYear: '2026',
    hasLocalIncomeTax: false,
    taxes401k: false,
    cpi: {
      divisionName: 'Pacific',
      states: ['US-AK', 'US-CA', 'US-HI', 'US-OR', 'US-WA'],
      month: '2026-11',
      annualChangePct: 3.1
    },
    rent: { year: 2024, average: 2160, stateName: 'California' },
    homeValue: { year: 2024, average: 795000, stateName: 'California' },
    atRoleMedian: {
      annualPay: 151000,
      basis: 'regional',
      takeHomeMonthly: 8120.4,
      rentShareOfTakeHome: 0.266,
      homeValueToEarnings: 5.26
    },
    payChangeYoY: 4.1,
    payYear: 2025
  },
  live: null,
  score: null
};

const ukEngine = {
  ...usEngine,
  resolution: { ...usEngine.resolution, soc: '2134', title: 'Programmers' },
  baselines: { ...usEngine.baselines, officialTitle: 'Programmers' },
  economics: {
    country: 'UK',
    regionGss: 'E12000002',
    regionName: 'North West',
    taxRegion: 'rUK',
    cpih: { month: '2026-10', annualChangePct: 3.4 },
    rent: { month: '2026-10', average: 1300, gss: 'E08000003', name: 'Manchester', level: 'lad' },
    housePrice: {
      month: '2026-09',
      average: 260000,
      gss: 'E08000003',
      name: 'Manchester',
      level: 'lad'
    },
    atRoleMedian: {
      annualPay: 52000,
      basis: 'regional',
      takeHomeMonthly: 3360.5,
      rentShareOfTakeHome: 0.387,
      housePriceToEarnings: 5
    },
    payChangeYoY: 4.2,
    payYear: 2026
  }
};

const mockSalaryPage = async (page: Page, engine: unknown): Promise<void> => {
  await page.route('**/api/engine/benchmark**', (route) => route.fulfill({ json: engine }));
  await page.route('**/api/market-data/jobs**', (route) =>
    route.fulfill({ json: { mean: 0, count: 0, results: [], similarResults: [] } })
  );
  await page.route('**/api/user/**', (route) => route.fulfill({ json: { success: true } }));
  await page.route('**/api/market-data/update-match**', (route) =>
    route.fulfill({ json: { success: true } })
  );
};

// results pages are reached client-side so the engine mock applies (the SSR call never reaches
// page.route)
const navigateClientSide = async (page: Page, path: string): Promise<void> => {
  await page.evaluate(async (target) => {
    const nuxtRoot = document.querySelector('#__nuxt');
    // @ts-expect-error -- __vue_app__ is Vue's internal hook, not a typed DOM property
    const router = nuxtRoot?.__vue_app__?.config?.globalProperties?.$router;
    await router?.push(target);
  }, path);
  await expect(page.locator('h1').first()).toContainText('Software', { ignoreCase: true });
};

const openSignedOut = async (page: Page, origin: string, path: string): Promise<void> => {
  await page.goto(`${origin}/`);
  await expect(page.locator('h1').first()).toContainText('Am I Underpaid');
  // waiting on the banner also waits for hydration, so the router exists
  await page.getByRole('button', { name: 'Decline' }).click();
  await navigateClientSide(page, path);
};

const noSideScroll = async (page: Page): Promise<void> => {
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth
  );
  expect(overflow).toBeLessThanOrEqual(0);
};

for (const viewport of VIEWPORTS) {
  test.describe(`US take-home and living costs on a ${viewport.name}`, () => {
    test.use({ viewport: viewport.size });

    test("Maya's dashboard and How far your pay goes are in dollars, with no lender line", async ({
      page
    }) => {
      const analytics = watchAnalytics(page);
      await mockAll(page, { profile: MAYA, salaryEntries: MAYA_HISTORY });
      await signInTo(page, '/account', US);

      const card = page.getByTestId('money-card');
      await expect(card.getByTestId('money-card-take-home')).toContainText(takeHome(5));
      await expect(card.getByTestId('money-card-rent')).toContainText('28%');
      await expect(card.getByTestId('money-card-house')).toContainText('5.6');
      await expect(card.getByTestId('money-card-coming-soon')).toHaveCount(0);

      await page.goto(`${US}/account/living`);
      await expect(page.getByTestId('living-take-home-value')).toContainText(takeHome(5));
      await expect(page.getByTestId('living-take-home-detail')).toContainText('401(k)');
      await expect(page.getByTestId('living-take-home-detail')).toContainText('Filing as single.');
      await expect(page.getByTestId('living-rent')).toContainText('$2,160');
      await expect(page.getByTestId('living-rent')).toContainText('28');
      const house = page.getByTestId('living-house');
      await expect(house).toContainText('5.6');
      await expect(house.getByTestId('living-house-no-lender')).toContainText('No lender line');
      // the UK lenders' line never shows for a US home
      await expect(page.getByTestId('living-house-lenders')).toHaveCount(0);
      // the Pacific division's prices, and October 2025 had none
      const prices = page.getByTestId('living-prices');
      await expect(prices.getByTestId('living-prices-detail')).toContainText('Pacific');
      await expect(prices.getByTestId('living-prices-missing-month')).toContainText(
        /No prices were published for .*2025/
      );
      await expect(page.getByTestId('living-sources')).toBeVisible();
      await expect(page.getByTestId('living-best-estimate')).toContainText(BEST_ESTIMATE);
      await noSideScroll(page);

      // a 401(k) change, saved inline, takes effect at once
      await page.getByTestId('living-take-home-edit').click();
      await page.getByTestId('us-take-home-401k-pct').fill('10');
      await page.getByTestId('us-take-home-save').click();
      await expect(page.getByTestId('living-take-home-value')).toContainText(takeHome(10));
      expect(analytics).toHaveLength(0);
    });

    test('settings asks someone living in the US for filing status and 401(k), not a student loan', async ({
      page
    }) => {
      const mocks = await mockAll(page, { profile: MAYA });
      await signInTo(page, '/account/settings', US);
      const form = page.getByTestId('us-take-home-form');
      await expect(form).toBeVisible();
      await expect(form.getByTestId('us-take-home-filing-status')).toHaveValue('single');
      await expect(form.getByTestId('us-take-home-401k-pct')).toHaveValue('5');
      await expect(form).toContainText("US student loans aren't taken from your pay");
      await expect(page.getByTestId('take-home-student-loan')).toHaveCount(0);

      await form.getByTestId('us-take-home-filing-status').selectOption('head_of_household');
      await form.getByTestId('us-take-home-save').click();
      await expect
        .poll(() =>
          mocks.some(
            ({ call, body }) =>
              call === 'PATCH /api/account' &&
              (body as { filingStatus?: string }).filingStatus === 'head_of_household'
          )
        )
        .toBe(true);
    });

    test('the 51-state ranking tags her states, notes city tax, and pins the State column', async ({
      page
    }) => {
      await mockAll(page, { profile: MAYA });
      await signInTo(page, '/account/regions', US);

      const table = page.getByTestId('regions-table');
      await expect(table.locator('tbody tr')).toHaveCount(US_STATE_FIGURES.length);
      expect(US_STATE_FIGURES).toHaveLength(51);
      await expect(page.getByTestId('regions-head-region')).toContainText('State');
      const california = page.getByTestId('regions-row-US-CA');
      await expect(california.getByTestId('regions-tag-live')).toHaveText('You live here');
      await expect(california.getByTestId('regions-tag-work')).toHaveText('You work here');
      await expect(california.getByTestId('regions-jobs')).toHaveAttribute(
        'href',
        '/jobs/software-developer/usa/california'
      );
      await expect(
        page.getByTestId('regions-row-US-NY').getByTestId('regions-local-tax')
      ).toHaveText('City income tax not included');
      // no BLS figure for the job in Wyoming: unranked, at the bottom
      const last = table.locator('tbody tr').last();
      await expect(last).toHaveAttribute('data-testid', 'regions-row-US-WY');
      await expect(last.getByTestId('regions-pay')).toContainText('No figure');
      await expect(page.getByTestId('regions-summary')).toContainText('$');
      await expect(page.getByTestId('regions-best-estimate')).toContainText(BEST_ESTIMATE);

      if (viewport.size.width < 600) {
        const scroll = page.getByTestId('regions-table-scroll');
        const cell = california.getByTestId('regions-region');
        const left = (await scroll.boundingBox())!.x;
        const scrolled = await scroll.evaluate((element) => {
          element.scrollLeft = 300;
          return element.scrollLeft;
        });
        expect(scrolled).toBeGreaterThan(0);
        // the State cell pins to the table's left edge instead of scrolling away with the rest
        expect((await cell.boundingBox())!.x).toBeCloseTo(left, 0);
      }
      await noSideScroll(page);
    });

    test('a US state salary page shows Living costs, and her own figures once signed in', async ({
      page
    }) => {
      const analytics = watchAnalytics(page);
      const urls: string[] = [];
      page.on('request', (request) => urls.push(request.url()));
      await mockAll(page, { profile: MAYA });
      await mockSalaryPage(page, usEngine);

      // signed out: the role's figures, no saved salary
      await openSignedOut(page, US, SALARY_PATH);
      const section = page.getByTestId('living-costs');
      await expect(section).toContainText('Living costs in California');
      for (const card of ['take-home', 'rent', 'house-price', 'inflation']) {
        await expect(page.getByTestId(`living-costs-${card}`)).toBeVisible();
      }
      await expect(page.getByTestId('living-costs-take-home')).toContainText('$8,120/month');
      await expect(page.getByTestId('living-costs-us-assumed')).toBeVisible();
      await expect(page.getByTestId('living-costs-take-home-yours')).toHaveCount(0);
      await expect(page.getByTestId('saved-salary')).toHaveCount(0);
      await expect(page.getByTestId('living-costs-best-estimate')).toContainText(BEST_ESTIMATE);

      // signed in: her saved dollars and her 401(k), never in the URL
      await signInTo(page, '/account', US);
      await navigateClientSide(page, SALARY_PATH);
      await expect(page.getByTestId('saved-salary-heading')).toContainText(
        'Using your saved salary: $142,000'
      );
      await expect(page.getByTestId('saved-salary')).toContainText(
        'With your 401(k) and filing status, for take-home.'
      );
      await expect(page.getByTestId('saved-salary-converted')).toHaveCount(0);
      await expect(page.getByTestId('living-costs-take-home-yours')).toContainText(
        `Your take-home at $142,000: ${takeHome(5)}/month`
      );
      await expect(page.getByTestId('living-costs-us-saved')).toBeVisible();
      await expect(page.getByTestId('living-costs-rent-yours')).toBeVisible();
      await expect(page.getByTestId('living-costs-house-price-yours')).toContainText('5.6');
      expect(page.url()).not.toContain('compare');
      // the salary never goes in a URL, the engine call's included
      expect(urls.join(' ')).not.toContain('142000');
      await noSideScroll(page);
      expect(analytics).toHaveLength(0);
    });
  });
}

test('with no job group, the ranking asks for one to see pay across the US', async ({ page }) => {
  await mockAll(page, { profile: { ...MAYA, socCode: null, matchedRole: null } });
  await signInTo(page, '/account/regions', US);
  const missing = page.getByTestId('regions-missing-missing_job_group');
  await expect(missing).toContainText('across the US');
  await expect(missing).not.toContainText('Great Britain');
});

test("on another state's page, Maya's own California figures go alongside", async ({ page }) => {
  await mockAll(page, { profile: MAYA });
  const newYork = {
    ...usEngine,
    economics: {
      ...usEngine.economics,
      stateCode: 'US-NY',
      stateName: 'New York',
      hasLocalIncomeTax: true,
      rent: { year: 2024, average: 1700, stateName: 'New York' },
      homeValue: { year: 2024, average: 460000, stateName: 'New York' }
    }
  };
  await mockSalaryPage(page, newYork);
  await signInTo(page, '/account', US);
  await navigateClientSide(page, '/salary/software-developer/usa/new-york');

  await expect(page.getByTestId('living-costs')).toContainText('Living costs in New York');
  await expect(page.getByTestId('saved-salary')).toContainText('with yours (California) alongside');
  await expect(page.getByTestId('living-costs-rent-home')).toContainText(
    'where you live (California)'
  );
  await expect(page.getByTestId('living-costs-house-price-home')).toContainText(
    '5.6× where you live (California)'
  );
  await expect(page.getByTestId('living-costs-local-tax')).toBeVisible();
  expect(page.url()).not.toContain('compare');

  // another figure for this visit: her own state's figures follow it too
  await page.getByTestId('saved-salary-input').fill('$200,000');
  await page.getByTestId('saved-salary-input').press('Enter');
  await expect(page.getByTestId('saved-salary-heading')).toContainText('Trying $200,000');
  await expect(page.getByTestId('living-costs-house-price-home')).toContainText(
    '4.0× where you live (California)'
  );
  expect(page.url()).not.toContain('200000');
});

test("a visitor living in the UK sees their pounds converted, with the page's own settings", async ({
  page
}) => {
  // Liz: £95,000 in the South East, paid in pounds
  await mockAll(page, { exchangeRate: { usdPerGbp: 1.27, date: '2026-12-24' } });
  await mockSalaryPage(page, usEngine);
  await signInTo(page, '/account', US);
  await navigateClientSide(page, SALARY_PATH);

  const converted = usd(PROFILE.salary * 1.27);
  await expect(page.getByTestId('saved-salary-heading')).toContainText(
    `Using your saved salary: ${converted}`
  );
  await expect(page.getByTestId('saved-salary-converted')).toContainText('European Central Bank');
  await expect(page.getByTestId('saved-salary')).toContainText("this country's usual settings");
  // single with no 401(k): she saved no pension to carry across (us-job-comparisons carries a
  // saved one; see e2e/us-job-comparisons.spec.ts)
  await expect(page.getByTestId('living-costs-take-home-yours')).toContainText(
    takeHome(0, Math.round(PROFILE.salary * 1.27))
  );
  await expect(page.getByTestId('living-costs-us-saved')).toHaveCount(0);
});

test('with no rate today, a visitor living in the UK gets no saved salary bar', async ({
  page
}) => {
  await mockAll(page, { exchangeRate: null });
  await mockSalaryPage(page, usEngine);
  await signInTo(page, '/account', US);
  await navigateClientSide(page, SALARY_PATH);
  await expect(page.getByTestId('living-costs')).toBeVisible();
  await expect(page.getByTestId('saved-salary')).toHaveCount(0);
});

test.describe('with US accounts switched off', () => {
  test('Living costs stays on US salary pages, while her money pages say coming soon', async ({
    page
  }) => {
    await mockAll(page, { profile: MAYA, usAccountsOff: true });
    await switchUsAccountsOff(page);
    await mockSalaryPage(page, usEngine);
    await signInTo(page, '/account', US);
    await navigateClientSide(page, SALARY_PATH);
    await expect(page.getByTestId('living-costs')).toBeVisible();
    await page.waitForLoadState('networkidle');
    await expect(page.getByTestId('saved-salary')).toHaveCount(0);

    await page.goto(`${US}/account/living`);
    await expect(page.getByTestId('living-coming-soon')).toBeVisible();
    await page.goto(`${US}/account/regions`);
    await expect(page.getByTestId('regions-missing-unsupported_country')).toBeVisible();
  });
});

test('the UK pages carry the best-estimate line too', async ({ page }) => {
  await mockAll(page);
  await mockSalaryPage(page, ukEngine);
  await signInTo(page, '/account/living');
  await expect(page.getByTestId('living-best-estimate')).toContainText(BEST_ESTIMATE);
  await page.goto('/account/regions');
  await expect(page.getByTestId('regions-best-estimate')).toContainText(BEST_ESTIMATE);
  await navigateClientSide(page, '/salary/software-engineer/uk/manchester');
  await expect(page.getByTestId('living-costs')).toBeVisible();
  await expect(page.getByTestId('living-costs-best-estimate')).toContainText(BEST_ESTIMATE);
});

test('the data sources page credits the Census Bureau, BLS CPI and the US tax rates', async ({
  page
}) => {
  await page.route(/google-analytics\.com|googletagmanager\.com/, (route) => route.abort());
  await page.goto(`${US}/data-sources`);
  for (const anchor of ['census-acs', 'bls-cpi', 'us-tax-rates']) {
    await expect(page.locator(`#${anchor}`)).toBeVisible();
  }
});

test('the data sources page credits O*NET and ESCO for the US job skills (openspec us-cv-skills)', async ({
  page
}) => {
  await page.route(/google-analytics\.com|googletagmanager\.com/, (route) => route.abort());
  await page.goto(`${US}/data-sources#onet-crosswalk`);
  await page.getByRole('button', { name: 'Decline' }).click();
  const card = page.locator('#onet-crosswalk');
  await expect(card).toBeVisible();
  await expect(card).toContainText('(USDOL/ETA)');
  await expect(card).toContainText('Used under the CC BY 4.0 license.');
  await expect(card).toContainText('O*NET® is a trademark of USDOL/ETA.');
  await expect(card).toContainText(
    'This service uses the ESCO classification of the European Commission.'
  );
  await expect(page.getByTestId('data-source-onet-crosswalk-modified')).toContainText(
    'USDOL/ETA has not approved, endorsed, or tested these modifications.'
  );
  await expect(page.getByTestId('data-source-onet-crosswalk-modified')).toContainText(
    'support@amiunderpaid.com'
  );
  await expect(page.getByTestId('data-sources-onet').getByRole('link')).toHaveAttribute(
    'href',
    'https://creativecommons.org/licenses/by/4.0/'
  );
});
