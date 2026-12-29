import { expect, test } from '@playwright/test';
import type { Page, Route } from '@playwright/test';
import { UK_REGIONS } from '../shared/utils/gbRegions';
import { computeMoneyAndPlace } from '../shared/utils/moneyAndPlace';
import { ukPayReady } from './support/consumerCv';
import { switchUsAccountsOff } from './support/usAccounts';

// Consumer profile (openspec consumer-profile, task 8.1): the "Now what?" call to action on UK
// results, the header links, onboarding, settings and account deletion. Firebase Auth's REST
// endpoints, Firestore, Algolia, the engine and every /api/account/** call are mocked: nothing
// reaches Firebase, Algolia, Reed, Jooble or Google Analytics.
// cspell:ignore algolianet

const EMAIL = 'e2e-profile@example.com';
const UID = 'e2e-profile-uid';
const SOC_TITLE = 'Programmers and software development professionals';
const TYPED_TITLE = 'Senior Platform Engineer';
// what the mocked server's uk_job_groups lookup knows
const GROUP_NAMES: Record<string, string> = {
  '2134': SOC_TITLE,
  '2135': 'IT business analysts, architects and systems designers',
  '3131': 'IT operations technicians'
};

type Profile = {
  uid: string;
  displayName: string | null;
  country: 'uk';
  salary: number | null;
  payCurrency: 'GBP';
  paidSalary: number | null;
  salaryConversion: null;
  homeSocCode: string | null;
  homeMatchedRole: string | null;
  jobTitle: string | null;
  socCode: string | null;
  matchedRole: string | null;
  location: string | null;
  locationGss: string | null;
  homeLocation: string | null;
  homeLocationGss: string | null;
  liveWhereYouWork: boolean;
  studentLoan: 'plan1' | 'plan2' | 'plan4' | 'plan5' | 'postgraduate' | null;
  pensionPct: number | null;
  pensionMethod: 'salary_sacrifice' | 'net_pay' | 'relief_at_source' | null;
  payDataConsent: boolean;
  payDataConsentAt: string | null;
  createdAt: string;
  updatedAt: string;
};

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

const emptyProfile = (displayName: string | null): Profile => {
  const now = new Date().toISOString();
  return {
    uid: UID,
    displayName,
    country: 'uk',
    salary: null,
    // the server always sends these (openspec us-accounts-profile)
    payCurrency: 'GBP',
    paidSalary: null,
    salaryConversion: null,
    homeSocCode: null,
    homeMatchedRole: null,
    jobTitle: null,
    socCode: null,
    matchedRole: null,
    location: null,
    locationGss: null,
    homeLocation: null,
    homeLocationGss: null,
    liveWhereYouWork: false,
    studentLoan: null,
    pensionPct: null,
    pensionMethod: null,
    payDataConsent: false,
    payDataConsentAt: null,
    createdAt: now,
    updatedAt: now
  };
};

const COMPLETE: Partial<Profile> = {
  salary: 45000,
  jobTitle: TYPED_TITLE,
  socCode: '2134',
  matchedRole: SOC_TITLE,
  location: 'West Midlands',
  locationGss: 'E12000005'
};
// what a save with a work region and no home region sends (openspec money-and-place). With US
// accounts on, as in every e2e build, a save also sends the pay as paid and its currency
// (openspec us-accounts-profile)
const WEST_MIDLANDS = { workRegionGss: 'E12000005', liveWhereYouWork: false, homeRegionGss: null };

type Mocks = {
  /** Every /api/account/** request, as `METHOD path`, with its JSON body. */
  calls: { call: string; body: unknown }[];
  /** Every URL the page navigated to. */
  urls: string[];
};

const percentiles = (p50: number): Record<string, number> => ({
  mean: p50,
  p10: p50 * 0.6,
  p25: p50 * 0.8,
  p50,
  p75: p50 * 1.25,
  p90: p50 * 1.5
});

const mockAll = async (
  page: Page,
  { existing = null as Partial<Profile> | null, authDeleted = true } = {}
): Promise<Mocks> => {
  const mocks: Mocks = { calls: [], urls: [] };
  page.on('framenavigated', (frame) => {
    if (frame === page.mainFrame()) {
      mocks.urls.push(frame.url());
    }
  });

  // CI runs a production build pointed at the live GA property (CODE_STANDARDS §10)
  await page.route(/google-analytics\.com|googletagmanager\.com/, (route) => route.abort());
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
  // sign-in, and the password re-entry before deletion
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

  // the results page's engine and listings
  await page.route('**/api/engine/benchmark**', (route) =>
    route.fulfill({
      json: {
        resolution: {
          soc: '2134',
          title: SOC_TITLE,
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
          officialTitle: SOC_TITLE,
          dataYear: 2026
        },
        live: null,
        score: null,
        // the search's region, carried by "Now what?" (openspec money-and-place)
        economics: {
          country: 'UK',
          regionGss: 'E12000005',
          regionName: 'West Midlands',
          taxRegion: 'rUK',
          cpih: null,
          rent: null,
          housePrice: null,
          atRoleMedian: null,
          payChangeYoY: null,
          payYear: null
        }
      }
    })
  );
  await page.route('**/api/market-data/jobs**', (route) =>
    route.fulfill({ json: { mean: 0, count: 0, results: [], similarResults: [] } })
  );
  await page.route('**/api/user/**', (route) =>
    route.fulfill({ json: { id: 'mocked-id', success: true } })
  );
  await page.route('**/api/market-data/update-match**', (route) =>
    route.fulfill({ json: { success: true } })
  );
  await page.route('**/api/engine/match-title**', (route) =>
    route.fulfill({ json: { matches: [{ id_code: '2134', group_name: SOC_TITLE }] } })
  );

  let profile: Profile | null = existing ? { ...emptyProfile('Alex'), ...existing } : null;
  // salary history (openspec dashboard-history): a saved salary adds an entry, as the server does
  const salaryEntries: { id: string; amount: number; date: string; source: string }[] = [];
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
    // /account loads the saved CVs beside the profile (openspec saved-cvs): none here
    if (path === '/api/account/cv' && method === 'GET') {
      return json(route, { cvs: [] });
    }
    // and the career profile (openspec cv-confirm-form): none saved here
    if (path === '/api/account/cv/versions' && method === 'GET') {
      return json(route, { versions: [] });
    }
    // and the dashboard's pay card (openspec dashboard): official figures for the saved profile
    if (path === '/api/account/pay') {
      return profile?.salary
        ? json(
            route,
            ukPayReady({
              salary: profile.salary,
              typicalPay: 52000,
              lowMark: 41600,
              highMark: 65000,
              jobGroupName: SOC_TITLE,
              areaName: 'West Midlands',
              accountLocation: profile.location,
              basis: 'regional',
              dataYear: 2026
            })
          )
        : json(route, { status: 'missing_salary' });
    }
    // "How far your pay goes" (openspec money-and-place): the real calculation over fixed figures
    if (path === '/api/account/money-and-place') {
      return profile
        ? json(
            route,
            computeMoneyAndPlace({
              profile,
              typicalPay: { annualPay: 52000, national: false },
              rent: { average: 950, month: '2026-10' },
              housePrice: { average: 255000, month: '2026-09' },
              cpih: { series: [], latest: null },
              entries: []
            })
          )
        : json(route, { statusMessage: 'Not found.' }, 404);
    }
    // salary history and the nudge (openspec dashboard-history): never due here
    if (path === '/api/account/salary-history' && method === 'GET') {
      return json(route, { entries: salaryEntries, dismissal: null });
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
      const { workRegionGss, homeRegionGss, ...patch } = body as Partial<Profile> & {
        workRegionGss?: string;
        homeRegionGss?: string | null;
      };
      const region = (gss: string | null | undefined): { name: string; gss: string } | null =>
        UK_REGIONS.find((item) => item.gss === gss) ?? null;
      if (typeof patch.salary === 'number' && patch.salary !== profile.salary) {
        salaryEntries.unshift({
          id: `e2e-${salaryEntries.length + 1}`,
          amount: patch.salary,
          date: new Date().toISOString(),
          source: profile.salary === null ? 'onboarding' : 'settings'
        });
      }
      profile = {
        ...profile,
        ...patch,
        // the title is kept as typed; the server names the matched role from the SOC code
        ...(patch.socCode ? { matchedRole: GROUP_NAMES[patch.socCode] ?? null } : {}),
        // places are regions (openspec money-and-place), as the server resolves them
        ...(workRegionGss
          ? { location: region(workRegionGss)?.name ?? null, locationGss: workRegionGss }
          : {}),
        ...(homeRegionGss !== undefined
          ? {
              homeLocation: region(homeRegionGss)?.name ?? null,
              homeLocationGss: region(homeRegionGss)?.gss ?? null,
              ...(homeRegionGss ? { liveWhereYouWork: false } : {})
            }
          : {}),
        ...(patch.liveWhereYouWork ? { homeLocation: null, homeLocationGss: null } : {}),
        ...(patch.payDataConsent !== undefined && patch.payDataConsent !== profile.payDataConsent
          ? { payDataConsentAt: new Date().toISOString() }
          : {})
      };
      return json(route, { profile });
    }
    if (method === 'DELETE' && profile) {
      profile = null;
      return json(route, { deleted: true, authDeleted });
    }
    return json(route, { statusMessage: 'Not found.' }, 404);
  });
  return mocks;
};

const declineCookies = async (page: Page): Promise<void> => {
  const decline = page.getByRole('button', { name: 'Decline' });
  if (await decline.isVisible().catch(() => false)) {
    await decline.click();
  }
};

// results pages are reached client-side so the engine mock applies (the SSR call never reaches
// page.route)
const openResults = async (page: Page, path: string): Promise<void> => {
  await page.goto('/');
  await expect(page.locator('h1').first()).toContainText('Am I Underpaid');
  // waiting on the banner also waits for hydration, so the router below exists
  await page.getByRole('button', { name: 'Decline' }).click();
  await page.evaluate(async (target) => {
    const nuxtRoot = document.querySelector('#__nuxt');
    // @ts-expect-error -- __vue_app__ is Vue's internal hook, not a typed DOM property
    const router = nuxtRoot?.__vue_app__?.config?.globalProperties?.$router;
    await router?.push(target);
  }, path);
  await expect(page.locator('h1').first()).toContainText('Software Engineer', {
    ignoreCase: true
  });
};

const signIn = async (page: Page, path = '/account/login'): Promise<void> => {
  await page.goto(path);
  await declineCookies(page);
  await page.getByLabel('Email', { exact: true }).fill(EMAIL);
  await page.getByLabel('Password').fill('correct-horse');
  await page.getByRole('button', { name: 'Log in', exact: true }).click();
};

test('"Now what?" on a UK result carries the search into onboarding, never the URL', async ({
  page
}) => {
  const mocks = await mockAll(page);
  await openResults(page, '/salary/software-engineer/uk/warwick?compare=45000');

  const cta = page.getByTestId('now-what-cta');
  await expect(cta).toBeVisible();
  await cta.getByTestId('now-what-signup').click();
  await expect(page).toHaveURL(/\/account\/signup$/);

  await page.getByLabel('Display name').fill('Alex');
  await page.getByLabel('Email', { exact: true }).fill(EMAIL);
  await page.getByLabel('Password').fill('correct-horse');
  await page.getByRole('button', { name: 'Create account' }).click();
  await expect(page).toHaveURL(/\/account$/);

  const onboarding = page.getByTestId('profile-onboarding');
  await expect(onboarding).toBeVisible();
  // the searched title is kept as the job title; the resolved group is the matched role
  await expect(onboarding.getByTestId('profile-job-title')).toHaveValue(/^software engineer$/i);
  await expect(onboarding.getByTestId('profile-soc-match')).toContainText(SOC_TITLE);
  await expect(onboarding.getByTestId('profile-soc-match')).toContainText('SOC 2134');
  await expect(onboarding.getByTestId('profile-match-confirm')).toHaveCount(0);
  await expect(onboarding.getByTestId('profile-salary').locator('input').first()).toHaveValue(
    '45000'
  );
  // the search's region pre-fills "Where you work" (openspec money-and-place)
  await expect(onboarding.getByTestId('profile-location')).toHaveValue('E12000005');
  await expect(onboarding.getByTestId('profile-consent-input')).not.toBeChecked();
  await onboarding.getByTestId('profile-save').click();

  await expect(page.getByTestId('profile-summary')).toContainText(SOC_TITLE);
  await expect(page.getByTestId('profile-summary-salary')).toContainText('£45,000');
  const patch = mocks.calls.find(({ call }) => call === 'PATCH /api/account');
  expect(patch?.body).toEqual({
    jobTitle: expect.stringMatching(/^software engineer$/i),
    salary: 45000,
    paidSalary: 45000,
    payCurrency: 'GBP',
    socCode: '2134',
    ...WEST_MIDLANDS,
    payDataConsent: false
  });
  // the onboarding salary is the first history entry, read again without a reload
  // (openspec dashboard-history)
  await expect
    .poll(() => mocks.calls.filter(({ call }) => call === 'GET /api/account/salary-history').length)
    .toBe(2);
  // after the result page itself, the salary never appears in a URL
  const afterResults = mocks.urls.slice(mocks.urls.findIndex((url) => url.includes('/signup')));
  expect(afterResults.length).toBeGreaterThan(0);
  expect(afterResults.join(' ')).not.toContain('45000');
});

// US results (openspec us-accounts-profile): every e2e build has US accounts on
test('a US result offers "Now what?" and the account links while US accounts are on', async ({
  page
}) => {
  await mockAll(page);
  await openResults(page, '/salary/software-engineer/usa?compare=70000');
  await expect(page.getByTestId('now-what-cta')).toBeVisible();
  await expect(page.getByTestId('consumer-header-links')).toBeVisible();
});

test('"Now what?" on a US state result fills in the state as where you work', async ({ page }) => {
  await mockAll(page);
  // no figures for the state itself: the page falls back to national ones
  await page.route('**/api/engine/benchmark**', (route) =>
    route.fulfill({
      json: {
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
          microNational: percentiles(130000),
          microRegional: null,
          officialTitle: 'Software Developers',
          dataYear: 2026
        },
        live: null,
        score: null,
        economics: null
      }
    })
  );
  await openResults(page, '/salary/software-engineer/usa/california?compare=70000');
  await page.getByTestId('now-what-cta').getByTestId('now-what-signup').click();
  await expect(page).toHaveURL(/\/account\/signup$/);
  await page.getByLabel('Display name').fill('Alex');
  await page.getByLabel('Email', { exact: true }).fill(EMAIL);
  await page.getByLabel('Password').fill('correct-horse');
  await page.getByRole('button', { name: 'Create account' }).click();
  // the state comes from the page, even where its figures fell back to national ones
  await expect(page.getByTestId('profile-onboarding').getByTestId('profile-location')).toHaveValue(
    'US-CA'
  );
});

test('a US result shows neither "Now what?" nor the account links with US accounts off', async ({
  page
}) => {
  await mockAll(page);
  await switchUsAccountsOff(page);
  await openResults(page, '/salary/software-engineer/usa?compare=70000');
  await page.waitForLoadState('networkidle');
  await expect(page.getByTestId('now-what-cta')).toHaveCount(0);
  await expect(page.getByTestId('consumer-header-links')).toHaveCount(0);
});

test('the header offers Log in and Sign up, then My account and Sign out', async ({ page }) => {
  await mockAll(page, { existing: COMPLETE });
  await page.goto('/');
  await declineCookies(page);
  const links = page.getByTestId('consumer-header-links');
  await expect(links.getByTestId('header-log-in')).toHaveAttribute('href', '/account/login');
  await expect(links.getByTestId('header-sign-up')).toHaveAttribute('href', '/account/signup');

  await links.getByTestId('header-log-in').click();
  await expect(page).toHaveURL(/\/account\/login$/);
  await page.getByLabel('Email', { exact: true }).fill(EMAIL);
  await page.getByLabel('Password').fill('correct-horse');
  await page.getByRole('button', { name: 'Log in', exact: true }).click();
  await expect(page).toHaveURL(/\/account$/);

  await expect(links.getByTestId('header-my-account')).toHaveAttribute('href', '/account');
  await links.getByTestId('header-sign-out').click();
  await expect(links.getByTestId('header-log-in')).toBeVisible();
});

test('settings edits the profile, and the optional consent saves on its own', async ({ page }) => {
  const mocks = await mockAll(page, { existing: COMPLETE });
  await signIn(page, '/account/login?redirect=/account/settings');
  await expect(page).toHaveURL(/\/account\/settings$/);

  const form = page.getByTestId('settings-profile');
  await expect(form.getByTestId('profile-soc-match')).toContainText('SOC 2134');
  // the consent lives in Privacy and data now, not in the profile form (openspec account-layout)
  await expect(form.getByTestId('profile-consent-input')).toHaveCount(0);
  await form.getByTestId('profile-salary').locator('input').first().fill('52000');
  await form.getByTestId('profile-save').click();
  await expect(page.getByText('Profile saved.')).toBeVisible();
  expect(mocks.calls).toContainEqual({
    call: 'PATCH /api/account',
    body: {
      jobTitle: TYPED_TITLE,
      salary: 52000,
      paidSalary: 52000,
      payCurrency: 'GBP',
      socCode: '2134',
      ...WEST_MIDLANDS
    }
  });

  const consent = page.getByTestId('settings-privacy').getByTestId('profile-consent-input');
  await consent.check();
  await expect(consent).toBeEnabled();
  expect(mocks.calls).toContainEqual({
    call: 'PATCH /api/account',
    body: { payDataConsent: true }
  });
  await consent.uncheck();
  await expect(consent).toBeEnabled();
  expect(mocks.calls).toContainEqual({
    call: 'PATCH /api/account',
    body: { payDataConsent: false }
  });
});

test('a consent change that fails to save is put back', async ({ page }) => {
  await mockAll(page, { existing: COMPLETE });
  // registered after mockAll, so it answers first; everything else falls through
  await page.route(/\/api\/account$/, (route) =>
    route.request().method() === 'PATCH'
      ? route.fulfill({
          status: 503,
          json: { statusMessage: 'Something went wrong on our side. Please try again shortly.' }
        })
      : route.fallback()
  );
  await signIn(page, '/account/login?redirect=/account/settings');
  await expect(page).toHaveURL(/\/account\/settings$/);

  const consent = page.getByTestId('settings-privacy').getByTestId('profile-consent-input');
  await expect(consent).not.toBeChecked();
  await consent.check({ force: true });
  await expect(page.getByText('Something went wrong on our side.').first()).toBeVisible();
  await expect(consent).not.toBeChecked();
  await expect(consent).toBeEnabled();
});

test('account home links "Check your pay in full" to the profile\'s own result', async ({
  page
}) => {
  await mockAll(page, { existing: COMPLETE });
  await signIn(page);
  await expect(page).toHaveURL(/\/account$/);

  // the CV score step, the pay check and Define Your Path (openspec define-your-path); "Jobs
  // that match you" is a card, not a link
  const whatNext = page.getByTestId('what-next');
  await expect(whatNext.getByRole('link')).toHaveCount(3);
  await expect(whatNext.getByTestId('what-next-cv')).toHaveAttribute('href', '/account/cv');
  await expect(whatNext.getByTestId('what-next-paths')).toHaveAttribute('href', '/account/paths');
  await expect(whatNext.getByTestId('what-next-jobs')).toContainText('Coming soon');
  const href = await whatNext.getByTestId('what-next-check-pay').getAttribute('href');
  const url = new URL(href ?? '', 'http://localhost');
  // the typed title names the page and searches the listings; gov_id decides the pay comparison.
  // No ?compare: signed in, the salary page reads the saved salary (openspec jobs-and-salary-pages)
  expect(url.pathname).toBe('/salary/senior-platform-engineer/uk/west-midlands');
  expect(Object.fromEntries(url.searchParams)).toEqual({
    q: TYPED_TITLE,
    gov_id: '2134'
  });
});

// Algolia's job_titles and uk_job_groups answers for the matched-role tests (openspec
// profile-matched-role). Registered after mockAll, so it answers before mockAll's abort.
// a promise a test settles by hand, to hold a mocked response until the moment it needs
const deferred = (): { promise: Promise<void>; resolve: () => void } => {
  let resolve!: () => void;
  const promise = new Promise<void>((settle) => (resolve = settle));
  return { promise, resolve };
};

const mockAlgolia = async (page: Page): Promise<void> => {
  await page.route(/algolia\.net|algolianet\.com/, (route) => {
    const path = new URL(route.request().url()).pathname;
    const page0 = { nbHits: 0, page: 0, nbPages: 1, hitsPerPage: 20, processingTimeMS: 1 };
    if (/\/facets\//.test(path)) {
      return route.fulfill({ json: { facetHits: [], exhaustiveFacetsCount: true } });
    }
    if (path.includes('/indexes/job_titles/')) {
      return route.fulfill({
        json: {
          ...page0,
          hits: [
            {
              objectID: 't1',
              title: 'Platform Engineer',
              group: `${SOC_TITLE} (2134)`,
              soc: '2134'
            },
            {
              objectID: 't2',
              title: 'Site Reliability Engineer',
              group: `${GROUP_NAMES['3131']} (3131)`,
              soc: '3131'
            }
          ]
        }
      });
    }
    if (path.includes('/indexes/uk_job_groups/')) {
      return route.fulfill({
        json: {
          ...page0,
          hits: [{ objectID: 'g1', gov_id: '2135', group_name: GROUP_NAMES['2135'] }]
        }
      });
    }
    return route.abort();
  });
};

const fillWhereAndPay = async (form: ReturnType<Page['getByTestId']>): Promise<void> => {
  await form.getByTestId('profile-location').selectOption({ label: 'West Midlands' });
  await form.getByTestId('profile-salary').locator('input').first().fill('45000');
};

test.describe('the job title is kept as typed, with a separate matched role', () => {
  test('picking a suggested role group sets the match without overwriting the title', async ({
    page
  }) => {
    const mocks = await mockAll(page, { existing: {} });
    await mockAlgolia(page);
    await signIn(page);
    const form = page.getByTestId('profile-onboarding');
    await expect(form).toBeVisible();

    const title = form.getByTestId('profile-job-title');
    await title.fill(TYPED_TITLE);
    const suggestions = form.getByTestId('profile-role-suggestions');
    await expect(suggestions).toBeVisible();
    await suggestions.getByTestId('profile-role-suggestion').filter({ hasText: SOC_TITLE }).click();
    await expect(title).toHaveValue(TYPED_TITLE);
    await expect(form.getByTestId('profile-soc-match')).toContainText(SOC_TITLE);
    await expect(form.getByTestId('profile-soc-match')).toContainText('SOC 2134');

    await fillWhereAndPay(form);
    await form.getByTestId('profile-save').click();

    const summary = page.getByTestId('profile-summary');
    await expect(summary.getByTestId('profile-summary-job-title')).toHaveText(TYPED_TITLE);
    await expect(summary.getByTestId('profile-summary-matched-role')).toContainText(SOC_TITLE);
    await expect(summary.getByTestId('profile-summary-matched-role')).toContainText('SOC 2134');
    expect(mocks.calls.find(({ call }) => call === 'PATCH /api/account')?.body).toMatchObject({
      jobTitle: TYPED_TITLE,
      socCode: '2134'
    });
  });

  test('an ambiguous title opens the inline Change list, not a modal, and picking saves', async ({
    page
  }) => {
    const mocks = await mockAll(page, { existing: {} });
    await mockAlgolia(page);
    await page.route('**/api/engine/match-title**', (route) =>
      route.fulfill({
        json: {
          matches: [
            { id_code: '2134', group_name: SOC_TITLE },
            { id_code: '2135', group_name: GROUP_NAMES['2135'] }
          ]
        }
      })
    );
    await signIn(page);
    const form = page.getByTestId('profile-onboarding');
    await form.getByTestId('profile-job-title').fill('Platform Wrangler');
    await form.getByTestId('profile-job-title').press('Escape');
    await expect(form.getByTestId('profile-soc-empty')).toBeVisible();
    await fillWhereAndPay(form);
    await form.getByTestId('profile-save').click();

    const list = form.getByTestId('profile-role-list');
    await expect(list).toBeVisible();
    await expect(list.getByTestId('profile-role-list-heading')).toContainText('Platform Wrangler');
    await expect(page.getByRole('dialog')).toHaveCount(0);
    expect(mocks.calls.some(({ call }) => call === 'PATCH /api/account')).toBe(false);
    await list.getByTestId('profile-role-option').filter({ hasText: GROUP_NAMES['2135'] }).click();

    const summary = page.getByTestId('profile-summary');
    await expect(summary.getByTestId('profile-summary-job-title')).toHaveText('Platform Wrangler');
    await expect(summary.getByTestId('profile-summary-matched-role')).toContainText('SOC 2135');
    expect(mocks.calls.find(({ call }) => call === 'PATCH /api/account')?.body).toMatchObject({
      jobTitle: 'Platform Wrangler',
      socCode: '2135'
    });
  });

  test('settings "Change" lists the closest groups and searches the rest, keeping the title', async ({
    page
  }) => {
    const mocks = await mockAll(page, { existing: COMPLETE });
    await mockAlgolia(page);
    await signIn(page, '/account/login?redirect=/account/settings');
    const form = page.getByTestId('settings-profile');
    await form.getByTestId('profile-change-role').click();

    const list = form.getByTestId('profile-role-list');
    await expect(list.getByTestId('profile-role-current')).toContainText(SOC_TITLE);
    await expect(list.getByTestId('profile-role-option').first()).toContainText(
      GROUP_NAMES['3131']
    );
    await list.getByTestId('profile-role-search').fill('analyst');
    // Enter in the search box searches; it never saves the form behind the list
    await list.getByTestId('profile-role-search').press('Enter');
    await expect(list).toBeVisible();
    await expect(list.getByTestId('profile-role-search')).toHaveValue('analyst');
    expect(mocks.calls.some(({ call }) => call === 'PATCH /api/account')).toBe(false);
    const found = list.getByTestId('profile-role-option').filter({ hasText: GROUP_NAMES['2135'] });
    await found.click();
    await expect(list).toHaveCount(0);
    await expect(form.getByTestId('profile-soc-match')).toContainText('SOC 2135');
    await expect(form.getByTestId('profile-job-title')).toHaveValue(TYPED_TITLE);

    await form.getByTestId('profile-save').click();
    await expect(page.getByText('Profile saved.')).toBeVisible();
    // one save only: the Enter in the search box above saved nothing
    expect(mocks.calls.filter(({ call }) => call === 'PATCH /api/account')).toEqual([
      {
        call: 'PATCH /api/account',
        body: {
          jobTitle: TYPED_TITLE,
          salary: 45000,
          paidSalary: 45000,
          payCurrency: 'GBP',
          socCode: '2135',
          ...WEST_MIDLANDS
        }
      }
    ]);
  });

  test('editing the title asks whether the matched role still applies', async ({ page }) => {
    const mocks = await mockAll(page, { existing: COMPLETE });
    await mockAlgolia(page);
    await signIn(page, '/account/login?redirect=/account/settings');
    const form = page.getByTestId('settings-profile');
    const title = form.getByTestId('profile-job-title');
    const patches = (): unknown[] =>
      mocks.calls.filter(({ call }) => call === 'PATCH /api/account').map(({ body }) => body);

    await expect(form.getByTestId('profile-match-confirm')).toHaveCount(0);
    await title.fill('Staff Platform Engineer');
    await title.press('Escape');
    await expect(form.getByTestId('profile-match-confirm')).toBeVisible();
    await expect(form.getByTestId('profile-soc-match')).toContainText('SOC 2134');

    // saving before answering asks, with the current match first
    await form.getByTestId('profile-save').click();
    const list = form.getByTestId('profile-role-list');
    await expect(list.getByTestId('profile-role-current')).toContainText(SOC_TITLE);
    expect(patches()).toHaveLength(0);
    await list.getByTestId('profile-role-current').click();
    await expect(page.getByText('Profile saved.')).toBeVisible();
    expect(patches()).toEqual([
      {
        jobTitle: 'Staff Platform Engineer',
        salary: 45000,
        paidSalary: 45000,
        payCurrency: 'GBP',
        socCode: '2134',
        ...WEST_MIDLANDS
      }
    ]);

    // Keep confirms it, and Save goes straight through
    await title.fill('Principal Platform Engineer');
    await title.press('Escape');
    await form.getByTestId('profile-match-keep').click();
    await expect(form.getByTestId('profile-match-confirm')).toHaveCount(0);
    await form.getByTestId('profile-save').click();
    await expect.poll(() => patches().length).toBe(2);
    expect(patches()[1]).toEqual({
      jobTitle: 'Principal Platform Engineer',
      salary: 45000,
      paidSalary: 45000,
      payCurrency: 'GBP',
      socCode: '2134',
      ...WEST_MIDLANDS
    });
    await expect(form.getByTestId('profile-role-list')).toHaveCount(0);

    // Keep also answers a list that Save opened: it closes, and nothing saves until Save again
    // (wait for the last save to finish: the form is busy, and puts back the saved title, until then)
    await expect(form.getByTestId('profile-save')).toBeEnabled();
    await expect(title).toHaveValue('Principal Platform Engineer');
    await title.fill('Head of Platform');
    await title.press('Escape');
    await form.getByTestId('profile-save').click();
    await expect(form.getByTestId('profile-role-list')).toBeVisible();
    await form.getByTestId('profile-match-keep').click();
    await expect(form.getByTestId('profile-role-list')).toHaveCount(0);
    expect(patches()).toHaveLength(2);
    await form.getByTestId('profile-save').click();
    await expect.poll(() => patches().length).toBe(3);
    expect(patches()[2]).toMatchObject({ jobTitle: 'Head of Platform', socCode: '2134' });
  });

  test('a title search that answers after the text changed shows none of its groups', async ({
    page
  }) => {
    await mockAll(page, { existing: {} });
    await mockAlgolia(page);
    const oldHeld = deferred();
    const newHeld = deferred();
    const oldSent = deferred();
    const newSent = deferred();
    const titleHits = (title: string, group: string, soc: string): object => ({
      nbHits: 1,
      page: 0,
      nbPages: 1,
      hitsPerPage: 100,
      processingTimeMS: 1,
      hits: [{ objectID: soc, title, group: `${group} (${soc})`, soc }]
    });
    await page.route('**/indexes/job_titles/**', async (route) => {
      const body = route.request().postData() ?? '';
      if (body.includes('Software Dev')) {
        oldSent.resolve();
        await oldHeld.promise;
        return route.fulfill({ json: titleHits('Software Dev', 'Old software group', '1111') });
      }
      if (body.includes('Nurse Lead')) {
        newSent.resolve();
        await newHeld.promise;
        return route.fulfill({ json: titleHits('Nurse Lead', 'Nursing professionals', '2231') });
      }
      return route.fallback();
    });
    await signIn(page);
    const form = page.getByTestId('profile-onboarding');
    const title = form.getByTestId('profile-job-title');
    const suggestions = form.getByTestId('profile-role-suggestions');

    await title.fill('Software Dev');
    await oldSent.promise;
    await title.fill('Nurse Lead');
    const oldAnswered = page.waitForResponse(
      (r) => r.url().includes('job_titles') && !!r.request().postData()?.includes('Software Dev')
    );
    oldHeld.resolve();
    await oldAnswered;
    await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => r(null))));
    await expect(suggestions).toHaveCount(0);

    await newSent.promise;
    newHeld.resolve();
    await expect(suggestions).toContainText('Nursing professionals');
    await expect(suggestions).not.toContainText('Old software group');
  });

  test('a Change list opened twice shows the newer options, not a late answer to the first', async ({
    page
  }) => {
    await mockAll(page, { existing: {} });
    await mockAlgolia(page);
    const firstHeld = deferred();
    let matchCalls = 0;
    await page.route('**/api/engine/match-title**', async (route) => {
      matchCalls += 1;
      if (matchCalls === 1) {
        // the lookup behind "Choose", still loading when Save opens the list again
        await firstHeld.promise;
        return route.fulfill({
          json: { matches: [{ id_code: '1111', group_name: 'Late stale group' }] }
        });
      }
      return route.fulfill({
        json: {
          matches: [
            { id_code: '2134', group_name: SOC_TITLE },
            { id_code: '2135', group_name: GROUP_NAMES['2135'] }
          ]
        }
      });
    });
    await signIn(page);
    const form = page.getByTestId('profile-onboarding');
    const choose = form.getByTestId('profile-change-role');
    await form.getByTestId('profile-job-title').fill('Platform Wrangler');
    await form.getByTestId('profile-job-title').press('Escape');
    await expect(choose).toHaveAttribute('aria-expanded', 'false');
    await choose.click();
    const list = form.getByTestId('profile-role-list');
    await expect(list.getByTestId('profile-role-loading')).toBeVisible();
    await expect(choose).toHaveAttribute('aria-expanded', 'true');
    await expect(choose).toHaveAttribute('aria-controls', 'profile-role-list');

    await fillWhereAndPay(form);
    await form.getByTestId('profile-save').click();
    await expect.poll(() => matchCalls).toBe(2);
    await expect(list.getByTestId('profile-role-loading')).toHaveCount(0);
    await expect(
      list.getByTestId('profile-role-option').filter({ hasText: GROUP_NAMES['2135'] })
    ).toBeVisible();

    const firstAnswered = page.waitForResponse((r) => r.url().includes('/api/engine/match-title'));
    firstHeld.resolve();
    await firstAnswered;
    await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => r(null))));
    await expect(list).not.toContainText('Late stale group');
    await expect(
      list.getByTestId('profile-role-option').filter({ hasText: GROUP_NAMES['2135'] })
    ).toBeVisible();
  });
});

test.describe('the account pages at desktop and mobile widths', () => {
  type Box = { x: number; y: number; width: number; height: number };
  const box = async (page: Page, testId: string): Promise<Box> => {
    const found = await page.getByTestId(testId).boundingBox();
    expect(found).not.toBeNull();
    return found!;
  };

  test('desktop puts score beside pay and profile beside the CV card, and the settings menu beside the sections', async ({
    page
  }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await mockAll(page, { existing: COMPLETE });
    await signIn(page);
    await expect(page.getByTestId('profile-summary')).toBeVisible();
    await expect(page.getByTestId('pay-card-salary')).toBeVisible();
    const score = await box(page, 'cv-score-card');
    const pay = await box(page, 'pay-card');
    expect(score.x + score.width).toBeLessThanOrEqual(pay.x);
    expect(Math.abs(score.y - pay.y)).toBeLessThan(2);
    const profile = await box(page, 'profile-summary');
    const cv = await box(page, 'cv-card');
    expect(profile.x + profile.width).toBeLessThanOrEqual(cv.x);
    expect(Math.abs(profile.y - cv.y)).toBeLessThan(2);

    await page.goto('/account/settings');
    await expect(page.getByTestId('settings-profile')).toBeVisible();
    const nav = await box(page, 'settings-nav');
    const section = await box(page, 'settings-profile');
    expect(nav.x + nav.width).toBeLessThanOrEqual(section.x);
    const area = await box(page, 'profile-location');
    const salary = await box(page, 'profile-salary');
    expect(area.x + area.width).toBeLessThanOrEqual(salary.x);
  });

  test('mobile stacks the cards, and the settings menu is a row of chips above them', async ({
    page
  }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await mockAll(page, { existing: COMPLETE });
    await signIn(page);
    await expect(page.getByTestId('profile-summary')).toBeVisible();
    await expect(page.getByTestId('pay-card-salary')).toBeVisible();
    const banner = await box(page, 'account-home');
    const score = await box(page, 'cv-score-card');
    const pay = await box(page, 'pay-card');
    const profile = await box(page, 'profile-summary');
    const cv = await box(page, 'cv-card');
    const whatNext = await box(page, 'what-next');
    const progress = await box(page, 'progress-card');
    expect(banner.y + banner.height).toBeLessThanOrEqual(score.y);
    expect(score.y + score.height).toBeLessThanOrEqual(pay.y);
    expect(pay.y + pay.height).toBeLessThanOrEqual(profile.y);
    expect(profile.y + profile.height).toBeLessThanOrEqual(cv.y);
    expect(cv.y + cv.height).toBeLessThanOrEqual(whatNext.y);
    // Your progress after Your next move (openspec dashboard-history)
    expect(whatNext.y + whatNext.height).toBeLessThanOrEqual(progress.y);

    await page.goto('/account/settings');
    await expect(page.getByTestId('settings-profile')).toBeVisible();
    const chips = page.getByTestId('settings-nav').getByRole('link');
    // Account, Profile, Take-home pay (money-and-place), Privacy, AI depth (spend-credits), Delete
    await expect(chips).toHaveCount(6);
    const tops = await chips.evaluateAll((links) =>
      links.map((link) => Math.round(link.getBoundingClientRect().top))
    );
    expect(new Set(tops).size).toBe(1);
    const nav = await box(page, 'settings-nav');
    const first = await page.locator('#account').boundingBox();
    expect(nav.y + nav.height).toBeLessThanOrEqual(first!.y);
  });

  test('a fresh load of a settings section link scrolls to it once the profile loads', async ({
    page
  }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await mockAll(page, { existing: COMPLETE });
    await signIn(page);
    await expect(page.getByTestId('profile-summary')).toBeVisible();
    // a full load, so the Privacy card mounts only after the profile is fetched
    await page.goto('/account/settings#privacy');
    await expect(page.locator('#privacy')).toBeInViewport();
    await expect(
      page.getByTestId('settings-nav').getByRole('link', { name: 'Privacy and data' })
    ).toHaveAttribute('aria-current', 'true');
    // Back after picking another section moves the highlight back with the hash
    const nav = page.getByTestId('settings-nav');
    await nav.getByRole('link', { name: 'Profile' }).click();
    await expect(nav.getByRole('link', { name: 'Profile' })).toHaveAttribute(
      'aria-current',
      'true'
    );
    await page.goBack();
    await expect(page).toHaveURL(/#privacy$/);
    await expect(nav.getByRole('link', { name: 'Privacy and data' })).toHaveAttribute(
      'aria-current',
      'true'
    );
  });

  test('the account tint stays on the account pages', async ({ page }) => {
    await mockAll(page);
    await page.goto('/');
    await declineCookies(page);
    await expect(page.getByTestId('account-page-shell')).toHaveCount(0);
    await page.goto('/account/login');
    await expect(page.getByLabel('Email', { exact: true })).toBeVisible();
    await expect(page.getByTestId('account-page-shell')).toHaveCount(0);
  });
});

for (const authDeleted of [true, false]) {
  test(`deleting the account after re-entering the password (login ${authDeleted ? 'deleted' : 'kept'})`, async ({
    page
  }) => {
    const mocks = await mockAll(page, { existing: COMPLETE, authDeleted });
    await signIn(page, '/account/login?redirect=/account/settings');
    await expect(page).toHaveURL(/\/account\/settings$/);

    await page.getByTestId('delete-account-open').click();
    const modal = page.getByTestId('delete-account-modal');
    await modal.getByTestId('delete-account-confirm').click();
    await expect(modal.getByTestId('delete-account-error')).toContainText('Enter your password');
    await modal.getByTestId('delete-account-password').fill('correct-horse');
    await modal.getByTestId('delete-account-confirm').click();

    await expect(page).toHaveURL(/\/$/);
    await expect(
      page.getByText(
        authDeleted
          ? 'Your account has been deleted.'
          : 'Your Am I Underpaid account has been deleted. Your BenchmarkMyRole login still works.'
      )
    ).toBeVisible();
    expect(mocks.calls.map(({ call }) => call)).toContain('DELETE /api/account');
    await expect(page.getByTestId('header-log-in')).toBeVisible();
  });
}

const overlaps = (
  a: { x: number; y: number; width: number; height: number },
  b: { x: number; y: number; width: number; height: number }
): boolean =>
  a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;

test.describe('the header at every width', () => {
  for (const width of [1024, 1280]) {
    test(`${width}px shows the nav and the account links side by side`, async ({ page }) => {
      await page.setViewportSize({ width, height: 800 });
      await mockAll(page);
      await page.goto('/');
      await declineCookies(page);
      const nav = page.locator('header nav');
      const links = page.locator('header').getByTestId('consumer-header-links');
      await expect(links.getByTestId('header-sign-up')).toBeVisible();
      await expect(page.getByTestId('menu-button')).toHaveCount(0);
      const [navBox, linksBox] = [await nav.boundingBox(), await links.boundingBox()];
      expect(navBox && linksBox && overlaps(navBox, linksBox)).toBe(false);
    });
  }

  for (const width of [768, 900]) {
    test(`${width}px keeps every link in the menu button`, async ({ page }) => {
      await page.setViewportSize({ width, height: 800 });
      await mockAll(page);
      await page.goto('/');
      await declineCookies(page);
      await expect(page.locator('header').getByTestId('consumer-header-links')).toHaveCount(0);
      await page.getByTestId('menu-button').click();
      for (const name of ['Jobs', 'About', 'Log in', 'Sign up']) {
        await expect(page.getByRole('link', { name, exact: true })).toBeVisible();
      }
    });
  }
});
