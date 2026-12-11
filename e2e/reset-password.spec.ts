import { expect, test } from '@playwright/test';
import type { Page, Request } from '@playwright/test';

// Password reset (codebase audit C7, 2026-12-03): the Save button was a <div role="button"> that
// ignored type="submit", so clicking it did nothing. Firebase Auth's REST calls are mocked, and any
// other Auth call is aborted, so nothing reaches Firebase.

const EMAIL = 'e2e-reset@example.com';

// verifyPasswordResetCode and confirmPasswordReset both POST accounts:resetPassword; only the
// second sends a new password
const mockResetPassword = async (page: Page, valid: boolean): Promise<Request[]> => {
  const confirms: Request[] = [];
  await page.route(/google-analytics\.com|googletagmanager\.com/, (route) => route.abort());
  await page.route(/identitytoolkit\.googleapis\.com|securetoken\.googleapis\.com/, (route) =>
    route.abort()
  );
  await page.route(/identitytoolkit\.googleapis\.com\/.*accounts:resetPassword/, (route) => {
    const body = route.request().postDataJSON() as { newPassword?: string };
    if (body.newPassword) {
      confirms.push(route.request());
      return route.fulfill({ json: { email: EMAIL, requestType: 'PASSWORD_RESET' } });
    }
    return valid
      ? route.fulfill({ json: { email: EMAIL, requestType: 'PASSWORD_RESET' } })
      : route.fulfill({
          status: 400,
          json: { error: { code: 400, message: 'EXPIRED_OOB_CODE', errors: [] } }
        });
  });
  return confirms;
};

test.describe('Password reset', () => {
  test('a link without a code shows only the error', async ({ page }) => {
    await mockResetPassword(page, true);
    await page.goto('/auth/reset-password');
    await expect(page.locator('.bg-red-50')).toBeVisible();
    await expect(page.locator('input[type="password"]')).toHaveCount(0);
  });

  test('an expired code shows only the error', async ({ page }) => {
    await mockResetPassword(page, false);
    await page.goto('/auth/reset-password?oobCode=expired-code');
    await expect(page.locator('.bg-red-50')).toBeVisible();
    await expect(page.locator('input[type="password"]')).toHaveCount(0);
  });

  test('clicking Save resets the password once', async ({ page }) => {
    const confirms = await mockResetPassword(page, true);
    await page.goto('/auth/reset-password?oobCode=valid-code');
    const password = page.locator('input[type="password"]');
    await expect(password).toBeVisible();
    await password.fill('a-new-password');
    await page.getByRole('button', { name: /save/i }).click();
    await expect(page.locator('.bg-emerald-100')).toBeVisible();
    expect(confirms).toHaveLength(1);
    expect(confirms[0]!.postDataJSON()).toMatchObject({
      oobCode: 'valid-code',
      newPassword: 'a-new-password'
    });
  });
});
