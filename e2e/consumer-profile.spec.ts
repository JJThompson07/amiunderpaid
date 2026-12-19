import { expect, test } from '@playwright/test';
import type { Page, Route } from '@playwright/test';

// Consumer profile (openspec consumer-profile, task 8.1): the "Now what?" call to action on UK
// results, the header links, onboarding, settings and account deletion. Firebase Auth's REST
// endpoints, Firestore, Algolia, the engine and every /api/account/** call are mocked: nothing
// reaches Firebase, Algolia, Reed, Jooble or Google Analytics.
// cspell:ignore algolianet

const EMAIL = 'e2e-profile@example.com';
const UID = 'e2e-profile-uid';
const SOC_TITLE = 'Programmers and software development professionals';

type Profile = {
  uid: string;
  displayName: string | null;
  country: 'uk';
  salary: number | null;
  jobTitle: string | null;
  socCode: string | null;
  location: string | null;
  locationGss: string | null;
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
    jobTitle: null,
    socCode: null,
    location: null,
    locationGss: null,
    payDataConsent: false,
    payDataConsentAt: null,
    createdAt: now,
    updatedAt: now
  };
};

const COMPLETE: Partial<Profile> = {
  salary: 45000,
  jobTitle: SOC_TITLE,
  socCode: '2134',
  location: 'Warwick',
  locationGss: 'E07000222'
};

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
        score: null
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
    if (method === 'POST') {
      const created = !profile;
      profile ??= emptyProfile((body as { displayName?: string } | null)?.displayName ?? null);
      return json(route, { profile, created }, created ? 201 : 200);
    }
    if (method === 'GET') {
      return profile ? json(route, { profile }) : json(route, { statusMessage: 'Not found.' }, 404);
    }
    if (method === 'PATCH' && profile) {
      const patch = body as Partial<Profile>;
      profile = {
        ...profile,
        ...patch,
        ...(patch.socCode === '2134' ? { jobTitle: SOC_TITLE } : {}),
        ...(patch.location ? { location: 'Warwick', locationGss: 'E07000222' } : {}),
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
  await expect(onboarding.getByTestId('profile-soc-match')).toContainText('SOC 2134');
  await expect(onboarding.getByTestId('profile-salary').locator('input').first()).toHaveValue(
    '45000'
  );
  await expect(onboarding.getByTestId('profile-consent-input')).not.toBeChecked();
  await onboarding.getByTestId('profile-save').click();

  await expect(page.getByTestId('profile-summary')).toContainText(SOC_TITLE);
  await expect(page.getByTestId('profile-summary-salary')).toContainText('£45,000');
  const patch = mocks.calls.find(({ call }) => call === 'PATCH /api/account');
  expect(patch?.body).toEqual({
    salary: 45000,
    socCode: '2134',
    location: expect.stringMatching(/warwick/i),
    payDataConsent: false
  });
  // after the result page itself, the salary never appears in a URL
  const afterResults = mocks.urls.slice(mocks.urls.findIndex((url) => url.includes('/signup')));
  expect(afterResults.length).toBeGreaterThan(0);
  expect(afterResults.join(' ')).not.toContain('45000');
});

test('a US result shows neither "Now what?" nor the account links', async ({ page }) => {
  await mockAll(page);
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
    body: { salary: 52000, socCode: '2134', location: 'Warwick' }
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

test('account home links "Check your pay" to the profile\'s own result, and nothing else', async ({
  page
}) => {
  await mockAll(page, { existing: COMPLETE });
  await signIn(page);
  await expect(page).toHaveURL(/\/account$/);

  const whatNext = page.getByTestId('what-next');
  await expect(whatNext.getByRole('link')).toHaveCount(1);
  const href = await whatNext.getByTestId('what-next-check-pay').getAttribute('href');
  const url = new URL(href ?? '', 'http://localhost');
  expect(url.pathname).toBe(
    '/salary/programmers-and-software-development-professionals/uk/warwick'
  );
  expect(Object.fromEntries(url.searchParams)).toEqual({
    q: SOC_TITLE,
    gov_id: '2134',
    compare: '45000'
  });
});

test.describe('the account pages at desktop and mobile widths', () => {
  type Box = { x: number; y: number; width: number; height: number };
  const box = async (page: Page, testId: string): Promise<Box> => {
    const found = await page.getByTestId(testId).boundingBox();
    expect(found).not.toBeNull();
    return found!;
  };

  test('desktop puts profile beside the CV card, and the settings menu beside the sections', async ({
    page
  }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await mockAll(page, { existing: COMPLETE });
    await signIn(page);
    await expect(page.getByTestId('profile-summary')).toBeVisible();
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
    const banner = await box(page, 'account-home');
    const profile = await box(page, 'profile-summary');
    const cv = await box(page, 'cv-card');
    const whatNext = await box(page, 'what-next');
    expect(banner.y + banner.height).toBeLessThanOrEqual(profile.y);
    expect(profile.y + profile.height).toBeLessThanOrEqual(cv.y);
    expect(cv.y + cv.height).toBeLessThanOrEqual(whatNext.y);

    await page.goto('/account/settings');
    await expect(page.getByTestId('settings-profile')).toBeVisible();
    const chips = page.getByTestId('settings-nav').getByRole('link');
    await expect(chips).toHaveCount(4);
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
