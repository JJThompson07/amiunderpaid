import { expect, test } from '@playwright/test';
import { builtSite } from './support/built';
import type { Page, Route } from '@playwright/test';

// BenchmarkMyRole portal (openspec api-keys-metering-billing, task 7.8): sign up → dashboard →
// create a key (shown once) → revoke it. Firebase Auth's REST endpoints and every
// /api/developer/** call are mocked: nothing reaches Firebase, Stripe or Firestore.

const EMAIL = 'e2e-developer@example.com';
const UID = 'e2e-developer-uid';
const KEY_ID = 'a'.repeat(64);
const SECRET = `bmr_live_${'x'.repeat(40)}`;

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

const mockFirebaseAuth = async (page: Page): Promise<void> => {
  await page.route(/identitytoolkit\.googleapis\.com\/.*accounts:signUp/, (route) =>
    route.fulfill({
      json: {
        kind: 'identitytoolkit#SignupNewUserResponse',
        idToken: idToken(),
        email: EMAIL,
        refreshToken: 'refresh-token',
        expiresIn: '3600',
        localId: UID
      }
    })
  );
  await page.route(/identitytoolkit\.googleapis\.com\/.*accounts:lookup/, (route) =>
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
  // verification emails go through /api/developer/verify-email; Firebase's own sender is never used
  await page.route(/identitytoolkit\.googleapis\.com\/.*accounts:sendOobCode/, (route) =>
    route.abort()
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
  // vuefire's session-cookie mint would verify the fake token with firebase-admin
  await page.route('**/api/__session', (route) => route.fulfill({ status: 200, body: '' }));
};

type Key = {
  id: string;
  name: string;
  masked: string;
  createdAt: string;
  revokedAt: string | null;
  lastUsedAt: string | null;
};

const HOBBY_15K = {
  level: 'hobby_15k',
  family: 'hobby',
  priceGbp: 10,
  monthlyIncluded: 15000,
  rps: 5,
  maxKeys: 1
};

const mockDeveloperApi = async (page: Page): Promise<void> => {
  const keys: Key[] = [];
  const json = (route: Route, body: unknown, status = 200): Promise<void> =>
    route.fulfill({ status, json: body });

  await page.route(/\/api\/developer\//, async (route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname.replace('/api/developer/', '');
    const method = request.method();
    // Every endpoint but the public plan summary needs the signed-in user's ID token
    if (path !== 'plans' && !request.headers().authorization?.startsWith('Bearer ')) {
      return json(route, { statusMessage: 'Sign in to continue.' }, 401);
    }
    if (path === 'account' && method === 'POST') {
      return json(route, { plan: 'free', activeKeyCount: keys.length }, 201);
    }
    // the verification email goes through the server and Resend, never Firebase's sendOobCode
    if (path === 'verify-email' && method === 'POST') {
      return json(route, { sent: false, alreadyVerified: true });
    }
    if (path === 'plans') {
      return json(route, {
        currency: 'GBP',
        overageGbpPer1000: 1,
        checkoutEnabled: false,
        plans: [
          { level: 'free', family: 'free', priceGbp: 0, monthlyIncluded: 500, rps: 2, maxKeys: 1 },
          HOBBY_15K
        ]
      });
    }
    if (path === 'usage') {
      return json(route, {
        plan: 'free',
        family: 'free',
        priceGbp: 0,
        included: 500,
        rps: 2,
        maxKeys: 1,
        activeKeyCount: keys.filter((key) => !key.revokedAt).length,
        status: null,
        month: '2026-11',
        used: 12,
        complete: true
      });
    }
    if (path === 'keys' && method === 'GET') {
      return json(route, { keys });
    }
    if (path === 'keys' && method === 'POST') {
      const { name } = request.postDataJSON() as { name: string };
      const key: Key = {
        id: KEY_ID,
        name,
        masked: 'bmr_live_…xxxx',
        createdAt: new Date().toISOString(),
        revokedAt: null,
        lastUsedAt: null
      };
      keys.push(key);
      return json(route, { ...key, key: SECRET }, 201);
    }
    if (path === `keys/${KEY_ID}` && method === 'DELETE') {
      keys[0]!.revokedAt = new Date().toISOString();
      return json(route, { revoked: true });
    }
    return json(route, { statusMessage: 'Not found' }, 404);
  });
};

test.beforeEach(async ({ page }) => {
  // CI runs a production build pointed at the live GA property (CODE_STANDARDS §10)
  await page.route(/google-analytics\.com|googletagmanager\.com/, (route) => route.abort());
  await mockFirebaseAuth(page);
  await mockDeveloperApi(page);
});

test('a developer signs up, creates a key that is shown once, then revokes it', async ({
  page
}) => {
  await page.goto('/signup');
  await page.getByLabel('Email address').fill(EMAIL);
  await page.getByLabel('Password').fill('correct-horse');
  await page.getByRole('button', { name: 'Create account' }).click();

  await expect(page).toHaveURL(/\/dashboard$/);
  await expect(page.getByTestId('usage')).toHaveText('12 of 500 requests');
  await expect(page.getByText("You don't have any API keys yet.")).toBeVisible();

  await page.getByLabel('Key name').fill('CI');
  await page.getByRole('button', { name: 'Create key' }).click();

  // The full key appears once, in the modal…
  await expect(page.getByTestId('created-key')).toHaveText(SECRET);
  await page.getByRole('button', { name: "I've stored it" }).click();

  // …and afterwards only its masked form
  await expect(page.getByTestId('created-key')).toHaveCount(0);
  await expect(page.getByText(SECRET)).toHaveCount(0);
  const list = page.getByTestId('key-list');
  await expect(list).toContainText('CI');
  await expect(list).toContainText('bmr_live_…xxxx');
  await expect(page.getByRole('button', { name: 'Create key' })).toBeDisabled();

  await list.getByRole('button', { name: 'Revoke' }).click();
  await expect(list).toContainText('Revoked');
  await expect(page.getByText('Key revoked.')).toBeVisible();
});

test("a paid plan shows the level's allowance, and this month's part-month allowance", async ({
  page
}) => {
  // a Hobby 15k subscription started on 16 November: 7,740 requests paid for this month. Routed
  // after the shared mock, so it answers first.
  await page.route(/\/api\/developer\/usage$/, (route) =>
    route.fulfill({
      json: {
        plan: 'hobby_15k',
        family: 'hobby',
        priceGbp: 10,
        included: 7740,
        rps: 5,
        maxKeys: 1,
        activeKeyCount: 0,
        status: 'active',
        month: '2026-11',
        used: 12,
        complete: true
      }
    })
  );
  await page.goto('/signup');
  await page.getByLabel('Email address').fill(EMAIL);
  await page.getByLabel('Password').fill('correct-horse');
  await page.getByRole('button', { name: 'Create account' }).click();

  await expect(page).toHaveURL(/\/dashboard$/);
  await expect(page.getByTestId('usage')).toHaveText('12 of 7,740 requests');
  await expect(page.getByTestId('current-plan')).toHaveText('Hobby, 15,000 requests a month');
});

test("the docs list each endpoint's responses in a table, with a key to its fields", async ({
  page
}) => {
  await page.goto('/docs');
  const benchmark = page.locator('#getBenchmark');
  const unprocessable = benchmark.getByTestId('response-status').filter({ hasText: '422' });
  await expect(unprocessable.locator('td')).toHaveCount(3);
  await expect(unprocessable).toContainText('role_unresolved');
  const p25 = benchmark.getByTestId('response-field').filter({ hasText: 'data.pay.regional.p25' });
  await expect(p25).toContainText('number | null');
  await expect(p25).toContainText('25th percentile');
});

test('the playground shows the key for the endpoint it will call', async ({ page }) => {
  await page.goto('/signup');
  await page.getByLabel('Email address').fill(EMAIL);
  await page.getByLabel('Password').fill('correct-horse');
  await page.getByRole('button', { name: 'Create account' }).click();
  await expect(page).toHaveURL(/\/dashboard$/);

  await page.goto('/playground');
  const fields = page.getByTestId('response-field');
  await expect(fields.filter({ hasText: 'data.score.mca' })).toHaveCount(1);
  await page.getByLabel('Endpoint').selectOption('roles/search');
  await expect(fields.filter({ hasText: 'data.candidates[].confidence' })).toHaveCount(1);
  await expect(fields.filter({ hasText: 'data.score.mca' })).toHaveCount(0);
  await page.getByLabel('Endpoint').selectOption('geo/economics');
  await expect(fields.filter({ hasText: 'data.rent.average' })).toHaveCount(1);
  // the key scrolls, so keyboard users can focus it
  await expect(page.getByRole('region', { name: 'Response fields' })).toHaveAttribute(
    'tabindex',
    '0'
  );
});

test('BenchmarkMyRole links back to amiunderpaid from its nav and footer', async ({ page }) => {
  await page.goto('/docs');
  // CI runs a production build; locally e2e runs `pnpm dev:live`, whose links stay local
  const origin = builtSite ? 'https://www.amiunderpaid.co.uk' : 'http://ami-uk.localhost:3000';
  await expect(page.getByTestId('amiunderpaid-link-nav')).toHaveAttribute(
    'href',
    `${origin}/?utm_source=benchmarkmyrole&utm_medium=bmr-nav`
  );
  await expect(page.getByTestId('amiunderpaid-link-footer')).toHaveAttribute(
    'href',
    `${origin}/?utm_source=benchmarkmyrole&utm_medium=bmr-footer`
  );
});

test('the playground sends the pension and its type with a benchmark request', async ({ page }) => {
  // openspec pension-in-take-home task 4.3. Routed after the shared mock, so it answers first.
  let sent: unknown = null;
  await page.route(/\/api\/developer\/playground$/, (route) => {
    sent = route.request().postDataJSON();
    return route.fulfill({ json: { data: {} } });
  });
  await page.goto('/signup');
  await page.getByLabel('Email address').fill(EMAIL);
  await page.getByLabel('Password').fill('correct-horse');
  await page.getByRole('button', { name: 'Create account' }).click();
  await expect(page).toHaveURL(/\/dashboard$/);

  await page.goto('/playground');
  await page.getByLabel('Job title').fill('Software developer');
  await page.getByLabel('UK location').fill('Leeds');
  await page.getByLabel('Salary (optional)').fill('65000');
  // both selects start on their default option, not blank
  await expect(page.getByLabel('Tax region (optional)')).toHaveValue('');
  await expect(page.getByLabel('Pension type')).toHaveValue('');
  await expect(page.getByLabel('Pension type').locator('option:checked')).toHaveText(
    'Salary sacrifice (default)'
  );
  await page.getByLabel('Pension % (optional)').fill('5');
  await page.getByLabel('Pension type').selectOption('relief_at_source');
  await page.getByRole('button', { name: 'Run request' }).click();

  await expect
    .poll(() => sent)
    .toEqual({
      endpoint: 'benchmark',
      params: {
        role: 'Software developer',
        location: 'Leeds',
        salary: '65000',
        pension: '5',
        pension_method: 'relief_at_source'
      }
    });
});

test('signed-out visitors are sent to log in, keeping where they were going', async ({ page }) => {
  await page.goto('/playground');
  await expect(page).toHaveURL(/\/login\?redirect=(%2F|\/)playground$/);
  await expect(page.getByRole('heading', { name: 'Log in' })).toBeVisible();

  // switching to sign-up keeps it, so a new developer still lands on the playground
  await page.getByRole('link', { name: /create an account/i }).click();
  await expect(page).toHaveURL(/\/signup\?redirect=(%2F|\/)playground$/);
});
