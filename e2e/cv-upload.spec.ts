import { expect, test } from '@playwright/test';
import {
  chooseCvAndConsent,
  cvFile,
  mockAll,
  PAGE_BREAK,
  PREVIEW,
  reachPreview,
  reachSaved,
  signInTo,
  STRIPPED
} from './support/consumerCv';

// CV upload (openspec cv-upload, task 8.1; cv-ai-reading, task 6.1; saved-cvs, task 7.1): the
// notice and tickboxes, the name check, the three employer choices, the anonymised preview, saving
// it, and the optional AI read of the saved CV. Every Firebase, analytics and /api/account/** call
// is mocked (e2e/support/consumerCv.ts), so nothing reaches Firebase, Google Analytics or
// Anthropic. The file is generated from the test pack's fake CV 16, never a real CV.
// cspell:ignore Thamesford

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
  // manual entry sits right beside the upload (openspec cv-confirm-form)
  await expect(page.getByTestId('cv-manual-entry')).toHaveAttribute(
    'href',
    '/account/profile?mode=manual'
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
  // removed links stay marked, so the AI knows a project had one
  await expect(preview.getByTestId('cv-anonymised-text')).toContainText('Reading · [Link]');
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

test('the preview offers no AI read: the CV is saved first', async ({ page }) => {
  await mockAll(page);
  await signInTo(page, '/account/cv');
  await reachPreview(page);
  await expect(page.getByTestId('cv-step-save')).toHaveAttribute('aria-current', 'step');
  await expect(page.getByTestId('cv-depths')).toHaveCount(0);
  // the first CV is always the one in use
  await expect(page.getByTestId('cv-save-in-use-input')).toBeChecked();
  await expect(page.getByTestId('cv-save-in-use-input')).toBeDisabled();
  await expect(page.getByTestId('cv-save-lock')).toContainText('employer names you chose to hide');
});

test('save the CV: suggested name, collapsed card, and the read offered beside it', async ({
  page
}) => {
  const calls = await mockAll(page);
  await signInTo(page, '/account/cv');
  await reachPreview(page);
  // the server suggests a name from the CV's own title line
  await expect(page.getByTestId('cv-save-name')).toHaveValue('Finance Director');
  await page.getByTestId('cv-save-name').fill('  Finance   Director 2026 ');
  await page.getByTestId('cv-save-submit').click();

  await expect(page.getByTestId('cv-saved-banner')).toContainText('Finance Director 2026');
  await expect(page.getByTestId('cv-step-read')).toHaveAttribute('aria-current', 'step');
  // the text is collapsed, and opens on a click
  const toggle = page.getByTestId('cv-saved-toggle');
  await expect(toggle).toHaveAttribute('aria-expanded', 'false');
  await expect(page.getByTestId('cv-saved-body')).toHaveClass(/grid-rows-\[0fr\]/);
  await toggle.click();
  await expect(toggle).toHaveAttribute('aria-expanded', 'true');
  await expect(page.getByTestId('cv-saved-text')).toContainText('[Candidate] ACA');
  await expect(page.getByTestId('cv-saved-in-use')).toBeVisible();

  // the save repeats confirm's request with the name: the server anonymises it again itself
  expect(calls.find(({ call }) => call === 'POST /api/account/cv')?.body).toEqual({
    text: STRIPPED,
    candidateName: 'Elizabeth Ward',
    employerMode: 'remove_for_me',
    aiConsent: true,
    // tidied before it is sent; the server tidies it again
    name: 'Finance Director 2026',
    inUse: true
  });

  // "Not now" leaves the CV saved and unread
  await page.getByTestId('cv-read-not-now').click();
  await expect(page.getByTestId('cv-read-skipped')).toBeVisible();
  expect(calls.some(({ call }) => call.endsWith('/cv/read'))).toBe(false);
  await page.getByTestId('cv-see-all').click();
  await expect(page).toHaveURL(/\/account\/cvs$/);
  await expect(page.getByTestId('saved-cv-row-name')).toHaveText(['Finance Director 2026']);
});

test('choose a depth, have the saved CV read, and see what was read', async ({ page }) => {
  const calls = await mockAll(page);
  await signInTo(page, '/account/cv');
  await reachSaved(page);

  const depths = page.getByTestId('cv-depths');
  // the approved depth names and their one-line descriptions (credits, 22 Dec 2026)
  await expect(depths).toContainText('Deeper');
  await expect(depths).toContainText('A stronger AI that picks up more from long or unusual CVs.');
  await expect(page.getByTestId('cv-read-submit')).toBeDisabled();
  await page.getByTestId('cv-depth-deeper').check();
  await page.getByTestId('cv-read-submit').click();

  const result = page.getByTestId('cv-extracted');
  await expect(result).toContainText('Finance Director');
  await expect(result).toContainText('Thamesford Manufacturing Ltd');
  // the display name stands in for [Candidate]
  await expect(result).toContainText('Liz is a chartered accountant.');
  await expect(result).not.toContainText('[Candidate]');
  await expect(page.getByTestId('cv-read-check')).toContainText('when you confirm your profile');
  await expect(page.getByTestId('cv-read-check')).not.toContainText('soon');
  await expect(page.getByTestId('cv-read-done')).toBeVisible();
  // the read leads on to confirming it (openspec cv-confirm-form)
  await expect(result.getByTestId('cv-confirm-profile')).toHaveAttribute(
    'href',
    '/account/profile?cv=new-1'
  );
  // only the saved CV's id goes: the server reads the text it stored itself
  // the price shown goes with it, though the free read is never charged (ai-usage-tracking)
  expect(calls.find(({ call }) => call === 'POST /api/account/cv/read')?.body).toEqual({
    cvId: 'new-1',
    depth: 'deeper',
    expectedCost: 2
  });

  // a second CV is a paid read now the free one is used (spend-credits)
  await page.getByTestId('cv-start-over').click();
  await reachSaved(page);
  await expect(page.getByTestId('cv-read-free')).toHaveCount(0);
  await expect(page.getByTestId('cv-depth-cost-base')).toHaveText('1 credit');
  await expect(page.getByTestId('cv-read-balance')).toHaveText('You have 10 credits');
});

test('a failed read offers a retry, never naming the AI provider', async ({ page }) => {
  let attempts = 0;
  await mockAll(page, {
    read: (route) => {
      attempts++;
      return attempts === 1
        ? route.fulfill({
            status: 503,
            json: {
              statusCode: 503,
              statusMessage: 'CV reading is temporarily unavailable.',
              data: { reason: 'ai-unavailable' }
            }
          })
        : route.fulfill({
            status: 409,
            json: {
              statusCode: 409,
              statusMessage: 'Your CV is already being read.',
              data: { reason: 'read-in-progress' }
            }
          });
    }
  });
  await signInTo(page, '/account/cv');
  await reachSaved(page);
  await page.getByTestId('cv-depth-base').check();
  await page.getByTestId('cv-read-submit').click();

  await expect(page.getByTestId('cv-error')).toContainText("CV reading isn't available right now");
  await expect(page.getByTestId('cv-read-manual-note')).not.toContainText('soon');
  await expect(page.getByTestId('cv-read-manual-link')).toHaveAttribute(
    'href',
    '/account/profile?mode=manual'
  );
  await expect(page.getByTestId('cv-read-submit')).toContainText('Try again');
  await expect(page.locator('body')).not.toContainText(/Anthropic|Claude|Sonnet|Opus|Fable/);

  await page.getByTestId('cv-read-submit').click();
  await expect(page.getByTestId('cv-error')).toContainText('already being read');
});

test('with the free read used, a read is priced by depth (spend-credits)', async ({ page }) => {
  const calls = await mockAll(page, {
    profile: { freeCvReadUsedAt: '2026-12-17T10:00:00.000Z', freeCvReadDepth: 'base' }
  });
  await signInTo(page, '/account/cv');
  await reachSaved(page);
  await expect(page.getByTestId('cv-read-panel')).toContainText('A read costs credits, by depth.');
  await expect(page.getByTestId('cv-depth-cost-deeper')).toHaveText('2 credits');
  await expect(page.getByTestId('cv-read-submit')).toBeDisabled();
  await page.getByTestId('cv-depth-deeper').check();
  await expect(page.getByTestId('cv-read-submit')).toHaveText('Read with AI · 2 credits');
  expect(calls.some(({ call }) => call.endsWith('/cv/read'))).toBe(false);
});

test('an unverified email is asked to verify before the read', async ({ page }) => {
  await mockAll(page, { verified: false });
  await signInTo(page, '/account/cv');
  await expect(page.getByRole('button', { name: "I've verified my email" })).toBeVisible();
  await reachSaved(page);
  await expect(page.getByTestId('cv-read-verify')).toContainText('Confirm your email address');
  await expect(page.getByTestId('cv-read-submit')).toHaveCount(0);
});

test('the privacy policy explains saved CVs and names Anthropic for the AI read', async ({
  page
}) => {
  await mockAll(page);
  await page.goto('/privacy-policy');
  const decline = page.getByRole('button', { name: 'Decline' });
  if (await decline.isVisible().catch(() => false)) {
    await decline.click();
  }
  const consumers = page.getByTestId('privacy-consumers');
  await expect(consumers).toContainText('If you upload your CV');
  await expect(consumers).toContainText('we send only its anonymised text to Anthropic');
  await expect(consumers).toContainText('If you choose to save a CV, we keep the anonymised text');
  await expect(consumers).toContainText('the employer names you chose to hide from the AI');
  await expect(consumers).toContainText('You can keep up to 10.');
  await expect(consumers).not.toContainText(/nothing from your CV is saved/i);
  await expect(consumers).toContainText('does not use it to train its models');
  // the anonymous usage figures (openspec ai-usage-tracking)
  await expect(page.getByTestId('privacy-consumers-13')).toContainText(
    'we keep an anonymous record of it'
  );
  await expect(page.getByTestId('privacy-consumers-13')).toContainText(
    'no CV text, name, email address or account id, and no exact date'
  );
  // the confirmed career profile (openspec cv-confirm-form)
  await expect(consumers).toContainText('If you confirm your career profile');
  await expect(consumers).toContainText('we keep your last 10');
  await expect(consumers).not.toContainText('sends nothing to Anthropic');
  // the CV score (openspec cv-score): what the scoring read sends, and what we keep
  await expect(consumers).toContainText(
    'we send your profile to Anthropic without your name or employer names'
  );
  await expect(consumers).toContainText('the AI never scores you');
  await expect(consumers).toContainText('only the number for older versions');
  await expect(page.locator('body')).toContainText('reads your career profile');
  // a CV read sends employer names only when they were kept; the score never does
  await expect(page.locator('body')).toContainText(
    'which includes employer names only if you chose to keep them'
  );
  await expect(page.locator('body')).not.toContainText('never your file, name, employers');
  await expect(consumers).toContainText('we record that you agreed and when');
  await expect(consumers).toContainText(
    'your job title as you typed it and the official occupation group we match it to'
  );
  await expect(consumers).toContainText('every saved version of your career profile');
  await expect(page.locator('body')).toContainText('Anthropic:');
  await expect(page.locator('body')).not.toContainText(/OpenAI|Gemini|Mistral/);
});
