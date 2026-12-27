import { expect, test } from '@playwright/test';
import type { Page, Route } from '@playwright/test';
import {
  type AdvertComparison,
  type AdvertPlace,
  computeAdvertComparison,
  type TypicalPayFigure
} from '../shared/utils/jobComparison';
import { placeContextOf } from '../shared/utils/moneyAndPlace';
import { mockAll, PROFILE, signInTo } from './support/consumerCv';
import { switchUsAccountsOff } from './support/usAccounts';

// Job adverts and salary pages compared with the signed-in user (openspec jobs-and-salary-pages,
// task 7.1; living.html screens 4 and 5). Every endpoint is mocked: /api/account/** and Firebase
// through e2e/support/consumerCv.ts, the jobs and benchmark endpoints here. The comparison mock runs
// the real shared calculation and the real advert placing over fixed rents and typical pay, so the
// figures below are worked out, not read back from the page. The banner is Declined and Google
// Analytics is aborted (CODE_STANDARDS §10). Pages are reached by client-side navigation after
// sign-in, so their data calls are the browser's and the mocks answer them.

// Works in London, lives in the South East
const ME = {
  ...PROFILE,
  location: 'London',
  locationGss: 'E12000007',
  homeLocation: 'South East',
  homeLocationGss: 'E12000008',
  liveWhereYouWork: false
};

const RENT: Record<string, number> = {
  E12000007: 2250, // London
  E12000008: 1480, // South East
  E12000002: 1010, // North West
  E12000003: 980, // Yorkshire and The Humber
  N92000002: 820 // Northern Ireland
};
// ASHE: a regional figure everywhere but Northern Ireland, which uses the UK-wide one
const TYPICAL: Record<string, TypicalPayFigure> = {
  E12000007: { annualPay: 72000, national: false },
  E12000008: { annualPay: 64000, national: false },
  E12000002: { annualPay: 56000, national: false },
  E12000003: { annualPay: 54000, national: false },
  N92000002: { annualPay: 61200, national: true }
};

// Where the server places each advert (server/utils/consumer/resolveAdvertPlace.ts, unit-tested
// there; its geography file doesn't load under Playwright): a hybrid advert by its town, a
// remote one with no town as remote, and a name it can't find as unplaced
const region = (gss: string, name: string): AdvertPlace => ({
  kind: 'region',
  region: { gss, name }
});
const PLACES: Record<string, AdvertPlace> = {
  Manchester: region('E12000002', 'North West'),
  London: region('E12000007', 'London'),
  Remote: { kind: 'remote' },
  Belfast: region('N92000002', 'Northern Ireland'),
  'Reading, Hybrid': region('E12000008', 'South East'),
  Leeds: region('E12000003', 'Yorkshire and The Humber'),
  'Hub Office 3': { kind: 'unresolved' }
};

type Advert = {
  id: number;
  title: string;
  location: string;
  min: number;
  max: number;
  posted: string;
};
const advert = ({ id, title, location, min, max, posted }: Advert): Record<string, unknown> => ({
  id,
  title,
  description: `${title} at a finance team`,
  category: { label: 'Accountancy Jobs', tag: 'accounting-jobs' },
  company: { display_name: `Company ${id}` },
  location: { display_name: location, area: [location] },
  salary_min: min,
  salary_max: max,
  contract_time: 'full_time',
  contract_type: 'permanent',
  redirect_url: `https://example.com/job/${id}`,
  provider: 'reed',
  posted_at: posted
});

const EXACT: Advert[] = [
  {
    id: 1,
    title: 'Finance Analyst',
    location: 'Manchester',
    min: 100000,
    max: 110000,
    posted: '2026-12-20'
  },
  {
    id: 2,
    title: 'Senior Finance Analyst',
    location: 'London',
    min: 90000,
    max: 98000,
    posted: '2026-12-22'
  },
  {
    id: 3,
    title: 'Finance Analyst (Remote)',
    location: 'Remote',
    min: 96000,
    max: 100000,
    posted: '2026-12-18'
  },
  {
    id: 4,
    title: 'Finance Analyst',
    location: 'Belfast',
    min: 85000,
    max: 92000,
    posted: '2026-12-23'
  },
  { id: 5, title: 'Finance Analyst', location: 'London', min: 0, max: 0, posted: '2026-12-24' },
  {
    id: 6,
    title: 'Hybrid Finance Analyst',
    location: 'Reading, Hybrid',
    min: 88000,
    max: 94000,
    posted: '2026-12-10'
  }
];
const SIMILAR: Advert[] = [
  {
    id: 7,
    title: 'Finance Manager',
    location: 'Leeds',
    min: 105000,
    max: 120000,
    posted: '2026-12-21'
  },
  {
    id: 8,
    title: 'Finance Business Partner',
    location: 'Hub Office 3',
    min: 90000,
    max: 99000,
    posted: '2026-12-19'
  }
];

const JOBS = {
  mean: 95000,
  count: EXACT.length + SIMILAR.length,
  provider: 'reed',
  results: EXACT.map(advert),
  similarResults: SIMILAR.map(advert)
};

type ComparisonBody = {
  country: string;
  title: string;
  soc: string | null;
  socResolved: boolean;
  overrideSalary: number | null;
  items: { id: string; locationName: string; salaryMin: number | null; salaryMax: number | null }[];
};

/** What the endpoint answers for ME, from the real shared calculation. */
const compare = (
  items: ComparisonBody['items'],
  salary: number = ME.salary
): Record<string, AdvertComparison | null> => {
  const place = placeContextOf(ME)!;
  return Object.fromEntries(
    items.map((item) => [
      item.id,
      computeAdvertComparison(
        { salary, place, studentLoan: null, pensionPct: null, pensionMethod: null },
        {
          salaryMin: item.salaryMin,
          salaryMax: item.salaryMax,
          place: PLACES[item.locationName] ?? { kind: 'unresolved' },
          rentByRegion: RENT,
          typicalByRegion: TYPICAL,
          socMatched: true
        }
      )
    ])
  );
};
const expected = (id: number, salary?: number): AdvertComparison => {
  const all = [...EXACT, ...SIMILAR].find((item) => item.id === id)!;
  return compare(
    [{ id: String(id), locationName: all.location, salaryMin: all.min, salaryMax: all.max }],
    salary
  )[String(id)]!;
};

/** As the card shows a difference: `+£310`, `−£140` (a true minus), `£0`. */
const signed = (value: number): string => {
  const rounded = Math.round(value) + 0;
  const amount = `£${Math.abs(rounded).toLocaleString('en-GB')}`;
  return rounded > 0 ? `+${amount}` : rounded < 0 ? `\u2212${amount}` : amount;
};

type Mocks = { bodies: ComparisonBody[] };

const mockPages = async (
  page: Page,
  { salary = true, comparisonsFail = false }: { salary?: boolean; comparisonsFail?: boolean } = {}
): Promise<Mocks> => {
  const mocks: Mocks = { bodies: [] };
  await mockAll(page, { profile: { ...ME, salary: salary ? ME.salary : null } });
  await page.route('**/api/market-data/jobs**', (route) => route.fulfill({ json: JOBS }));
  await page.route('**/api/engine/benchmark**', (route) => route.fulfill({ json: benchmark() }));
  await page.route('**/api/user/**', (route) => route.fulfill({ json: { success: true } }));
  await page.route('**/api/market-data/update-match**', (route) =>
    route.fulfill({ json: { success: true } })
  );
  // registered after mockAll, so it answers before mockAll's /api/account router
  await page.route('**/api/account/job-comparisons', async (route: Route) => {
    const body = route.request().postDataJSON() as ComparisonBody;
    mocks.bodies.push(body);
    if (comparisonsFail) {
      return route.fulfill({ status: 503, json: { statusMessage: 'Temporarily unavailable.' } });
    }
    if (!salary && body.overrideSalary === null) {
      return route.fulfill({ json: { supported: true, status: 'missing_salary' } });
    }
    const pay = body.overrideSalary ?? ME.salary;
    return route.fulfill({
      json: {
        supported: true,
        status: 'ready',
        resolvedSoc: '2422',
        comparisons: compare(body.items, pay),
        you: { salary: pay, workRegion: 'London', livingRegion: 'South East' }
      }
    });
  });
  return mocks;
};

const percentiles = (p50: number): Record<string, number | null> => ({
  mean: p50,
  p10: null,
  p25: null,
  p50,
  p75: null,
  p90: null
});
const benchmark = (): unknown => ({
  resolution: {
    soc: '2422',
    title: 'Finance and investment analysts and advisers',
    method: 'synonym',
    confidence: 0.95,
    alternatives: [],
    industry: null
  },
  baselines: {
    macroNational: percentiles(38000),
    macroRegional: percentiles(36000),
    microNational: percentiles(64000),
    microRegional: percentiles(56000),
    officialTitle: 'Finance and investment analysts and advisers',
    dataYear: 2026
  },
  basis: 'regional',
  economics: {
    country: 'UK',
    regionGss: 'E12000002',
    regionName: 'North West',
    taxRegion: 'rUK',
    cpih: { month: '2026-10', annualChangePct: 3.4 },
    rent: { month: '2026-10', average: 1010, gss: 'E08000003', name: 'Manchester', level: 'lad' },
    housePrice: {
      month: '2026-09',
      average: 260000,
      gss: 'E08000003',
      name: 'Manchester',
      level: 'lad'
    },
    atRoleMedian: null,
    payChangeYoY: null,
    payYear: 2026
  },
  live: null,
  score: null
});

const navigateClientSide = async (page: Page, path: string): Promise<void> => {
  await page.evaluate(async (target) => {
    const nuxtRoot = document.querySelector('#__nuxt');
    // @ts-expect-error -- __vue_app__ is Vue's internal hook, not a typed DOM property
    const router = nuxtRoot?.__vue_app__?.config?.globalProperties?.$router;
    await router?.push(target);
  }, path);
};

const noSideScroll = async (page: Page): Promise<void> => {
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth
  );
  expect(overflow).toBeLessThanOrEqual(0);
};

const JOBS_PATH = '/jobs/finance-analyst/uk/london';
const SALARY_PATH = '/salary/finance-analyst/uk/manchester';

const cardIds = async (page: Page, tier: 'exact' | 'similar'): Promise<string[]> =>
  page
    .getByTestId(`jobs-tier-${tier}`)
    .locator('[data-job-id]')
    .evaluateAll((cards) => cards.map((card) => card.getAttribute('data-job-id') ?? ''));

for (const viewport of [
  { width: 1280, height: 800 },
  { width: 390, height: 844 }
]) {
  test.describe(`at ${viewport.width}px`, () => {
    test.use({ viewport });

    test('/jobs compares every advert with a signed-in salary', async ({ page }) => {
      const mocks = await mockPages(page);
      await signInTo(page, '/account');
      await navigateClientSide(page, JOBS_PATH);

      const summary = page.getByTestId('jobs-compared');
      await expect(summary).toBeVisible();
      await expect(page.getByTestId('jobs-compared-with')).toContainText(
        'Compared with your £95,000 · you work in London · you live in South East'
      );
      // every advert across both groups; the salary-less one counts but never pays more
      const priced = [...EXACT, ...SIMILAR].filter((item) => item.max > 0);
      const paysMore = priced.filter((item) => item.max > ME.salary).length;
      const paysMoreTile = page.getByTestId('jobs-compared-pays-more');
      await expect(paysMoreTile).toContainText(String(paysMore));
      await expect(paysMoreTile).toContainText('of 8 adverts');
      const biggest = Math.max(...priced.map((item) => expected(item.id).payDiffAnnual));
      await expect(page.getByTestId('jobs-compared-biggest-rise')).toContainText(signed(biggest));

      // a move: Manchester, against London pay and South East rent
      const manchester = expected(1);
      const card1 = page.getByTestId('job-card-1');
      await expect(card1.getByTestId('role-band')).toContainText(
        signed(manchester.takeHomeDiffMonthly)
      );
      await expect(card1.getByTestId('role-figure-pay')).toContainText(
        signed(manchester.payDiffAnnual)
      );
      await expect(card1.getByTestId('role-figure-after-rent')).toContainText(
        signed(manchester.afterRentDiffMonthly!)
      );
      await expect(card1.getByTestId('role-figure-after-rent')).toContainText('North West');
      await expect(card1.getByTestId('role-figure-typical')).toContainText('£56,000');

      // remote: no move, set against typical pay where they work
      const card3 = page.getByTestId('job-card-3');
      await expect(card3.getByTestId('role-figure-after-rent')).toContainText('No move: same rent');
      await expect(card3.getByTestId('role-figure-typical')).toContainText('London');

      // Northern Ireland: the UK-wide typical figure, said so
      await expect(page.getByTestId('job-card-4').getByTestId('role-figure-typical')).toContainText(
        'Typical in the UK: £61,200'
      );
      // a hybrid advert is placed by its town: Reading is in the South East, where they live
      await expect(
        page.getByTestId('job-card-6').getByTestId('role-figure-after-rent')
      ).toContainText('No move: same rent');
      // can't be placed: a dash and why
      await expect(
        page.getByTestId('job-card-8').getByTestId('role-figure-after-rent')
      ).toContainText("Can't place this advert in a region");
      // no salary: the card as it is signed out, last in its group
      await expect(page.getByTestId('job-card-5').getByTestId('role-band')).toHaveCount(0);
      await expect(page.getByTestId('job-card-5')).toContainText('Salary not provided');
      expect((await cardIds(page, 'exact')).at(-1)).toBe('5');

      // the title was matched once; nothing personal went with the adverts
      expect(mocks.bodies[0]).toMatchObject({ country: 'UK', soc: null, socResolved: false });
      expect(JSON.stringify(mocks.bodies[0])).not.toContain('95000');
      await expect(page).toHaveURL(new RegExp(`${JOBS_PATH}$`));
      await noSideScroll(page);
    });

    test('/jobs filters and sorts each group on its own', async ({ page }) => {
      await mockPages(page);
      await signInTo(page, '/account');
      await navigateClientSide(page, JOBS_PATH);
      await expect(page.getByTestId('jobs-compared')).toBeVisible();

      await page.getByTestId('jobs-compared-sort').selectOption('biggest_rise');
      const rises = (ids: number[]): number[] =>
        [...ids].sort((a, b) => expected(b).payDiffAnnual - expected(a).payDiffAnnual);
      expect(await cardIds(page, 'exact')).toEqual([...rises([1, 2, 3, 4, 6]).map(String), '5']);
      expect(await cardIds(page, 'similar')).toEqual(rises([7, 8]).map(String));

      await page.getByTestId('jobs-compared-sort').selectOption('newest');
      // newest first, the salary-less advert last whatever its date
      expect(await cardIds(page, 'exact')).toEqual(['4', '2', '1', '3', '6', '5']);

      await page.getByTestId('jobs-compared-sort').selectOption('after_rent');
      const afterRent = await cardIds(page, 'exact');
      expect(afterRent[0]).toBe(
        String(
          [1, 2, 3, 4, 6].sort(
            (a, b) => expected(b).afterRentDiffMonthly! - expected(a).afterRentDiffMonthly!
          )[0]
        )
      );

      await page.getByTestId('jobs-filter-no_move').click();
      // London (where they work), remote and Reading (where they live)
      expect((await cardIds(page, 'exact')).sort()).toEqual(['2', '3', '6']);
      await expect(page.getByTestId('jobs-tier-similar')).toHaveCount(0);

      await page.getByTestId('jobs-filter-worth_move').click();
      const worth = [1, 4, 7].filter((id) => expected(id).afterRentDiffMonthly! > 0).map(String);
      const shown = async (tier: 'exact' | 'similar'): Promise<string[]> =>
        (await page.getByTestId(`jobs-tier-${tier}`).count()) ? cardIds(page, tier) : [];
      expect([...(await shown('exact')), ...(await shown('similar'))].sort()).toEqual(worth.sort());

      await page.getByTestId('jobs-filter-all').click();
      expect(await cardIds(page, 'exact')).toHaveLength(6);
      await expect(page).toHaveURL(new RegExp(`${JOBS_PATH}$`));
      await noSideScroll(page);
    });
  });
}

test('/jobs looks as it does today signed out', async ({ page }) => {
  await page.route('**/api/market-data/jobs**', (route) => route.fulfill({ json: JOBS }));
  await page.route(/google-analytics\.com|googletagmanager\.com/, (route) => route.abort());
  let compared = 0;
  await page.route('**/api/account/job-comparisons', (route) => {
    compared++;
    return route.abort();
  });
  await page.goto('/');
  await page.getByRole('button', { name: 'Decline' }).click();
  await navigateClientSide(page, JOBS_PATH);
  await expect(page.getByTestId('job-card-1')).toBeVisible();
  await expect(page.getByTestId('jobs-compared')).toHaveCount(0);
  await expect(page.getByTestId('role-band')).toHaveCount(0);
  expect(compared).toBe(0);
});

test('/jobs looks as it does today signed in without a salary', async ({ page }) => {
  await mockPages(page, { salary: false });
  await signInTo(page, '/account');
  await navigateClientSide(page, JOBS_PATH);
  await expect(page.getByTestId('job-card-1')).toBeVisible();
  await expect(page.getByTestId('jobs-compared')).toHaveCount(0);
  await expect(page.getByTestId('role-band')).toHaveCount(0);
});

test('/jobs keeps the plain cards when the comparison fails', async ({ page }) => {
  await mockPages(page, { comparisonsFail: true });
  await signInTo(page, '/account');
  await navigateClientSide(page, JOBS_PATH);
  await expect(page.getByTestId('job-card-1')).toBeVisible();
  await expect(page.getByTestId('jobs-compared')).toHaveCount(0);
});

for (const viewport of [
  { width: 1280, height: 800 },
  { width: 390, height: 844 }
]) {
  test(`a salary page uses the saved salary, never in the URL, at ${viewport.width}px`, async ({
    page
  }) => {
    await page.setViewportSize(viewport);
    const mocks = await mockPages(page);
    await signInTo(page, '/account');
    await navigateClientSide(page, SALARY_PATH);

    await expect(page.getByTestId('saved-salary-heading')).toContainText(
      'Using your saved salary: £95,000'
    );
    await expect(page.getByTestId('saved-salary')).toContainText(
      'Living costs below are for Manchester, with yours (South East) alongside.'
    );
    // the living costs use it, with their own region beside the page's
    await expect(page.getByTestId('living-costs-take-home-yours')).toContainText('£95,000');
    await expect(page.getByTestId('living-costs-rent-home')).toContainText('South East');
    // the job cards carry the same four figures
    await expect(page.getByTestId('role-band').first()).toBeVisible();
    await expect(page).not.toHaveURL(/compare=/);

    // something that isn't a salary says so, and changes nothing
    await page.getByTestId('saved-salary-input').fill('lots');
    await page.getByTestId('saved-salary-input').press('Enter');
    await expect(page.getByTestId('saved-salary-invalid')).toContainText('Type a yearly salary');

    // another figure for this visit only: the figures follow it, the URL and profile don't
    await page.getByTestId('saved-salary-input').fill('£110,000');
    await page.getByTestId('saved-salary-input').press('Enter');
    await expect(page.getByTestId('saved-salary-heading')).toContainText(
      'Trying £110,000 for this visit'
    );
    await expect(page.getByTestId('saved-salary-invalid')).toHaveCount(0);
    await expect(page.getByTestId('living-costs-take-home-yours')).toContainText('£110,000');
    await expect.poll(() => mocks.bodies.at(-1)?.overrideSalary).toBe(110000);
    await expect(page).not.toHaveURL(/compare=/);

    await page.getByTestId('saved-salary-reset').click();
    await expect(page.getByTestId('saved-salary-heading')).toContainText(
      'Using your saved salary: £95,000'
    );
    await expect(page).not.toHaveURL(/compare=/);
    await noSideScroll(page);
  });
}

// openspec us-take-home-living: a US page uses the saved salary too while US accounts are on,
// converted at today's rate for someone paid in pounds
test('a US salary page uses the saved salary in dollars signed in', async ({ page }) => {
  const mocks = await mockPages(page);
  await signInTo(page, '/account');
  await navigateClientSide(page, '/salary/finance-analyst/usa?compare=70000');
  await expect(page.locator('h1').first()).toContainText('Finance Analyst');
  await expect(page.getByTestId('saved-salary-heading')).toContainText(
    'Using your saved salary: $120,650'
  );
  await expect(page.getByTestId('saved-salary-converted')).toContainText('European Central Bank');
  // the saved figure never goes in the URL (a ?compare they arrived with is left as it was)
  expect(page.url()).not.toContain('120650');
  expect(mocks.bodies).toHaveLength(0);
});

test('a US salary page is unchanged signed in with US accounts off', async ({ page }) => {
  await mockPages(page);
  await switchUsAccountsOff(page);
  await signInTo(page, '/account');
  await navigateClientSide(page, '/salary/finance-analyst/usa?compare=70000');
  await expect(page.locator('h1').first()).toContainText('Finance Analyst');
  await page.waitForLoadState('networkidle');
  await expect(page.getByTestId('saved-salary')).toHaveCount(0);
  await expect(page).toHaveURL(/compare=70000/);
});

test('"Jobs for you" goes to the saved job where they work', async ({ page }) => {
  await mockPages(page);
  await signInTo(page, '/account/living');
  const href = `/jobs/senior-finance-analyst/uk/london`;
  await expect(page.getByTestId('living-jobs-link')).toHaveAttribute('href', href);
  await navigateClientSide(page, '/account');
  await expect(page.getByTestId('money-card-jobs')).toHaveAttribute('href', href);
});
