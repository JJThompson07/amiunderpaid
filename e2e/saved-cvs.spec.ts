import { expect, test } from '@playwright/test';
import type { Locator, Page } from '@playwright/test';
import {
  CV_READ_DATA,
  mockAll,
  PROFILE,
  reachPreview,
  reachSaved,
  savedCv,
  signInTo
} from './support/consumerCv';
import type { MockSavedCv } from './support/consumerCv';

// Saved CVs (openspec saved-cvs, task 7.2): the "Your CVs" card on /account, the desktop list and
// viewer on /account/cvs and its mobile accordion, choosing the CV in use, renaming, deleting
// with the newest taking over, the AI read of a saved CV, and the 10-CV limit. Every Firebase,
// analytics and /api/account/** call is mocked (e2e/support/consumerCv.ts); the mocked endpoints
// keep the server's rules (one CV in use, at most 10).

const THREE = (): MockSavedCv[] => [
  savedCv('cv-c', 'Product CV', 18),
  savedCv('cv-b', 'Finance CV', 17, { inUse: true }),
  savedCv('cv-a', 'Old CV', 16)
];

const TEN = (): MockSavedCv[] =>
  Array.from({ length: 10 }, (_, index) =>
    savedCv(`cv-${index}`, `CV ${index + 1}`, 18 - index, { inUse: index === 0 })
  );

const rowNames = (page: Page): Locator => page.getByTestId('saved-cv-row-name');
const viewer = (page: Page): Locator => page.getByTestId('saved-cvs-viewer');

test.describe('desktop', () => {
  test.use({ viewport: { width: 1280, height: 900 } });

  test('save a CV, then find it on /account and in Your CVs', async ({ page }) => {
    await mockAll(page);
    await signInTo(page, '/account/cv');
    await reachSaved(page);
    await page.getByTestId('cv-read-not-now').click();

    await page.goto('/account');
    const card = page.getByTestId('cv-card');
    await expect(card.getByTestId('cv-card-count')).toHaveText('1 of 10');
    await expect(card.getByTestId('cv-card-item')).toHaveCount(1);
    await expect(card.getByTestId('cv-card-in-use')).toBeVisible();
    await card.getByTestId('cv-card-item').click();
    await expect(page).toHaveURL(/\/account\/cvs\?cv=new-1$/);
    await expect(viewer(page).getByTestId('saved-cv-name')).toHaveText('Finance Director');
  });

  test('/account lists the CV in use first, three at most, and links to each', async ({ page }) => {
    await mockAll(page, {
      cvs: [savedCv('cv-d', 'Newest CV', 19), ...THREE()]
    });
    await signInTo(page, '/account');
    const items = page.getByTestId('cv-card-item');
    await expect(items).toHaveCount(3);
    await expect(items.first()).toContainText('Finance CV');
    await expect(page.getByTestId('cv-card')).toContainText('+1 more');
    await expect(page.getByTestId('cv-card-manage')).toBeVisible();
    await expect(page.getByTestId('cv-card-link')).toBeVisible();
  });

  test('a failed CV load on /account offers a retry and leaves the profile shown', async ({
    page
  }) => {
    // every list fails until the retry is clicked
    let failing = true;
    await mockAll(page, {
      cvs: THREE(),
      list: (route) =>
        failing
          ? route.fulfill({ status: 503, json: { statusMessage: 'Unavailable.' } })
          : route.fulfill({ json: { cvs: THREE() } })
    });
    await signInTo(page, '/account');
    await expect(page.getByTestId('cv-card-error')).toBeVisible();
    await expect(page.locator('body')).toContainText(PROFILE.jobTitle);
    await expect(page.getByTestId('cv-card-count')).toHaveCount(0);
    await expect(page.getByTestId('cv-card-manage')).toHaveCount(0);
    await expect(page.getByTestId('cv-card-link')).toHaveCount(0);
    failing = false;
    await page.getByTestId('cv-card-retry').click();
    await expect(page.getByTestId('cv-card-item')).toHaveCount(3);
  });

  test('the list beside the viewer: opens the CV in use, and any CV on a click', async ({
    page
  }) => {
    await mockAll(page, { cvs: THREE() });
    await signInTo(page, '/account/cvs');
    await expect(page.getByTestId('saved-cvs-count')).toHaveText('3 of 10 saved');
    await expect(rowNames(page)).toHaveText(['Product CV', 'Finance CV', 'Old CV']);
    await expect(viewer(page).getByTestId('saved-cv-name')).toHaveText('Finance CV');
    await expect(viewer(page).getByTestId('saved-cv-in-use')).toBeVisible();
    await expect(viewer(page).getByTestId('saved-cv-used')).toBeVisible();
    // accordions stay closed on desktop
    await expect(page.getByTestId('saved-cv-accordion').first()).toBeHidden();

    await page.getByTestId('saved-cv-row').first().click();
    await expect(viewer(page).getByTestId('saved-cv-name')).toHaveText('Product CV');
    await expect(viewer(page).getByTestId('saved-cv-text')).toContainText('Product CV');
    await expect(viewer(page).getByTestId('saved-cv-meta')).toContainText('AI not read');
  });

  test('make another CV the one in use', async ({ page }) => {
    const mocked = await mockAll(page, { cvs: THREE() });
    await signInTo(page, '/account/cvs');
    await page.getByTestId('saved-cv-row').first().click();
    await viewer(page).getByTestId('saved-cv-use').click();
    await expect(page.getByTestId('saved-cvs-notice')).toContainText('Product CV');
    await expect(viewer(page).getByTestId('saved-cv-used')).toBeVisible();
    await expect(page.getByTestId('saved-cv-row-in-use')).toHaveCount(1);
    await expect(
      page.locator('[data-cv-id="cv-c"]').getByTestId('saved-cv-row-in-use')
    ).toBeVisible();
    expect(mocked.find(({ call }) => call === 'PATCH /api/account/cv/cv-c')?.body).toEqual({
      inUse: true
    });
  });

  test('rename a CV in place, and cancel a rename', async ({ page }) => {
    const mocked = await mockAll(page, { cvs: THREE() });
    await signInTo(page, '/account/cvs');
    const detail = viewer(page);
    await detail.getByTestId('saved-cv-rename').click();
    await expect(detail.getByTestId('saved-cv-rename-input')).toHaveValue('Finance CV');
    await detail.getByTestId('saved-cv-rename-input').fill('Something else');
    await detail.getByTestId('saved-cv-rename-cancel').click();
    await expect(detail.getByTestId('saved-cv-name')).toHaveText('Finance CV');

    await detail.getByTestId('saved-cv-rename').click();
    await expect(detail.getByTestId('saved-cv-rename-input')).toHaveValue('Finance CV');
    await detail.getByTestId('saved-cv-rename-input').fill('Finance CV 2026');
    await detail.getByTestId('saved-cv-rename-save').click();
    await expect(detail.getByTestId('saved-cv-name')).toHaveText('Finance CV 2026');
    await expect(rowNames(page).nth(1)).toHaveText('Finance CV 2026');
    expect(mocked.find(({ call }) => call === 'PATCH /api/account/cv/cv-b')?.body).toEqual({
      name: 'Finance CV 2026'
    });
  });

  test('delete the CV in use after an inline confirmation: the newest takes over', async ({
    page
  }) => {
    const mocked = await mockAll(page, { cvs: THREE() });
    // a browser dialog would stall the run; there must never be one
    page.on('dialog', () => {
      throw new Error('No browser dialog should open.');
    });
    await signInTo(page, '/account/cvs');
    const detail = viewer(page);
    await detail.getByTestId('saved-cv-delete').click();
    await expect(detail.getByTestId('saved-cv-delete-confirm')).toContainText('Finance CV');
    await detail.getByTestId('saved-cv-delete-no').click();
    await expect(detail.getByTestId('saved-cv-delete-confirm')).toHaveCount(0);

    await detail.getByTestId('saved-cv-delete').click();
    await detail.getByTestId('saved-cv-delete-yes').click();
    await expect(page.getByTestId('saved-cvs-notice')).toBeVisible();
    await expect(rowNames(page)).toHaveText(['Product CV', 'Old CV']);
    await expect(detail.getByTestId('saved-cv-name')).toHaveText('Product CV');
    await expect(detail.getByTestId('saved-cv-in-use')).toBeVisible();
    expect(mocked.some(({ call }) => call === 'DELETE /api/account/cv/cv-b')).toBe(true);
  });

  test('deleting a CV that was read warns that the read goes too', async ({ page }) => {
    await mockAll(page, {
      cvs: [
        savedCv('cv-r', 'Read CV', 18, {
          inUse: true,
          read: {
            data: {
              summary: '[Candidate] is a chartered accountant.',
              roles: [],
              careerBreaks: [],
              skills: ['Refinancing'],
              education: [],
              certifications: [],
              projects: [],
              languages: []
            },
            depth: 'deeper',
            readAt: '2026-12-18T11:00:00.000Z'
          }
        })
      ],
      profile: { freeCvReadUsedAt: '2026-12-18T11:00:00.000Z', freeCvReadDepth: 'deeper' }
    });
    await signInTo(page, '/account/cvs');
    const detail = viewer(page);
    await expect(detail.getByTestId('saved-cv-meta')).toContainText('AI read');
    await expect(detail.getByTestId('cv-read-result')).toContainText(
      'Liz is a chartered accountant.'
    );
    await detail.getByTestId('saved-cv-delete').click();
    await expect(detail.getByTestId('saved-cv-delete-confirm')).toContainText(/AI read/i);
  });

  test('read a saved CV from Your CVs', async ({ page }) => {
    const mocked = await mockAll(page, { cvs: THREE() });
    await signInTo(page, '/account/cvs');
    const detail = viewer(page);
    await detail.getByTestId('cv-depth-base').check();
    await detail.getByTestId('cv-read-submit').click();
    await expect(detail.getByTestId('cv-read-result')).toContainText('Finance Director');
    await expect(page.getByTestId('saved-cv-row-meta').nth(1)).toContainText('AI read');
    expect(mocked.find(({ call }) => call === 'POST /api/account/cv/read')?.body).toEqual({
      cvId: 'cv-b',
      depth: 'base',
      expectedCost: 1
    });
    // the free read is used: another CV offers a paid read (spend-credits)
    await page.getByTestId('saved-cv-row').first().click();
    await expect(detail.getByTestId('cv-depth-cost-deeper')).toHaveText('2 credits');
    await expect(detail.getByTestId('cv-read-free')).toHaveCount(0);
  });

  test('at 10 saved CVs, no upload is offered anywhere', async ({ page }) => {
    const mocked = await mockAll(page, { cvs: TEN() });
    await signInTo(page, '/account/cvs');
    await expect(page.getByTestId('saved-cvs-count')).toHaveText('10 of 10 saved');
    await expect(page.getByTestId('saved-cvs-upload')).toHaveCount(0);
    await expect(page.getByTestId('saved-cvs-upload-disabled')).toHaveAttribute(
      'aria-disabled',
      'true'
    );
    await expect(page.getByTestId('saved-cvs-limit')).toBeVisible();

    await page.goto('/account');
    await expect(page.getByTestId('cv-card-limit')).toBeVisible();
    await expect(page.getByTestId('cv-card-link')).toHaveCount(0);

    await page.goto('/account/cv');
    await expect(page.getByTestId('cv-limit')).toBeVisible();
    // manual entry stays open at the limit (openspec cv-confirm-form)
    await expect(page.getByTestId('cv-limit-manual-entry')).toHaveAttribute(
      'href',
      '/account/profile?mode=manual'
    );
    await expect(page.getByTestId('cv-file-input')).toHaveCount(0);
    await page.getByTestId('cv-limit-link').click();
    await expect(page).toHaveURL(/\/account\/cvs$/);
    expect(mocked.some(({ call }) => call.endsWith('/cv/upload'))).toBe(false);
  });

  test('the server refusing an 11th CV shows the limit message', async ({ page }) => {
    // the list says nine, but another tab saved a tenth meanwhile
    await mockAll(page, {
      cvs: TEN().slice(0, 9),
      save: (route) =>
        route.fulfill({
          status: 409,
          json: {
            statusCode: 409,
            statusMessage: 'Refused.',
            data: { reason: 'cv-limit-reached' }
          }
        })
    });
    await signInTo(page, '/account/cv');
    await reachPreview(page);
    await page.getByTestId('cv-save-submit').click();
    await expect(page.getByTestId('cv-error')).toContainText('You already have 10 saved CVs');
  });
});

test.describe('mobile', () => {
  test.use({ viewport: { width: 390, height: 844 } });

  test('each CV opens in place, and a link opens the CV it names', async ({ page }) => {
    await mockAll(page, { cvs: THREE() });
    await signInTo(page, '/account/cvs?cv=cv-a');
    await expect(viewer(page)).toBeHidden();
    const old = page.locator('[data-cv-id="cv-a"]');
    await expect(old.getByTestId('saved-cv-row')).toHaveAttribute('aria-expanded', 'true');
    await expect(old.getByTestId('saved-cv-text')).toBeVisible();

    const product = page.locator('[data-cv-id="cv-c"]');
    // a closed CV's controls can't be reached by keyboard
    await expect(product.getByTestId('saved-cv-accordion')).toHaveAttribute('inert', '');
    await product.getByTestId('saved-cv-use').focus();
    await expect(product.getByTestId('saved-cv-use')).not.toBeFocused();
    await product.getByTestId('saved-cv-row').click();
    await expect(product.getByTestId('saved-cv-accordion')).not.toHaveAttribute('inert');
    await expect(product.getByTestId('saved-cv-row')).toHaveAttribute('aria-expanded', 'true');
    await expect(product.getByTestId('saved-cv-accordion')).toHaveClass(/grid-rows-\[1fr\]/);
    await product.getByTestId('saved-cv-use').click();
    await expect(product.getByTestId('saved-cv-row-in-use')).toBeVisible();

    await product.getByTestId('saved-cv-row').click();
    await expect(product.getByTestId('saved-cv-row')).toHaveAttribute('aria-expanded', 'false');
    await expect(product.getByTestId('saved-cv-accordion')).toHaveClass(/grid-rows-\[0fr\]/);
  });
});

// after a read, the way on to the score sits above the CV text and the read (cv-score-confirm)
test.describe('the next step after a read', () => {
  for (const viewport of [
    { width: 1280, height: 900 },
    { width: 390, height: 844 }
  ]) {
    test(`is above the CV text and the read at ${viewport.width}px`, async ({ page }) => {
      await page.setViewportSize(viewport);
      const read = { data: CV_READ_DATA, depth: 'base', readAt: '2026-12-18T10:00:00.000Z' };
      await mockAll(page, { cvs: [savedCv('cv-r', 'Read CV', 18, { inUse: true, read })] });
      await signInTo(page, '/account/cvs?cv=cv-r');
      const detail = page.getByTestId('saved-cv-detail').filter({ visible: true });
      const link = detail.getByTestId('saved-cv-confirm-profile');
      await expect(link).toBeInViewport();
      await expect(link).toHaveAttribute('href', '/account/profile?cv=cv-r');
      await expect(detail.getByTestId('saved-cv-confirm-callout')).toContainText('score your CV');
      const top = async (testid: string): Promise<number> =>
        (await detail.getByTestId(testid).boundingBox())!.y;
      expect(await top('saved-cv-confirm-profile')).toBeLessThan(await top('saved-cv-text'));
      expect(await top('saved-cv-text')).toBeLessThan(await top('cv-read-result'));
    });
  }
});
