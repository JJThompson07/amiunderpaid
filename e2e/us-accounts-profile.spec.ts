import { expect, test } from '@playwright/test';
import type { Page, Route } from '@playwright/test';
import {
  type ConsumerAccountProfile,
  type ConsumerCurrency,
  defaultCurrencyForCountry,
  placeCountryOf,
  resolvePlaceByCode
} from '../shared/utils/consumerAccount';
import { computeMoneyAndPlace, computeUsMoneyAndPlace } from '../shared/utils/moneyAndPlace';
import { computeUsRegionsRanking } from '../shared/utils/regionsRanking';
import { US_MONEY_FIGURES, US_STATE_FIGURES } from './support/consumerCv';
import { switchUsAccountsOff } from './support/usAccounts';
import { blockAnalytics, declineAnalyticsFor } from './support/analytics';

// US accounts (openspec us-accounts-profile, task 8.2): a US-only account on amiunderpaid.com
// (Jordan) and one that works in California but lives in the North West (Sam), from onboarding
// to the dashboard and salary history, with both switches on as every e2e build has them; then
// the switch off. Firebase Auth, Firestore, Algolia, the engine, the exchange rate and every
// /api/account/** call are mocked: nothing reaches Firebase, Algolia, BLS, the ECB, Reed, Jooble
// or Google Analytics.
// cspell:ignore algolianet

const US = 'http://ami-us.localhost:3000';
const UK = 'http://localhost:3000';
const EMAIL = 'e2e-us@example.com';
const UID = 'e2e-us-uid';
const US_GROUP = 'Software Developers';
const UK_GROUP = 'Programmers and software development professionals';
// what the mocked match-title lookup knows, by country
const MATCHES: Record<string, { id_code: string; group_name: string }[]> = {
  USA: [{ id_code: '15-1252', group_name: US_GROUP }],
  UK: [{ id_code: '2134', group_name: UK_GROUP }]
};
const GROUP_NAMES: Record<string, string> = { '15-1252': US_GROUP, '2134': UK_GROUP };
// today's rate, as the server works it out from the ECB's euro rates: $1 = £0.7874
const RATE = { source: 'ECB', usdPerGbp: 1.27, date: '2026-12-24' };

const VIEWPORTS = [
  { name: 'desktop', size: { width: 1280, height: 900 } },
  { name: 'phone', size: { width: 390, height: 844 } }
];

const base64url = (value: object): string =>
  Buffer.from(JSON.stringify(value)).toString('base64url');

// The SDK decodes (never verifies) the ID token for its expiry and claims
const idToken = (): string => {
  const now = Math.floor(Date.now() / 1000);
  return [
    base64url({ alg: 'RS256', typ: 'JWT' }),
    base64url({
      iss: 'https://securetoken.google.com/e2e',
      aud: 'e2e',
      auth_time: now,
      user_id: UID,
      sub: UID,
      iat: now,
      exp: now + 3600,
      email: EMAIL,
      email_verified: true,
      firebase: { identities: { email: [EMAIL] }, sign_in_provider: 'password' }
    }),
    'signature'
  ].join('.');
};

const emptyProfile = (displayName: string | null): ConsumerAccountProfile => {
  const now = new Date().toISOString();
  return {
    uid: UID,
    displayName,
    country: 'uk',
    salary: null,
    payCurrency: 'GBP',
    paidSalary: null,
    salaryConversion: null,
    jobTitle: null,
    socCode: null,
    matchedRole: null,
    homeSocCode: null,
    homeMatchedRole: null,
    location: null,
    locationGss: null,
    homeLocation: null,
    homeLocationGss: null,
    liveWhereYouWork: false,
    studentLoan: null,
    pensionPct: null,
    pensionMethod: null,
    // US take-home settings (openspec us-take-home-living): unset until chosen
    filingStatus: null,
    retirement401kPct: null,
    payDataConsent: false,
    payDataConsentAt: null,
    freeCvReadUsedAt: null,
    freeCvReadDepth: null,
    defaultAiDepth: null,
    pdfName: null,
    reportStyle: 'bold',
    aiProfileConsentAt: null,
    scoreUsage: null,
    createdAt: now,
    updatedAt: now
  };
};

/** Jordan: works and lives in California, paid in dollars. */
const JORDAN: Partial<ConsumerAccountProfile> = {
  displayName: 'Jordan',
  country: 'usa',
  salary: 142000,
  paidSalary: 142000,
  payCurrency: 'USD',
  jobTitle: 'Software engineer',
  socCode: '15-1252',
  matchedRole: US_GROUP,
  location: 'California',
  locationGss: 'US-CA',
  liveWhereYouWork: true
};

/** Sam: works for a Californian company from the North West, paid in dollars. */
const SAM: Partial<ConsumerAccountProfile> = {
  displayName: 'Sam',
  country: 'usa',
  salary: 74800,
  paidSalary: 95000,
  payCurrency: 'USD',
  salaryConversion: { usdPerGbp: 1.27, rateDate: '2026-12-24', calculatedAmount: 74803 },
  jobTitle: 'Software engineer',
  socCode: '15-1252',
  matchedRole: US_GROUP,
  homeSocCode: '2134',
  homeMatchedRole: UK_GROUP,
  location: 'California',
  locationGss: 'US-CA',
  homeLocation: 'North West',
  homeLocationGss: 'E12000002'
};

// California's BLS figures for Software Developers, and the North West's ONS ones
const CALIFORNIA = {
  typicalPay: 151960,
  lowMark: 92000,
  highMark: 239000,
  markKind: 'decile',
  jobGroupName: US_GROUP,
  areaName: 'California',
  accountLocation: 'California',
  basis: 'regional',
  dataYear: 2024,
  source: 'bls'
};

const usPay = (profile: ConsumerAccountProfile): Record<string, unknown> => {
  const paid = profile.paidSalary ?? profile.salary ?? 0;
  const work = {
    ...CALIFORNIA,
    salary: paid,
    currency: 'USD',
    comparedSalary: paid,
    comparedCurrency: 'USD',
    difference: paid - CALIFORNIA.typicalPay,
    fxUsed: null
  };
  const cross = !!profile.homeLocationGss && placeCountryOf(profile.homeLocationGss) === 'uk';
  const homeSalary = profile.salary ?? paid;
  return {
    status: 'ready',
    work,
    home: cross
      ? {
          salary: paid,
          currency: 'USD',
          comparedSalary: homeSalary,
          comparedCurrency: 'GBP',
          typicalPay: 52000,
          lowMark: 33000,
          highMark: 70000,
          markKind: 'decile',
          difference: homeSalary - 52000,
          jobGroupName: UK_GROUP,
          areaName: 'North West',
          accountLocation: 'North West',
          basis: 'regional',
          dataYear: 2025,
          source: 'ons',
          fxUsed: {
            fromCurrency: 'USD',
            toCurrency: 'GBP',
            usdPerGbp: 1.27,
            rateDate: '2026-12-24',
            when: 'saved'
          }
        }
      : null,
    homeNeedsJobGroup: false,
    crossCountrySummary: cross
      ? { home: 'high', work: 'low', homeArea: 'North West', workArea: 'California' }
      : null,
    paidSalary: paid,
    payCurrency: profile.payCurrency,
    homeSalary,
    homeCurrency: cross ? 'GBP' : 'USD',
    salaryConversion: profile.salaryConversion
  };
};

type HistoryView = {
  id: string;
  amount: number;
  currency?: ConsumerCurrency;
  homeAmount?: number;
  date: string;
  source: string;
  roleTitle: null;
  converted: boolean;
  rateUsed: { usdPerGbp: number; date: string } | null;
};

/** Sam's salary history, newest first: two in pounds, then two in dollars, converted. */
const SAM_HISTORY: HistoryView[] = [
  {
    id: 'h4',
    amount: 95000,
    currency: 'USD',
    homeAmount: 74800,
    date: '2026-12-24T10:00:00.000Z',
    source: 'settings',
    roleTitle: null,
    converted: true,
    rateUsed: { usdPerGbp: 1.27, date: '2026-12-24' }
  },
  {
    id: 'h3',
    amount: 92000,
    currency: 'USD',
    homeAmount: 71900,
    date: '2026-06-14T10:00:00.000Z',
    source: 'settings',
    roleTitle: null,
    converted: true,
    rateUsed: { usdPerGbp: 1.2796, date: '2026-06-14' }
  },
  {
    id: 'h2',
    amount: 62000,
    date: '2026-01-12T10:00:00.000Z',
    source: 'settings',
    roleTitle: null,
    converted: false,
    rateUsed: null
  },
  {
    id: 'h1',
    amount: 58000,
    date: '2025-01-06T10:00:00.000Z',
    source: 'onboarding',
    roleTitle: null,
    converted: false,
    rateUsed: null
  }
];

type Mocks = {
  /** Every /api/account/** request, as `METHOD path`, with its JSON body. */
  calls: { call: string; body: unknown }[];
};

const mockAll = async (
  page: Page,
  {
    existing = null as Partial<ConsumerAccountProfile> | null,
    history = [] as HistoryView[],
    rateFails = false
  } = {}
): Promise<Mocks> => {
  const mocks: Mocks = { calls: [] };
  // CI runs a production build pointed at the live GA property (CODE_STANDARDS §10)
  await blockAnalytics(page);
  await page.route(/firestore\.googleapis\.com/, (route) => route.abort());
  await page.route(/algolia\.net|algolianet\.com/, (route) => route.abort());
  await page.route(/identitytoolkit\.googleapis\.com|securetoken\.googleapis\.com/, (route) =>
    route.abort()
  );
  const session = {
    idToken: idToken(),
    email: EMAIL,
    refreshToken: 'refresh-token',
    expiresIn: '3600',
    localId: UID
  };
  await page.route(/accounts:signUp/, (route) =>
    route.fulfill({ json: { kind: 'identitytoolkit#SignupNewUserResponse', ...session } })
  );
  await page.route(/accounts:signInWithPassword/, (route) =>
    route.fulfill({
      json: { kind: 'identitytoolkit#VerifyPasswordResponse', registered: true, ...session }
    })
  );
  await page.route(/accounts:lookup/, (route) =>
    route.fulfill({
      json: {
        users: [
          {
            localId: UID,
            email: EMAIL,
            emailVerified: true,
            providerUserInfo: [{ providerId: 'password', email: EMAIL, federatedId: EMAIL }],
            createdAt: String(Date.now()),
            lastLoginAt: String(Date.now())
          }
        ]
      }
    })
  );
  await page.route(/securetoken\.googleapis\.com/, (route) =>
    route.fulfill({
      json: {
        access_token: idToken(),
        id_token: idToken(),
        expires_in: '3600',
        token_type: 'Bearer',
        refresh_token: 'refresh-token',
        user_id: UID
      }
    })
  );
  await page.route('**/api/__session', (route) => route.fulfill({ status: 200, body: '' }));
  await page.route(/\/api\/engine\/match-title/, (route) => {
    const country = new URL(route.request().url()).searchParams.get('country') ?? 'UK';
    return route.fulfill({ json: { matches: MATCHES[country] ?? [] } });
  });

  let profile: ConsumerAccountProfile | null = existing
    ? { ...emptyProfile(null), ...existing }
    : null;
  const json = (route: Route, body: unknown, status = 200): Promise<void> =>
    route.fulfill({ status, json: body });
  await page.route(/\/api\/account(\/|$)/, async (route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    const method = request.method();
    const body = request.postData() ? request.postDataJSON() : null;
    mocks.calls.push({ call: `${method} ${path}`, body });
    if (!request.headers().authorization?.startsWith('Bearer ')) {
      return json(route, { statusMessage: 'Sign in to continue.' }, 401);
    }
    if (path === '/api/account/verify-email') {
      return json(route, { sent: false, alreadyVerified: true });
    }
    if (path === '/api/account/exchange-rate') {
      return rateFails
        ? json(route, { statusMessage: 'Temporarily unavailable.' }, 503)
        : json(route, RATE);
    }
    if (path === '/api/account/cv') {
      return json(route, { cvs: [] });
    }
    if (path === '/api/account/cv/versions') {
      return json(route, { versions: [] });
    }
    if (path === '/api/account/pay') {
      return profile?.salary
        ? json(route, usPay(profile))
        : json(route, { status: 'missing_salary' });
    }
    // "How far your pay goes": the US calculation for anyone living in the US (openspec
    // us-take-home-living), the UK one for the North West (the work place's typical pay isn't
    // read for a US job)
    if (path === '/api/account/money-and-place') {
      if (!profile) {
        return json(route, { statusMessage: 'Not found.' }, 404);
      }
      if (profile.liveWhereYouWork || !profile.homeLocationGss) {
        return json(route, computeUsMoneyAndPlace({ ...US_MONEY_FIGURES, profile, entries: [] }));
      }
      return json(
        route,
        computeMoneyAndPlace({
          profile,
          typicalPay: null,
          rent: { average: 875, month: '2026-10' },
          housePrice: { average: 215000, month: '2026-09' },
          cpih: { series: [], latest: null },
          entries: []
        })
      );
    }
    // the 51-state ranking for anyone living in the US; Sam lives in the UK, where the UK
    // ranking is the regions-ranking spec's
    if (path === '/api/account/regions-ranking') {
      return profile && (profile.liveWhereYouWork || !profile.homeLocationGss)
        ? json(route, computeUsRegionsRanking({ profile, states: US_STATE_FIGURES }))
        : json(route, { status: 'unsupported_country' });
    }
    if (path === '/api/account/salary-history' && method === 'GET') {
      const home = profile?.homeLocationGss ? 'GBP' : 'USD';
      return json(route, { entries: history, dismissal: null, homeCurrency: home });
    }
    if (path !== '/api/account') {
      return json(route, { statusMessage: 'Not found.' }, 404);
    }
    if (method === 'POST') {
      const created = !profile;
      profile ??= emptyProfile((body as { displayName?: string } | null)?.displayName ?? null);
      return json(route, { profile, created }, created ? 201 : 200);
    }
    if (method === 'GET') {
      return profile ? json(route, { profile }) : json(route, { statusMessage: 'Not found.' }, 404);
    }
    if (method === 'PATCH' && profile) {
      const { workRegionGss, homeRegionGss, ...patch } = body as Partial<ConsumerAccountProfile> & {
        workRegionGss?: string;
        homeRegionGss?: string | null;
      };
      const work = resolvePlaceByCode(workRegionGss ?? profile.locationGss, { allowUs: true });
      const home =
        homeRegionGss === undefined
          ? undefined
          : resolvePlaceByCode(homeRegionGss, { allowUs: true });
      const country = work?.country ?? profile.country;
      const next: ConsumerAccountProfile = {
        ...profile,
        ...patch,
        country,
        payCurrency: patch.payCurrency ?? defaultCurrencyForCountry(country),
        // the server names the matched roles from their codes
        matchedRole: GROUP_NAMES[patch.socCode ?? profile.socCode ?? ''] ?? null,
        homeMatchedRole: GROUP_NAMES[patch.homeSocCode ?? profile.homeSocCode ?? ''] ?? null,
        location: work?.name ?? null,
        locationGss: work?.gss ?? null,
        ...(home !== undefined
          ? {
              homeLocation: home?.name ?? null,
              homeLocationGss: home?.gss ?? null,
              ...(home ? { liveWhereYouWork: false } : {})
            }
          : {})
      };
      // a confirmed gross in another currency keeps the rate it was worked out at
      next.salaryConversion =
        next.payCurrency ===
        (next.homeLocationGss && !next.liveWhereYouWork
          ? defaultCurrencyForCountry(placeCountryOf(next.homeLocationGss) ?? country)
          : defaultCurrencyForCountry(country))
          ? null
          : {
              usdPerGbp: RATE.usdPerGbp,
              rateDate: RATE.date,
              calculatedAmount: Math.round((next.paidSalary ?? 0) / RATE.usdPerGbp)
            };
      profile = next;
      return json(route, { profile });
    }
    return json(route, { statusMessage: 'Not found.' }, 404);
  });
  return mocks;
};

/** Analytics declined on both sites before the first page loads (never accepted: CODE_STANDARDS §10). */
const declineCookies = (page: Page): Promise<void> => declineAnalyticsFor(page, [UK, US]);

const signUp = async (
  page: Page,
  origin: string,
  name: string,
  residents = 'Paid features are only available to people who live in the UK or the US.'
): Promise<void> => {
  await declineCookies(page);
  await page.goto(`${origin}/account/signup`);
  // the page renders only in the browser: filling waits for it, where an expect gives up after
  // 5 s (missed once on a loaded Firefox run, BACKLOG 1 Jan 2027)
  await page.getByLabel('Display name').fill(name);
  // who the paid features are for (Josh, 26 Dec 2026)
  await expect(page.getByTestId('signup-residents-note')).toContainText(residents);
  await page.getByLabel('Email', { exact: true }).fill(EMAIL);
  await page.getByLabel('Password').fill('correct-horse');
  await page.getByRole('button', { name: 'Create account' }).click();
  await expect(page).toHaveURL(/\/account$/);
};

const signIn = async (page: Page, origin: string, path = '/account'): Promise<void> => {
  await declineCookies(page);
  await page.goto(`${origin}/account/login?redirect=${encodeURIComponent(path)}`);
  await page.getByLabel('Email', { exact: true }).fill(EMAIL);
  await page.getByLabel('Password').fill('correct-horse');
  await page.getByRole('button', { name: 'Log in', exact: true }).click();
  await expect(page).toHaveURL(new RegExp(`${path}$`));
};

/** The profile PATCH the onboarding form sent. */
const savedBody = (mocks: Mocks): Record<string, unknown> =>
  mocks.calls.find(({ call }) => call === 'PATCH /api/account')?.body as Record<string, unknown>;

for (const viewport of VIEWPORTS) {
  test.describe(`US accounts on a ${viewport.name}`, () => {
    test.use({ viewport: viewport.size });

    test('Jordan signs up on the US site and is paid in dollars by default', async ({ page }) => {
      const mocks = await mockAll(page);
      await signUp(page, US, 'Jordan');

      const onboarding = page.getByTestId('profile-onboarding');
      await expect(onboarding).toBeVisible();
      await onboarding.getByTestId('profile-job-title').fill('Software engineer');
      await onboarding.getByTestId('profile-location').selectOption('US-CA');
      await onboarding.getByTestId('profile-same-place').check();
      // "Paid in" follows where they live
      const currency = onboarding.getByTestId('profile-pay-currency');
      await expect(currency).toHaveValue('USD');
      await expect(currency.locator('option:checked')).toHaveText('US dollars ($)');
      await expect(onboarding.getByTestId('profile-pay-assumed')).toContainText(
        'because you live in California'
      );
      const salaryBox = onboarding.getByTestId('profile-salary').locator('input').first();
      await expect(salaryBox).toHaveAttribute('placeholder', '$45,000');
      await salaryBox.fill('142000');
      // paid where they live: nothing to convert
      await expect(onboarding.getByTestId('profile-conversion')).toHaveCount(0);
      await onboarding.getByTestId('profile-save').click();

      await expect(page.getByTestId('profile-summary')).toContainText(US_GROUP);
      expect(savedBody(mocks)).toMatchObject({
        jobTitle: 'Software engineer',
        socCode: '15-1252',
        workRegionGss: 'US-CA',
        liveWhereYouWork: true,
        paidSalary: 142000,
        payCurrency: 'USD',
        salary: 142000
      });
      // a US-only account never asks for a second job group
      expect(savedBody(mocks)).not.toHaveProperty('homeSocCode');
    });

    test('Sam works in California, lives in the North West, and confirms the gross in pounds', async ({
      page
    }) => {
      const mocks = await mockAll(page);
      await signUp(page, UK, 'Sam');

      const onboarding = page.getByTestId('profile-onboarding');
      await onboarding.getByTestId('profile-job-title').fill('Software engineer');
      await onboarding.getByTestId('profile-location').selectOption('US-CA');
      await onboarding.getByTestId('profile-home-location').selectOption('E12000002');
      // work and home are in different countries: the job is matched in both
      await expect(onboarding.getByTestId('profile-home-soc-match')).toBeVisible();
      // "Paid in" starts on where they live; Sam is paid in dollars, so says so
      const currency = onboarding.getByTestId('profile-pay-currency');
      await expect(currency).toHaveValue('GBP');
      await expect(onboarding.getByTestId('profile-pay-assumed')).toContainText(
        'because you live in North West'
      );
      await expect(onboarding.getByTestId('profile-conversion')).toHaveCount(0);
      await currency.selectOption('USD');
      await expect(onboarding.getByTestId('profile-pay-assumed')).toHaveCount(0);
      await onboarding.getByTestId('profile-salary').locator('input').first().fill('95000');

      // today's rate from European Central Bank figures, with its date
      const conversion = onboarding.getByTestId('profile-conversion');
      await expect(conversion.getByTestId('profile-conversion-preview')).toContainText(
        '$1 = £0.7874'
      );
      await expect(conversion.getByTestId('profile-conversion-preview')).toContainText(
        'European Central Bank'
      );
      await expect(conversion.getByTestId('profile-conversion-preview')).toContainText(
        '24 Dec 2026'
      );
      const home = conversion.getByTestId('profile-home-salary').locator('input').first();
      await expect(home).toHaveValue('74803');
      // the user knows their real gross: theirs is kept
      await home.fill('74800');
      await onboarding.getByTestId('profile-save').click();

      await expect(page.getByTestId('profile-summary')).toBeVisible();
      expect(savedBody(mocks)).toMatchObject({
        socCode: '15-1252',
        homeSocCode: '2134',
        workRegionGss: 'US-CA',
        homeRegionGss: 'E12000002',
        paidSalary: 95000,
        payCurrency: 'USD',
        salary: 74800
      });

      // both matches, each with its own Change, on the settings form
      await page.goto(`${UK}/account/settings`);
      // living in the UK: the UK take-home settings stay
      await expect(page.getByTestId('settings-take-home')).toBeVisible();
      const form = page.getByTestId('profile-form');
      await expect(form.getByTestId('profile-soc-match')).toContainText('US SOC 15-1252');
      await expect(form.getByTestId('profile-home-soc-match')).toContainText('UK SOC 2134');
      await expect(form.getByTestId('profile-change-role')).toBeVisible();
      await expect(form.getByTestId('profile-change-home-role')).toBeVisible();
      const settingsHome = form.getByTestId('profile-home-salary').locator('input').first();
      await expect(settingsHome).toHaveValue('74800');
      // a new figure suggests a new gross; going back puts the confirmed one back
      const paid = form.getByTestId('profile-salary').locator('input').first();
      await paid.fill('99000');
      await expect(settingsHome).toHaveValue('77953');
      await paid.fill('95000');
      await expect(settingsHome).toHaveValue('74800');
      // a new title asks about both matches, and Keep answers each
      await form.getByTestId('profile-job-title').fill('Lead software engineer');
      await expect(form.getByTestId('profile-match-confirm')).toBeVisible();
      await expect(form.getByTestId('profile-home-match-confirm')).toBeVisible();
      await form.getByTestId('profile-home-match-keep').click();
      await expect(form.getByTestId('profile-home-match-confirm')).toHaveCount(0);
      await expect(form.getByTestId('profile-home-soc-match')).toContainText('UK SOC 2134');
      // an open list belongs to its country: moving work to the UK closes it, and the home one
      await form.getByTestId('profile-change-role').click();
      await form.getByTestId('profile-change-home-role').click();
      await expect(form.locator('#profile-role-list')).toBeVisible();
      await expect(form.locator('#profile-home-role-list')).toBeVisible();
      await form.getByTestId('profile-location').selectOption('E12000002');
      await expect(form.locator('#profile-role-list')).toHaveCount(0);
      await expect(form.locator('#profile-home-role-list')).toHaveCount(0);
    });

    test("Jordan's dashboard compares with California in dollars, with the US money cards", async ({
      page
    }) => {
      await mockAll(page, { existing: JORDAN });
      await signIn(page, US);

      await expect(page.getByTestId('pay-card-salary')).toHaveText('$142,000');
      const card = page.getByTestId('pay-card');
      await expect(card.getByTestId('pay-card-source')).toContainText(
        'US Bureau of Labor Statistics'
      );
      await expect(card.getByTestId('pay-card-source')).toContainText('California');
      await expect(card.getByTestId('pay-card-bar')).toBeVisible();
      await expect(page.getByTestId('pay-card-home-section')).toHaveCount(0);
      // US take-home, rent and home value (openspec us-take-home-living), in dollars
      await expect(page.getByTestId('money-card-coming-soon')).toHaveCount(0);
      await expect(page.getByTestId('money-card-take-home')).toContainText('$');
      await expect(page.getByTestId('money-card-where')).toHaveText(
        'Where you live and work: California'
      );

      // the money pages are open to someone living in the US
      await page.goto(`${US}/account/living`);
      await expect(page.getByTestId('living-take-home-value')).toContainText('$');
      await expect(page.getByTestId('living-coming-soon')).toHaveCount(0);
      await page.goto(`${US}/account/regions`);
      await expect(page.getByTestId('regions-head-region')).toContainText('State');
    });

    test("Sam's dashboard shows the pounds gross, both places and the UK money card", async ({
      page
    }) => {
      await mockAll(page, { existing: SAM });
      await signIn(page, UK);

      await expect(page.getByTestId('pay-card-salary')).toHaveText('£74,800');
      // where they work, in dollars
      await expect(page.getByTestId('pay-card-comparison')).toContainText('$');
      // where they live, in pounds, and beyond the bar's top mark
      const home = page.getByTestId('pay-card-home-section');
      await expect(home).toContainText('Same job where you live');
      await expect(home.getByTestId('benchmark-bar-callout')).toHaveText(
        'Above the 90th percentile: £74,800'
      );
      await expect(home.getByTestId('pay-card-home-fx')).toContainText('European Central Bank');
      await expect(page.getByTestId('pay-card-summary')).toHaveText(
        'Well paid for North West, but low for the same job in California.'
      );
      // living in the UK, "How far your pay goes" works as before
      await expect(page.getByTestId('money-card-figures')).toBeVisible();
      await expect(page.getByTestId('money-card-coming-soon')).toHaveCount(0);
    });

    test("Sam's salary history is drawn in pounds, with the dollar entries starred", async ({
      page
    }) => {
      await mockAll(page, { existing: SAM, history: SAM_HISTORY });
      await signIn(page, UK, '/account/progress');

      const salary = page.getByTestId('progress-salary');
      const points = salary.getByTestId('progress-chart-points');
      await expect(points).toContainText('£58k');
      await expect(points).toContainText('£71,900*');
      await expect(points).toContainText('£74,800*');
      await expect(points).not.toContainText('$');
      const notes = salary.getByTestId('progress-salary-note');
      await expect(notes.nth(0)).toHaveText(
        'Shown in pounds, because you live in the UK. Entries saved in dollars are converted at the rate on the day you saved them.'
      );
      await expect(notes.nth(1)).toHaveText(
        '* Saved in dollars: $92,000 on 14 Jun 2026 at $1 = £0.7815; $95,000 on 24 Dec 2026 at $1 = £0.7874 (rates from European Central Bank figures)'
      );
      await expect(notes.nth(2)).toHaveText('Up 29% since Jan 2025, measured in pounds.');
      // a tooltip on the growth line: part of the change can be the exchange rate
      const tip = salary.getByTestId('progress-salary-note-tip');
      await expect(tip).toHaveCount(0);
      await salary.getByTestId('progress-salary-note-tip-button').click();
      await expect(tip).toContainText('Part of this change can be the exchange rate');
      await page.keyboard.press('Escape');
      await expect(tip).toHaveCount(0);
    });
  });
}

test("Jordan's history on the US site has US-style dates", async ({ page }) => {
  await mockAll(page, {
    existing: JORDAN,
    history: [
      {
        id: 'j1',
        amount: 142000,
        currency: 'USD',
        homeAmount: 142000,
        date: '2026-12-24T10:00:00.000Z',
        source: 'onboarding',
        roleTitle: null,
        converted: false,
        rateUsed: null
      }
    ]
  });
  await signIn(page, US, '/account/progress');
  await expect(page.getByTestId('progress-history-item').first()).toContainText('Dec 24, 2026');
});

test('moving home to the UK in settings keeps a saved dollar salary in dollars and asks for pounds', async ({
  page
}) => {
  await mockAll(page, { existing: JORDAN });
  await signIn(page, US, '/account/settings');
  const form = page.getByTestId('profile-form');
  await expect(form.getByTestId('profile-pay-currency')).toHaveValue('USD');
  // a saved salary isn't an assumption any more
  await expect(form.getByTestId('profile-pay-assumed')).toHaveCount(0);
  await form.getByTestId('profile-same-place').uncheck();
  await form.getByTestId('profile-home-location').selectOption('E12000002');
  // still dollars, so the pounds gross is theirs to confirm
  await expect(form.getByTestId('profile-pay-currency')).toHaveValue('USD');
  await expect(form.getByTestId('profile-conversion')).toBeVisible();
});

test('after a save, going back to the saved pay puts the newly confirmed gross back', async ({
  page
}) => {
  await mockAll(page, { existing: SAM });
  await signIn(page, UK, '/account/settings');
  const form = page.getByTestId('profile-form');
  const home = form.getByTestId('profile-home-salary').locator('input').first();
  const paid = form.getByTestId('profile-salary').locator('input').first();
  await expect(home).toHaveValue('74800');
  // their payslip says £76,000 for the same $95,000
  await home.fill('76000');
  await form.getByTestId('profile-save').click();
  await expect(page.getByText('Profile saved').first()).toBeVisible();
  // a new figure suggests a new gross; going back restores the one just saved
  await paid.fill('99000');
  await expect(home).toHaveValue('77953');
  await paid.fill('95000');
  await expect(home).toHaveValue('76000');
});

test('living in the US, settings has the US take-home section, not the UK one', async ({
  page
}) => {
  await mockAll(page, { existing: JORDAN });
  await signIn(page, US, '/account/settings');
  await expect(page.getByTestId('settings-profile')).toBeVisible();
  await expect(page.getByTestId('us-take-home-form')).toBeVisible();
  await expect(page.locator('a[href="#take-home"]')).toHaveCount(1);
  await expect(page.getByTestId('take-home-student-loan')).toHaveCount(0);
});

test('the salary reminder asks for the gross in pounds, and says so when there is no rate', async ({
  page
}) => {
  // Sam's dollar salary is over a year old, and today's rate can't be read
  const old = new Date();
  old.setMonth(old.getMonth() - 13);
  await mockAll(page, {
    existing: SAM,
    rateFails: true,
    history: [{ ...SAM_HISTORY[0]!, date: old.toISOString() }]
  });
  await signIn(page, UK);
  const nudge = page.getByTestId('salary-nudge');
  await expect(nudge).toHaveAttribute('data-reason', 'year');
  await nudge.getByTestId('salary-nudge-input').fill('99000');
  const confirm = nudge.getByTestId('salary-nudge-confirm');
  await expect(confirm.getByTestId('salary-nudge-rate-failed')).toContainText(
    "We couldn't get today's exchange rate."
  );
  await expect(confirm.getByTestId('salary-nudge-preview')).toHaveCount(0);
  await expect(confirm.getByTestId('salary-nudge-home-input')).toBeVisible();
});

// the switch off, as a build without it would be (the results page's own on/off checks are in
// e2e/consumer-profile.spec.ts, where the engine is mocked)
test.describe('with US accounts switched off', () => {
  test('the profile form lists only UK regions, and asks for no currency', async ({ page }) => {
    await mockAll(page);
    await switchUsAccountsOff(page);
    await signUp(
      page,
      US,
      'Jordan',
      'Paid features are only available to people who live in the UK.'
    );
    const onboarding = page.getByTestId('profile-onboarding');
    const location = onboarding.getByTestId('profile-location');
    await expect(location.locator('option[value="E12000002"]')).toHaveCount(1);
    await expect(location.locator('option[value="US-CA"]')).toHaveCount(0);
    await expect(onboarding.getByTestId('profile-pay-currency')).toHaveCount(0);
  });
});
