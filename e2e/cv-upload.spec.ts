import { expect, test } from '@playwright/test';
import type { Page, Route } from '@playwright/test';
import { Document, Packer, Paragraph } from 'docx';

// CV upload (openspec cv-upload, task 8.1): the notice and tickboxes, the name check, the three
// employer choices and the anonymised preview. Firebase Auth's REST endpoints, Firestore,
// Algolia and every /api/account/** call are mocked, so nothing reaches Firebase or Google
// Analytics. The file is generated from the test pack's fake CV 16, never a real CV.
// cspell:ignore algolianet Thamesford

const EMAIL = 'e2e-cv@example.com';
const UID = 'e2e-cv-uid';
const PAGE_BREAK = '\u000C';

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

const PROFILE = {
  uid: UID,
  displayName: 'Liz',
  country: 'uk',
  salary: 95000,
  jobTitle: 'Finance and investment analysts and advisers',
  socCode: '2422',
  location: 'Reading',
  locationGss: 'E06000038',
  payDataConsent: false,
  payDataConsentAt: null,
  createdAt: '2026-12-15T10:00:00.000Z',
  updatedAt: '2026-12-15T10:00:00.000Z'
};

// what the real upload returns for CV 16 (contact details already removed)
const STRIPPED = [
  'Elizabeth Ward ACA',
  'Finance Director',
  'Reading',
  '',
  'Experience',
  'Finance Director - Thamesford Manufacturing Ltd (turnover £45m) - 2018 to present',
  PAGE_BREAK,
  'Financial Controller - Thamesford Manufacturing Ltd - 2012 to 2018'
].join('\n');

const PREVIEW = {
  strippedText: STRIPPED,
  proposedName: 'Elizabeth Ward',
  detectedEmployers: ['Thamesford Manufacturing Ltd'],
  pageCount: 2
};

const cvFile = async (): Promise<{ name: string; mimeType: string; buffer: Buffer }> => ({
  name: 'elizabeth-ward-cv.docx',
  mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  buffer: await Packer.toBuffer(
    new Document({
      sections: [{ children: STRIPPED.split('\n').map((line) => new Paragraph(line)) }]
    })
  )
});

type Calls = { call: string; body: unknown }[];
type CvMocks = {
  upload?: (route: Route) => Promise<void>;
};

const mockAll = async (page: Page, { upload }: CvMocks = {}): Promise<Calls> => {
  const calls: Calls = [];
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

  await page.route(/\/api\/account(\/|$)/, async (route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    const method = request.method();
    const isUpload = path === '/api/account/cv/upload';
    calls.push({
      call: `${method} ${path}`,
      body: isUpload || !request.postData() ? null : request.postDataJSON()
    });
    if (!request.headers().authorization?.startsWith('Bearer ')) {
      return route.fulfill({ status: 401, json: { statusMessage: 'Sign in to continue.' } });
    }
    if (isUpload) {
      return upload ? upload(route) : route.fulfill({ json: PREVIEW });
    }
    if (path === '/api/account/cv/confirm') {
      const body = request.postDataJSON() as { employerMode: string; editedText?: string };
      if (body.employerMode === 'remove_for_me') {
        return route.fulfill({
          json: {
            anonymisedText:
              '[Candidate] ACA\nFinance Director - Employer 1 (turnover £45m)\n\nFinancial Controller - Employer 1',
            employerMode: 'remove_for_me',
            employerMap: { 'Employer 1': 'Thamesford Manufacturing Ltd' }
          }
        });
      }
      return route.fulfill({
        json: {
          anonymisedText: body.editedText ?? '[Candidate] ACA\nThamesford Manufacturing Ltd',
          employerMode: body.employerMode,
          employerMap: {}
        }
      });
    }
    if (method === 'POST' || method === 'GET') {
      return route.fulfill({ json: { profile: PROFILE, created: false } });
    }
    return route.fulfill({ status: 404, json: { statusMessage: 'Not found.' } });
  });
  return calls;
};

const signInTo = async (page: Page, path: string): Promise<void> => {
  await page.goto(`/account/login?redirect=${path}`);
  const decline = page.getByRole('button', { name: 'Decline' });
  if (await decline.isVisible().catch(() => false)) {
    await decline.click();
  }
  await page.getByLabel('Email', { exact: true }).fill(EMAIL);
  await page.getByLabel('Password').fill('correct-horse');
  await page.getByRole('button', { name: 'Log in', exact: true }).click();
  await expect(page).toHaveURL(new RegExp(`${path}$`));
};

const chooseCvAndConsent = async (page: Page): Promise<void> => {
  await page.getByTestId('cv-file-input').setInputFiles(await cvFile());
  await page.getByTestId('cv-ai-consent-input').check();
};

test('signed out, /account/cv sends you to log in and back', async ({ page }) => {
  await mockAll(page);
  await page.goto('/account/cv');
  await expect(page).toHaveURL(/\/account\/login\?redirect=(%2F|\/)account(%2F|\/)cv$/);
});

test('/account links to the CV upload', async ({ page }) => {
  await mockAll(page);
  await signInTo(page, '/account');
  await page.getByTestId('cv-card-link').click();
  await expect(page).toHaveURL(/\/account\/cv$/);
});

test('the agreed notice, the explainer and both tickboxes', async ({ page }) => {
  await mockAll(page);
  await signInTo(page, '/account/cv');
  await expect(page.getByTestId('cv-notice')).toContainText(
    'We remove your personal details before an AI reads your CV, and delete the file straight after.'
  );
  await page.getByTestId('cv-how-it-works').click();
  await expect(page.getByTestId('cv-how-it-works-modal')).toBeVisible();
  await page.getByRole('button', { name: 'Close' }).click();

  await expect(page.getByTestId('cv-ai-consent')).toContainText(
    'I agree to an AI reading my anonymised CV.'
  );
  await expect(page.getByTestId('cv-ai-consent-input')).not.toBeChecked();
  const optional = page.getByTestId('cv-pay-consent');
  await expect(optional).toContainText('Optional');
  await expect(optional).toContainText('Add my anonymised data to help others check their pay.');
  await expect(page.getByTestId('cv-pay-consent-input')).not.toBeChecked();

  // nothing can be sent without a file and the required tick
  await expect(page.getByTestId('cv-upload-submit')).toBeDisabled();
  await page.getByTestId('cv-file-input').setInputFiles(await cvFile());
  await expect(page.getByTestId('cv-upload-submit')).toBeDisabled();
  await page.getByTestId('cv-ai-consent-input').check();
  await expect(page.getByTestId('cv-upload-submit')).toBeEnabled();
});

test('upload, correct the name, remove employers for me, see the anonymised text', async ({
  page
}) => {
  const calls = await mockAll(page);
  await signInTo(page, '/account/cv');
  await chooseCvAndConsent(page);
  await page.getByTestId('cv-pay-consent-input').check();
  await page.getByTestId('cv-upload-submit').click();

  await expect(page.getByTestId('cv-name-check')).toContainText(
    "We found 'Elizabeth Ward' at the top of your CV. We'll replace it with your display name"
  );
  await page.getByTestId('cv-name-input').fill('Elizabeth Ward');
  await page.getByTestId('cv-employer-remove_for_me').check();
  await expect(page.getByTestId('cv-detected')).toContainText('Thamesford Manufacturing Ltd');
  await page.getByTestId('cv-confirm').click();

  const preview = page.getByTestId('cv-preview');
  await expect(preview.getByTestId('cv-anonymised-text')).toContainText('[Candidate] ACA');
  await expect(preview.getByTestId('cv-anonymised-text')).toContainText('Employer 1');
  await expect(preview.getByTestId('cv-placeholders')).toContainText(
    'Employer 1: Thamesford Manufacturing Ltd'
  );
  // the text goes back with its page break, so the server can carry employers across it
  expect(calls.find(({ call }) => call === 'POST /api/account/cv/confirm')?.body).toEqual({
    text: STRIPPED,
    candidateName: 'Elizabeth Ward',
    employerMode: 'remove_for_me',
    aiConsent: true,
    payDataConsent: true
  });
});

test('keep employers, and remove them myself by editing the text', async ({ page }) => {
  const calls = await mockAll(page);
  await signInTo(page, '/account/cv');
  await chooseCvAndConsent(page);
  await page.getByTestId('cv-upload-submit').click();

  await page.getByTestId('cv-employer-keep').check();
  await page.getByTestId('cv-confirm').click();
  await expect(page.getByTestId('cv-anonymised-text')).toContainText(
    'Thamesford Manufacturing Ltd'
  );

  await page.getByTestId('cv-start-over').click();
  await chooseCvAndConsent(page);
  await page.getByTestId('cv-upload-submit').click();
  await page.getByTestId('cv-employer-remove_myself').check();
  const edit = page.getByTestId('cv-edit-text');
  // the copy to edit has no page-break marker
  expect(await edit.inputValue()).not.toContain(PAGE_BREAK);
  await edit.fill('Elizabeth Ward ACA\nFinance Director - a manufacturer - 2018 to present');
  await page.getByTestId('cv-confirm').click();
  await expect(page.getByTestId('cv-anonymised-text')).toContainText('a manufacturer');
  const confirms = calls.filter(({ call }) => call === 'POST /api/account/cv/confirm');
  expect(confirms.at(-1)?.body).toMatchObject({
    employerMode: 'remove_myself',
    editedText: 'Elizabeth Ward ACA\nFinance Director - a manufacturer - 2018 to present'
  });
});

test('a different file cannot be chosen while one is uploading', async ({ page }) => {
  const { promise: held, resolve: release } = Promise.withResolvers<undefined>();
  await mockAll(page, {
    upload: async (route) => {
      await held;
      await route.fulfill({ json: PREVIEW });
    }
  });
  await signInTo(page, '/account/cv');
  await chooseCvAndConsent(page);
  await page.getByTestId('cv-upload-submit').click();
  await expect(page.getByTestId('cv-file-input')).toBeDisabled();
  release(undefined);
  await expect(page.getByTestId('cv-name-check')).toBeVisible();
});

test('a file over 4 MB is refused before it is sent', async ({ page }) => {
  const calls = await mockAll(page);
  await signInTo(page, '/account/cv');
  await page.getByTestId('cv-file-input').setInputFiles({
    name: 'huge.pdf',
    mimeType: 'application/pdf',
    buffer: Buffer.alloc(4 * 1024 * 1024 + 1)
  });
  await expect(page.getByTestId('cv-error')).toContainText('over 4 MB');
  await expect(page.getByTestId('cv-upload-submit')).toBeDisabled();
  expect(calls.some(({ call }) => call.includes('/cv/upload'))).toBe(false);
});

for (const [label, status, reason, message] of [
  [
    'an unsupported file',
    400,
    'unsupported-file-type',
    "Upload a Word (.docx) or PDF file. We're adding photos and scans soon."
  ],
  ['too many pages', 400, 'too-many-pages', 'more than 10 pages'],
  ['a scanned file', 400, 'no-extractable-text', "for now. We're adding scans and photos soon."],
  ["the platform's own 413", 413, null, 'over 4 MB']
] as const) {
  test(`the server refusing ${label} shows a clear message`, async ({ page }) => {
    await mockAll(page, {
      upload: (route) =>
        route.fulfill({
          status,
          json: reason
            ? { statusCode: status, statusMessage: 'Refused.', data: { reason } }
            : { message: 'Request Entity Too Large' }
        })
    });
    await signInTo(page, '/account/cv');
    await chooseCvAndConsent(page);
    await page.getByTestId('cv-upload-submit').click();
    await expect(page.getByTestId('cv-error')).toContainText(message);
  });
}

test('the privacy policy explains CV uploads and names no AI provider yet', async ({ page }) => {
  await mockAll(page);
  await page.goto('/privacy-policy');
  const consumers = page.getByTestId('privacy-consumers');
  await expect(consumers).toContainText('If you upload your CV');
  await expect(consumers).toContainText('nothing from your CV is saved');
  await expect(page.locator('body')).not.toContainText(/OpenAI|Anthropic|Gemini|Mistral/);
});
