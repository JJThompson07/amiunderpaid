import { expect, test } from '@playwright/test';
import type { Page, Request, Route } from '@playwright/test';
import { blockAnalytics, declineAnalyticsFor } from './support/analytics';

// Consumer accounts (openspec consumer-auth, task 9.1): sign-up, sign-in with a login made on
// BenchmarkMyRole, the route guards, settings, and the /auth pages' continue links. Firebase Auth's
// REST endpoints, Firestore and every /api/account/** call are mocked: nothing reaches Firebase,
// Resend or Google Analytics.

const EMAIL = 'e2e-consumer@example.com';
const UID = 'e2e-consumer-uid';

type Profile = {
  uid: string;
  displayName: string | null;
  country: 'uk';
  createdAt: string;
  updatedAt: string;
};

const base64url = (value: object): string =>
  Buffer.from(JSON.stringify(value)).toString('base64url');

// The SDK decodes (never verifies) the ID token for its expiry and claims
const idToken = (verified: boolean): string => {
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
      email_verified: verified,
      firebase: { identities: { email: [EMAIL] }, sign_in_provider: 'password' }
    }),
    'signature'
  ].join('.');
};

type Mocks = {
  /** Requests to Firebase's own email sender: must stay empty. */
  oobCalls: Request[];
  /** Every /api/account/** request, as `METHOD path`, with its JSON body. */
  calls: { call: string; body: unknown }[];
};

const mockAll = async (
  page: Page,
  { verified = false, displayName = 'Alex' as string | null } = {}
): Promise<Mocks> => {
  const mocks: Mocks = { oobCalls: [], calls: [] };
  const token = (): string => idToken(verified);

  // CI runs a production build pointed at the live GA property (CODE_STANDARDS §10)
  await blockAnalytics(page);
  // the default layout's admin-role read
  await page.route(/firestore\.googleapis\.com/, (route) => route.abort());
  // anything in Firebase Auth not mocked below is refused, so nothing reaches the live project
  await page.route(/identitytoolkit\.googleapis\.com|securetoken\.googleapis\.com/, (route) =>
    route.abort()
  );
  const session = {
    idToken: token(),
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
            emailVerified: verified,
            providerUserInfo: [{ providerId: 'password', email: EMAIL, federatedId: EMAIL }],
            createdAt: String(Date.now()),
            lastLoginAt: String(Date.now())
          }
        ]
      }
    })
  );
  await page.route(/accounts:sendOobCode/, (route) => {
    mocks.oobCalls.push(route.request());
    return route.abort();
  });
  await page.route(/securetoken\.googleapis\.com/, (route) =>
    route.fulfill({
      json: {
        access_token: token(),
        id_token: token(),
        expires_in: '3600',
        token_type: 'Bearer',
        refresh_token: 'refresh-token',
        user_id: UID
      }
    })
  );
  // vuefire's session-cookie mint would verify the fake token with firebase-admin
  await page.route('**/api/__session', (route) => route.fulfill({ status: 200, body: '' }));

  let profile: Profile | null = null;
  const now = new Date().toISOString();
  const json = (route: Route, body: unknown, status = 200): Promise<void> =>
    route.fulfill({ status, json: body });
  await page.route(/\/api\/account(\/|$)/, async (route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    const method = request.method();
    const body = request.postData() ? request.postDataJSON() : null;
    mocks.calls.push({ call: `${method} ${path}`, body });
    // the reset request is the only one made signed out
    if (path === '/api/account/reset-password') {
      return json(route, { ok: true });
    }
    if (!request.headers().authorization?.startsWith('Bearer ')) {
      return json(route, { statusMessage: 'Sign in to continue.' }, 401);
    }
    if (path === '/api/account/verify-email') {
      return json(route, verified ? { sent: false, alreadyVerified: true } : { sent: true });
    }
    // /account loads the saved CVs beside the profile (openspec saved-cvs): none here
    if (path === '/api/account/cv' && method === 'GET') {
      return json(route, { cvs: [] });
    }
    // and the career profile (openspec cv-confirm-form): none saved here
    if (path === '/api/account/cv/versions' && method === 'GET') {
      return json(route, { versions: [] });
    }
    if (method === 'POST') {
      const created = !profile;
      profile ??= {
        uid: UID,
        displayName: (body as { displayName?: string } | null)?.displayName ?? displayName,
        country: 'uk',
        createdAt: now,
        updatedAt: now
      };
      return json(route, { profile, created }, created ? 201 : 200);
    }
    if (method === 'GET') {
      return profile ? json(route, { profile }) : json(route, { statusMessage: 'Not found.' }, 404);
    }
    if (method === 'PATCH' && profile) {
      profile = { ...profile, displayName: (body as { displayName: string }).displayName };
      return json(route, { profile });
    }
    return json(route, { statusMessage: 'Not found.' }, 404);
  });
  return mocks;
};

// Declining still answers the banner, and keeps analytics consent off for the run
// Analytics declined before the first page loads (never accepted: CODE_STANDARDS §10).
const declineCookies = (page: Page): Promise<void> =>
  declineAnalyticsFor(page, [test.info().project.use.baseURL || 'http://localhost:3000']);

const signIn = async (page: Page, path = '/account/login'): Promise<void> => {
  await declineCookies(page);
  await page.goto(path);
  await page.getByLabel('Email', { exact: true }).fill(EMAIL);
  await page.getByLabel('Password').fill('correct-horse');
  await page.getByRole('button', { name: 'Log in', exact: true }).click();
};

test('a visitor signs up with a display name and lands on their account', async ({ page }) => {
  const mocks = await mockAll(page, { displayName: null });
  await declineCookies(page);
  await page.goto('/account/signup');
  await page.getByLabel('Display name').fill('  Alex  ');
  await page.getByLabel('Email', { exact: true }).fill(EMAIL);
  await page.getByLabel('Password').fill('correct-horse');
  await page.getByRole('button', { name: 'Create account' }).click();

  await expect(page).toHaveURL(/\/account$/);
  await expect(page.getByTestId('account-home')).toContainText('Hi, Alex');
  await expect(page.getByTestId('verify-email')).toBeVisible();
  expect(mocks.calls).toContainEqual({
    call: 'POST /api/account',
    body: { displayName: 'Alex' }
  });
  expect(mocks.calls.map(({ call }) => call)).toContain('POST /api/account/verify-email');
  expect(mocks.oobCalls).toHaveLength(0);
});

test('a BenchmarkMyRole login signs in and is asked for a display name', async ({ page }) => {
  const mocks = await mockAll(page, { verified: true, displayName: null });
  await signIn(page);

  await expect(page).toHaveURL(/\/account$/);
  await expect(page.getByTestId('verify-email')).toHaveCount(0);
  await page.getByTestId('display-name-input').fill('Sam');
  await page.getByRole('button', { name: 'Save', exact: true }).click();

  await expect(page.getByTestId('account-home')).toContainText('Hi, Sam');
  expect(mocks.calls).toContainEqual({ call: 'PATCH /api/account', body: { displayName: 'Sam' } });
});

test('an unverified login without a display name sees both prompts and no welcome yet', async ({
  page
}) => {
  await mockAll(page, { verified: false, displayName: null });
  await signIn(page);

  await expect(page).toHaveURL(/\/account$/);
  const verify = page.getByTestId('verify-email');
  const prompt = page.getByTestId('display-name-prompt');
  await expect(verify).toBeVisible();
  await expect(prompt).toBeVisible();
  // the greeting needs the name, so the welcome banner waits for it (openspec account-layout)
  await expect(page.getByTestId('account-home')).toHaveCount(0);
  const verifyBox = await verify.boundingBox();
  const promptBox = await prompt.boundingBox();
  expect(verifyBox!.y + verifyBox!.height).toBeLessThanOrEqual(promptBox!.y);
});

test('a signed-out visit to settings goes to the login and comes back after', async ({ page }) => {
  await mockAll(page, { verified: true });
  await declineCookies(page);
  await page.goto('/account/settings');
  await expect(page).toHaveURL(/\/account\/login\?redirect=(%2F|\/)account(%2F|\/)settings$/);
  await page.getByLabel('Email', { exact: true }).fill(EMAIL);
  await page.getByLabel('Password').fill('correct-horse');
  await page.getByRole('button', { name: 'Log in', exact: true }).click();
  await expect(page).toHaveURL(/\/account\/settings$/);
});

test('a crafted redirect to another site is ignored', async ({ page }) => {
  await mockAll(page, { verified: true });
  await signIn(page, '/account/login?redirect=//evil.example/x');
  await expect(page).toHaveURL(/\/account$/);
});

test('settings saves the display name, sends a reset email and signs out', async ({ page }) => {
  const mocks = await mockAll(page, { verified: true });
  await signIn(page, '/account/login?redirect=/account/settings');
  await expect(page).toHaveURL(/\/account\/settings$/);
  await expect(page.getByTestId('settings-email')).toHaveText(EMAIL);

  const name = page.getByTestId('settings-display-name');
  await expect(name).toHaveValue('Alex');
  await name.fill('Jo');
  // the display name's own Save: the PDF name below has one too (report-framework)
  await page
    .locator('form', { has: name })
    .getByRole('button', { name: 'Save', exact: true })
    .click();
  await expect(page.getByText('Display name saved.')).toBeVisible();
  expect(mocks.calls).toContainEqual({ call: 'PATCH /api/account', body: { displayName: 'Jo' } });

  await page.getByTestId('settings-reset').click();
  await expect(page.getByText("We've sent a password reset link to your email.")).toBeVisible();
  expect(mocks.calls).toContainEqual({
    call: 'POST /api/account/reset-password',
    body: { email: EMAIL }
  });

  await page.getByTestId('sign-out').click();
  await expect(page).toHaveURL(/\/account\/login$/);
  expect(mocks.oobCalls).toHaveLength(0);
});

test.describe('the /auth pages', () => {
  const action = (mode: string, continueUrl: string): string =>
    `/auth/action?mode=${mode}&oobCode=code&continueUrl=${encodeURIComponent(continueUrl)}`;

  test.beforeEach(async ({ page }) => {
    await mockAll(page);
    // applyActionCode, and both reset calls (check the code, then save the password)
    await page.route(/accounts:update/, (route) => route.fulfill({ json: { email: EMAIL } }));
    await page.route(/accounts:resetPassword/, (route) =>
      route.fulfill({ json: { email: EMAIL, requestType: 'PASSWORD_RESET' } })
    );
  });

  test('a verified email offers the way back to our own site', async ({ page }) => {
    await page.goto(action('verifyEmail', 'https://www.amiunderpaid.co.uk/account'));
    await expect(page).toHaveURL(/\/auth\/verify-email\?.*continueUrl=/);
    await expect(page.getByTestId('continue-link')).toHaveAttribute(
      'href',
      'https://www.amiunderpaid.co.uk/account'
    );
  });

  test('a continue link to another site is dropped', async ({ page }) => {
    await page.goto(action('verifyEmail', 'https://evil.example'));
    await expect(page.locator('.bg-emerald-100')).toBeVisible();
    await expect(page.getByTestId('continue-link')).toHaveCount(0);
  });

  test('a reset password offers the way back, with the shared-password notice', async ({
    page
  }) => {
    await page.goto(action('resetPassword', 'https://www.benchmarkmyrole.com/login'));
    await expect(page).toHaveURL(/\/auth\/reset-password\?.*continueUrl=/);
    await expect(page.getByTestId('shared-password-note')).toBeVisible();
    await page.locator('input[type="password"]').fill('a-new-password');
    await page.getByRole('button', { name: /save/i }).click();
    await expect(page.getByTestId('continue-link')).toHaveAttribute(
      'href',
      'https://www.benchmarkmyrole.com/login'
    );
  });
});
