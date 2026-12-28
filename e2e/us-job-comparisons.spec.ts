import { expect, test } from '@playwright/test';
import type { Page, Route } from '@playwright/test';
import type { AdvertComparison, AdvertPlace } from '../shared/utils/jobComparison';
import { calculateUsTakeHome } from '../shared/utils/usTakeHomePay';
import { mockAll, PROFILE, signInTo } from './support/consumerCv';
import {
  answerComparisons,
  type ComparedProfile,
  type ComparisonBody,
  type ComparisonFigures,
  NATIONAL,
  signedMoney
} from './support/jobComparisons';
import { switchUsAccountsOff } from './support/usAccounts';

// openspec us-job-comparisons (10d): Jooble's US adverts compared with a signed-in user, as 9b does
// for the UK, and adverts in the other country compared as a move there in the user's own
// currency. Every endpoint is mocked: /api/account/** and Firebase through e2e/support/consumerCv.ts,
// the jobs and benchmark endpoints here, and the comparison endpoint answers with the real shared
// calculation (e2e/support/jobComparisons.ts) over fixed places, rents and typical pay. Nothing
// reaches Jooble, Reed, the ECB or Google Analytics, and the cookie banner is answered with
// Decline (CODE_STANDARDS §10).

const US = 'http://ami-us.localhost:3000';
const RATE = { usdPerGbp: 1.27, date: '2026-12-24' };

// Maya works and lives in California on $142,000, filing single, 5% into a 401(k)
const MAYA: Partial<typeof PROFILE> & ComparedProfile = {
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
// Liz lives and works in the South East on £95,000, with 5% into a pension
const LIZ: typeof PROFILE & ComparedProfile = {
  ...PROFILE,
  country: 'uk',
  pensionPct: 5,
  pensionMethod: 'salary_sacrifice'
};

const state = (gss: string, name: string): AdvertPlace => ({
  kind: 'region',
  region: { gss, name }
});
// Where the server places each US advert (server/utils/consumer/resolveAdvertPlace.ts, unit-tested
// there): "City, ST", a state name, Washington DC, remote, and the whole country or a territory
// unplaced
const FIGURES: ComparisonFigures = {
  places: {
    'Austin, TX': state('US-TX', 'Texas'),
    California: state('US-CA', 'California'),
    'Washington DC': state('US-DC', 'District of Columbia'),
    Remote: { kind: 'remote' },
    'Dallas, TX': state('US-TX', 'Texas'),
    'Seattle, WA': state('US-WA', 'Washington'),
    London: state('E12000007', 'London'),
    Manchester: state('E12000002', 'North West')
  },
  rent: {
    'US-CA': 2160,
    'US-TX': 1400,
    'US-DC': 1900,
    'US-WA': 1800,
    E12000008: 1480, // South East
    E12000007: 2250, // London
    E12000002: 1010 // North West
  },
  typical: {
    'US-CA': { annualPay: 151000, national: false },
    'US-TX': { annualPay: 128000, national: false },
    'US-DC': { annualPay: 140000, national: false },
    E12000007: { annualPay: 72000, national: false },
    E12000002: { annualPay: 56000, national: false },
    [NATIONAL]: { annualPay: 133000, national: true }
  },
  rate: RATE
};

type Advert = {
  id: number;
  location: string;
  min: number;
  max: number;
  posted: string;
  period?: 'hour';
  raw?: string;
};
const advert = (item: Advert): Record<string, unknown> => ({
  id: item.id,
  title: `Software Developer ${item.id}`,
  description: 'Building web services',
  category: { label: 'IT Jobs', tag: 'it-jobs' },
  company: { display_name: `Company ${item.id}` },
  location: { display_name: item.location, area: [item.location] },
  salary_min: item.min,
  salary_max: item.max,
  ...(item.raw ? { raw_salary: item.raw } : {}),
  ...(item.period ? { salary_period: item.period } : {}),
  contract_time: 'full-time',
  contract_type: 'permanent',
  redirect_url: `https://example.com/job/${item.id}`,
  provider: 'jooble',
  posted_at: item.posted
});

const US_ADVERTS: Advert[] = [
  { id: 1, location: 'Austin, TX', min: 150000, max: 165000, posted: '2026-12-20' },
  { id: 2, location: 'California', min: 140000, max: 150000, posted: '2026-12-22' },
  { id: 3, location: 'Washington DC', min: 155000, max: 170000, posted: '2026-12-18' },
  { id: 4, location: 'Remote', min: 135000, max: 145000, posted: '2026-12-23' },
  { id: 5, location: 'United States', min: 145000, max: 150000, posted: '2026-12-21' },
  { id: 6, location: 'San Juan, PR', min: 120000, max: 130000, posted: '2026-12-19' },
  // "$60 / hour", turned into full-time yearly pay when it was fetched
  {
    id: 7,
    location: 'Dallas, TX',
    min: 124800,
    max: 124800,
    posted: '2026-12-17',
    period: 'hour',
    raw: '$60 / hour'
  },
  { id: 8, location: 'Seattle, WA', min: 0, max: 0, posted: '2026-12-24' }
];
const UK_ADVERTS: Advert[] = [
  { id: 11, location: 'London', min: 90000, max: 98000, posted: '2026-12-22' },
  { id: 12, location: 'Manchester', min: 70000, max: 80000, posted: '2026-12-20' }
];

const jobsAnswer = (adverts: Advert[]): unknown => ({
  mean: 140000,
  count: adverts.length,
  provider: 'jooble',
  results: adverts.map(advert),
  similarResults: []
});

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
    cpi: null,
    rent: { year: 2024, average: 2160, stateName: 'California' },
    homeValue: { year: 2024, average: 795000, stateName: 'California' },
    atRoleMedian: null,
    payChangeYoY: null,
    payYear: 2025
  },
  live: null,
  score: null
};

type Mocks = { bodies: ComparisonBody[] };

const mockPages = async (
  page: Page,
  {
    profile,
    adverts = US_ADVERTS,
    rateFails = false
  }: { profile: ComparedProfile & Partial<typeof PROFILE>; adverts?: Advert[]; rateFails?: boolean }
): Promise<Mocks> => {
  const mocks: Mocks = { bodies: [] };
  await mockAll(page, { profile, exchangeRate: RATE });
  await page.route('**/api/market-data/jobs**', (route) =>
    route.fulfill({ json: jobsAnswer(adverts) })
  );
  await page.route('**/api/engine/benchmark**', (route) => route.fulfill({ json: usEngine }));
  await page.route('**/api/user/**', (route) => route.fulfill({ json: { success: true } }));
  await page.route('**/api/market-data/update-match**', (route) =>
    route.fulfill({ json: { success: true } })
  );
  // registered after mockAll, so it answers before mockAll's /api/account router
  await page.route('**/api/account/job-comparisons', async (route: Route) => {
    const body = route.request().postDataJSON() as ComparisonBody;
    mocks.bodies.push(body);
    // no exchange rate today: the reader's opaque 503
    const crossCurrency = (profile.country === 'usa') !== (body.country === 'USA');
    if (rateFails && crossCurrency) {
      return route.fulfill({
        status: 503,
        json: { statusMessage: 'Exchange rate data temporarily unavailable.' }
      });
    }
    return route.fulfill({ json: answerComparisons(profile, body, FIGURES, '15-1252') });
  });
  return mocks;
};

/** What the endpoint answers for an advert, from the same calculation. */
const expected = (
  profile: ComparedProfile,
  country: 'UK' | 'USA',
  item: Advert,
  overrideSalary: number | null = null
): AdvertComparison =>
  answerComparisons(
    profile,
    {
      country,
      overrideSalary,
      items: [
        {
          id: String(item.id),
          locationName: item.location,
          salaryMin: item.min,
          salaryMax: item.max,
          salaryPeriod: item.period ?? null,
          contractTime: 'full-time'
        }
      ]
    },
    FIGURES,
    '15-1252'
  ).comparisons[String(item.id)]!;

const usAdvert = (id: number): Advert => US_ADVERTS.find((item) => item.id === id)!;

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

const cardIds = async (page: Page): Promise<string[]> =>
  page
    .getByTestId('jobs-tier-exact')
    .locator('[data-job-id]')
    .evaluateAll((cards) => cards.map((card) => card.getAttribute('data-job-id') ?? ''));

const US_JOBS = '/jobs/software-developer/usa/california';
const US_SALARY = '/salary/software-developer/usa/california';

const usd = (value: number): string => `$${Math.round(value).toLocaleString('en-US')}`;

for (const viewport of [
  { width: 1280, height: 800 },
  { width: 390, height: 844 }
]) {
  test.describe(`at ${viewport.width}px`, () => {
    test.use({ viewport });

    test('US adverts are compared with someone in the US, in dollars', async ({ page }) => {
      const mocks = await mockPages(page, { profile: MAYA });
      await signInTo(page, '/account', US);
      await navigateClientSide(page, US_JOBS);

      await expect(page.getByTestId('jobs-compared')).toBeVisible();
      await expect(page.getByTestId('jobs-compared-with')).toContainText(
        'Compared with your $142,000 · you work in California'
      );
      // same currency: no rate line
      await expect(page.getByTestId('jobs-compared-rate')).toHaveCount(0);

      // "City, ST": a move to Texas, in dollars
      const austin = expected(MAYA, 'USA', usAdvert(1));
      const card1 = page.getByTestId('job-card-1');
      await expect(card1.getByTestId('role-band')).toContainText(
        signedMoney(austin.takeHomeDiffMonthly!, 'USD')
      );
      await expect(card1.getByTestId('role-figure-pay')).toContainText(
        signedMoney(austin.payDiffAnnual, 'USD')
      );
      await expect(card1.getByTestId('role-figure-after-rent')).toContainText('Texas');
      await expect(card1.getByTestId('role-figure-typical')).toContainText('$128,000');
      // a state name, where she lives: no move
      await expect(
        page.getByTestId('job-card-2').getByTestId('role-figure-after-rent')
      ).toContainText('No move: same rent');
      // Washington DC is DC, never Washington state
      await expect(
        page.getByTestId('job-card-3').getByTestId('role-figure-after-rent')
      ).toContainText('District of Columbia');
      // remote: no move, typical pay where she works
      const card4 = page.getByTestId('job-card-4');
      await expect(card4.getByTestId('role-figure-after-rent')).toContainText('No move: same rent');
      await expect(card4.getByTestId('role-figure-typical')).toContainText('California');
      // the whole country and a territory can't be placed in a state
      for (const id of [5, 6]) {
        await expect(
          page.getByTestId(`job-card-${id}`).getByTestId('role-figure-after-rent')
        ).toContainText("Can't place this advert in a state");
      }
      // hourly: compared as full-time pay, and said so
      await expect(page.getByTestId('job-card-7').getByTestId('role-hourly-note')).toContainText(
        'From $60 an hour'
      );
      // no salary: the plain card, last
      await expect(page.getByTestId('job-card-8').getByTestId('role-band')).toHaveCount(0);
      expect((await cardIds(page)).at(-1)).toBe('8');

      expect(mocks.bodies[0]).toMatchObject({ country: 'USA', soc: null, socResolved: false });
      expect(mocks.bodies[0]!.items.find((item) => item.id === '7')).toMatchObject({
        salaryPeriod: 'hour'
      });
      expect(JSON.stringify(mocks.bodies[0])).not.toContain('142000');
      await expect(page).toHaveURL(new RegExp(`${US_JOBS}$`));
      await noSideScroll(page);
    });

    test('US adverts filter and sort as UK ones do', async ({ page }) => {
      await mockPages(page, { profile: MAYA });
      await signInTo(page, '/account', US);
      await navigateClientSide(page, US_JOBS);
      await expect(page.getByTestId('jobs-compared')).toBeVisible();

      const priced = [1, 2, 3, 4, 5, 6, 7];
      await page.getByTestId('jobs-compared-sort').selectOption('biggest_rise');
      const byRise = [...priced].sort(
        (a, b) =>
          expected(MAYA, 'USA', usAdvert(b)).payDiffAnnual -
          expected(MAYA, 'USA', usAdvert(a)).payDiffAnnual
      );
      expect(await cardIds(page)).toEqual([...byRise.map(String), '8']);

      await page.getByTestId('jobs-compared-sort').selectOption('newest');
      expect(await cardIds(page)).toEqual(['4', '2', '5', '1', '6', '3', '7', '8']);

      await page.getByTestId('jobs-compared-sort').selectOption('after_rent');
      const best = [...priced]
        .filter((id) => expected(MAYA, 'USA', usAdvert(id)).afterRentDiffMonthly !== null)
        .sort(
          (a, b) =>
            expected(MAYA, 'USA', usAdvert(b)).afterRentDiffMonthly! -
            expected(MAYA, 'USA', usAdvert(a)).afterRentDiffMonthly!
        )[0];
      expect((await cardIds(page))[0]).toBe(String(best));

      await page.getByTestId('jobs-filter-no_move').click();
      expect((await cardIds(page)).sort()).toEqual(['2', '4']);
      await page.getByTestId('jobs-filter-pays_more').click();
      const paysMore = priced.filter((id) => expected(MAYA, 'USA', usAdvert(id)).payDiffAnnual > 0);
      expect((await cardIds(page)).sort()).toEqual(paysMore.map(String).sort());
      await page.getByTestId('jobs-filter-all').click();
      expect(await cardIds(page)).toHaveLength(8);
      await expect(page).toHaveURL(new RegExp(`${US_JOBS}$`));
      await noSideScroll(page);
    });

    test('a US salary page compares its job cards with her saved salary', async ({ page }) => {
      const mocks = await mockPages(page, { profile: MAYA });
      await signInTo(page, '/account', US);
      await navigateClientSide(page, US_SALARY);

      await expect(page.getByTestId('saved-salary-heading')).toContainText(
        'Using your saved salary: $142,000'
      );
      await expect(page.getByTestId('role-band').first()).toBeVisible();
      await expect(page.getByTestId('role-band').first()).toContainText('$');
      await expect(page.getByTestId('salary-jobs-rate')).toHaveCount(0);

      await page.getByTestId('saved-salary-input').fill('$200,000');
      await page.getByTestId('saved-salary-input').press('Enter');
      await expect(page.getByTestId('saved-salary-heading')).toContainText('Trying $200,000');
      await expect.poll(() => mocks.bodies.at(-1)?.overrideSalary).toBe(200000);
      await expect(page.getByTestId('living-costs-take-home-yours')).toContainText('$200,000');
      expect(page.url()).not.toContain('200000');
      await noSideScroll(page);
    });
  });
}

test('US adverts count as a move for someone in the UK, in pounds at the ECB rate', async ({
  page
}) => {
  const mocks = await mockPages(page, { profile: LIZ });
  await signInTo(page, '/account', US);
  await navigateClientSide(page, US_JOBS);

  await expect(page.getByTestId('jobs-compared-with')).toContainText('Compared with your £95,000');
  const rate = page.getByTestId('jobs-compared-rate');
  await expect(rate).toContainText('European Central Bank');
  // the US site writes dates the US way
  await expect(rate).toContainText('Dec 24, 2026');
  // a move to Texas, worked out in pounds, with her 5% pension carried across as a 401(k)
  const austin = expected(LIZ, 'USA', usAdvert(1));
  expect(austin).toMatchObject({ isMove: true, homeCurrency: 'GBP', advertCurrency: 'USD' });
  const card1 = page.getByTestId('job-card-1');
  await expect(card1.getByTestId('role-band')).toContainText(
    signedMoney(austin.takeHomeDiffMonthly!)
  );
  await expect(card1.getByTestId('role-figure-pay')).toContainText(
    signedMoney(austin.payDiffAnnual)
  );
  // remote, in the other country: no move (taxed where she lives), against the US-wide typical pay
  await expect(page.getByTestId('job-card-4').getByTestId('role-figure-typical')).toContainText(
    'Typical in the US'
  );
  // can't be placed in a state: no take-home, since we don't know whose taxes it would be
  const card5 = page.getByTestId('job-card-5');
  await expect(card5.getByTestId('role-band')).toContainText('–');
  await expect(card5.getByTestId('role-band-reason')).toContainText(
    "Can't place this advert in a state"
  );
  expect(mocks.bodies[0]).toMatchObject({ country: 'USA' });
  await expect(page).toHaveURL(new RegExp(`${US_JOBS}$`));
});

test('a US salary page carries her UK pension across as a 401(k)', async ({ page }) => {
  await mockPages(page, { profile: LIZ });
  await signInTo(page, '/account', US);
  await navigateClientSide(page, US_SALARY);

  const converted = Math.round(LIZ.salary * RATE.usdPerGbp);
  await expect(page.getByTestId('saved-salary-heading')).toContainText(
    `Using your saved salary: ${usd(converted)}`
  );
  await expect(page.getByTestId('saved-salary')).toContainText('pension or 401(k) percentage');
  await expect(page.getByTestId('living-costs-take-home-yours')).toContainText(
    usd(calculateUsTakeHome({ gross: converted, state: 'US-CA', retirement401kPct: 5 }).netMonthly)
  );
  // her settings carried across aren't called her saved US ones
  await expect(page.getByTestId('living-costs-us-saved')).toHaveCount(0);
  // the job cards, compared in pounds, name the rate they were converted at
  await expect(page.getByTestId('role-band').first()).toContainText('£');
  await expect(page.getByTestId('salary-jobs-rate')).toContainText('European Central Bank');
});

test('UK adverts count as a move for someone in the US, in dollars', async ({ page }) => {
  await mockPages(page, { profile: MAYA, adverts: UK_ADVERTS });
  await signInTo(page, '/account', US);
  await navigateClientSide(page, '/jobs/software-developer/uk/london');

  await expect(page.getByTestId('jobs-compared-with')).toContainText('Compared with your $142,000');
  await expect(page.getByTestId('jobs-compared-rate')).toContainText('European Central Bank');
  const london = expected(MAYA, 'UK', UK_ADVERTS[0]!);
  expect(london).toMatchObject({ isMove: true, homeCurrency: 'USD' });
  await expect(page.getByTestId('job-card-11').getByTestId('role-figure-pay')).toContainText(
    signedMoney(london.payDiffAnnual, 'USD')
  );
});

test('with no exchange rate today, the other country keeps its plain cards', async ({ page }) => {
  const mocks = await mockPages(page, { profile: LIZ, rateFails: true });
  await signInTo(page, '/account', US);
  await navigateClientSide(page, US_JOBS);
  await expect(page.getByTestId('job-card-1')).toBeVisible();
  await expect.poll(() => mocks.bodies.length).toBeGreaterThan(0);
  await expect(page.getByTestId('jobs-compared')).toHaveCount(0);
  await expect(page.getByTestId('role-band')).toHaveCount(0);
});

test('"Jobs for you" goes to her saved job in her state', async ({ page }) => {
  await mockPages(page, { profile: MAYA });
  await signInTo(page, '/account/living', US);
  await expect(page.getByTestId('living-jobs-link')).toHaveAttribute('href', US_JOBS);
  await navigateClientSide(page, '/account');
  await expect(page.getByTestId('money-card-jobs')).toHaveAttribute('href', US_JOBS);
});

test('US adverts are not compared while US accounts are off', async ({ page }) => {
  const mocks = await mockPages(page, { profile: LIZ });
  await switchUsAccountsOff(page);
  await signInTo(page, '/account');
  await navigateClientSide(page, US_JOBS);
  await expect(page.getByTestId('job-card-1')).toBeVisible();
  await page.waitForLoadState('networkidle');
  await expect(page.getByTestId('jobs-compared')).toHaveCount(0);
  await expect(page.getByTestId('role-band')).toHaveCount(0);
  expect(mocks.bodies).toHaveLength(0);
});
