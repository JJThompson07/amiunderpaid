import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import { computeMoneyAndPlace } from '../shared/utils/moneyAndPlace';
import { mockAll, MONEY_FIGURES, PROFILE, salaryEntry, signInTo } from './support/consumerCv';
import { expectNoSideScroll } from './support/layout';
import { pickMonth } from './support/monthPicker';

// "How far your pay goes" (openspec money-and-place, task 6.2): the dashboard card, the
// /account/living page, the region and take-home settings and the privacy policy. Every
// /api/account/** call, Firebase Auth, Firestore and Algolia are mocked (e2e/support/consumerCv.ts);
// the money-and-place mock runs the real shared calculation over fixed official figures
// (MONEY_FIGURES), so the figures below are worked out from those, not read back from the page.
// The banner is Declined and Google Analytics is never reached (CODE_STANDARDS §10).

// the newest salary is from March 2026, inside the mocked CPIH series (Jan 2024 to Nov 2026)
const NEWEST = salaryEntry('s1', PROFILE.salary, '2026-03-10T12:00:00.000Z');

const box = async (
  page: Page,
  testId: string
): Promise<{ x: number; y: number; width: number; height: number }> => {
  const found = await page.getByTestId(testId).boundingBox();
  expect(found, testId).not.toBeNull();
  return found!;
};

for (const viewport of [
  { width: 1280, height: 900 },
  { width: 390, height: 844 }
]) {
  test.describe(`at ${viewport.width}px`, () => {
    test.use({ viewport });

    test('the dashboard card sums up how far the pay goes, after Your pay', async ({ page }) => {
      await mockAll(page, { salaryEntries: [NEWEST] });
      await signInTo(page, '/account');

      const card = page.getByTestId('money-card');
      await expect(card.getByTestId('money-card-figures')).toBeVisible();
      // no home region saved: living costs use the work region
      await expect(card.getByTestId('money-card-where')).toContainText('South East');
      // £95,000 in England, no loan or pension: £5,471 a month; £1,480 rent is 27% of it
      await expect(card.getByTestId('money-card-take-home')).toContainText('£5,471');
      await expect(card.getByTestId('money-card-rent')).toContainText('27%');
      // £388,000 over £95,000
      await expect(card.getByTestId('money-card-house')).toContainText('4.1×');
      // one salary only: no change to show yet
      await expect(card.getByTestId('money-card-prices')).toContainText('–');
      await expect(card.getByTestId('money-card-prices')).toContainText('Add your previous salary');
      await expect(page.getByTestId('money-summary')).toContainText(
        'rent where you live takes 27% of your take-home'
      );
      await expect(card.getByTestId('money-card-link')).toHaveAttribute('href', '/account/living');

      const pay = await box(page, 'pay-card');
      const money = await box(page, 'money-card');
      expect(pay.y + pay.height).toBeLessThanOrEqual(money.y);
      await expectNoSideScroll(page);
    });

    test('the page shows four cards, and an earlier salary compares pay with prices', async ({
      page
    }) => {
      const mocks = await mockAll(page, { salaryEntries: [NEWEST] });
      await signInTo(page, '/account/living');

      await expect(page.getByTestId('living-subtitle')).toContainText('£95,000');
      await expect(page.getByTestId('living-subtitle')).toContainText('South East');
      await expect(page.getByTestId('living-change')).toHaveAttribute(
        'href',
        '/account/settings#profile'
      );
      const cards = ['living-take-home', 'living-rent', 'living-house', 'living-prices'];
      for (const id of cards) {
        await expect(page.getByTestId(id)).toBeVisible();
      }
      if (viewport.width < 768) {
        // one column on a phone, in order
        const boxes = await Promise.all(cards.map((id) => box(page, id)));
        boxes.slice(1).forEach((below, index) => {
          const above = boxes[index]!;
          expect(above.y + above.height).toBeLessThanOrEqual(below.y);
        });
      }
      await expect(page.getByTestId('living-take-home-value')).toContainText('£5,471');
      // typical pay for the job is £61,200: £3,838 a month, £1,634 less
      await expect(page.getByTestId('living-take-home-typical')).toContainText('£3,838');
      await expect(page.getByTestId('living-rent-source')).toContainText('£1,480');
      await expect(page.getByTestId('living-rent-left')).toContainText(
        'Leaves you £3,991 a month after rent.'
      );
      await expect(page.getByTestId('living-house-source')).toContainText('£388,000');
      // 4.5 × £95,000 = £427,500, shown to the nearest £1,000
      await expect(page.getByTestId('living-house-lenders')).toContainText('£428,000');
      await expect(page.getByTestId('living-sources')).toContainText('ONS CPIH');

      // 9b's Jobs for you is here (openspec jobs-and-salary-pages); 9c's link and the report
      // style switch are not
      const hrefs = await page
        .getByTestId('account-page-content')
        .getByRole('link')
        .evaluateAll((links) => links.map((link) => link.getAttribute('href')));
      for (const href of hrefs) {
        expect([
          '/account',
          '/account/settings#profile',
          '/account/progress',
          '/jobs/senior-finance-analyst/uk/south-east',
          '/account/regions'
        ]).toContain(href);
      }
      await expect(page.getByRole('button', { name: /^(Bold|Light)$/ })).toHaveCount(0);
      await expectNoSideScroll(page);

      // add the salary before this one: March 2025, £88,000
      const form = page.getByTestId('living-previous-form');
      await form.getByTestId('living-previous-salary').fill('88000');
      await pickMonth(form, 'living-previous-month', '2025-03');
      await expect(form.getByTestId('living-previous-month')).toHaveText('March 2025');
      await form.getByTestId('living-previous-add').click();

      // +8.0% in cash; CPIH 130.0 → 132.25 (+2.2%), so a real rise of 5.6%
      const detail = page.getByTestId('living-prices-detail');
      await expect(detail).toContainText('£88,000');
      await expect(detail).toContainText('+8.0%');
      await expect(detail).toContainText('Prices rose 2.2%');
      await expect(page.getByTestId('living-prices')).toContainText('+5.6%');
      await expect(page.getByTestId('living-prices-verdict')).toContainText(
        'Your last rise beat inflation.'
      );
      // £95,000 in March 2025 money, to the nearest £100
      await expect(page.getByTestId('living-prices-verdict')).toContainText('£92,900');
      expect(mocks).toContainEqual({
        call: 'POST /api/account/salary-history',
        body: { action: 'previous', salary: 88000, month: '2025-03' }
      });
      // the saved salary is unchanged
      expect(mocks.salary.salary).toBe(PROFILE.salary);
      await expectNoSideScroll(page);
    });
  });
}

test('an earlier salary must be before the newest one: later months are greyed out', async ({
  page
}) => {
  const mocks = await mockAll(page, { salaryEntries: [NEWEST] });
  await signInTo(page, '/account/living');
  const form = page.getByTestId('living-previous-form');
  const field = form.getByTestId('living-previous-month');
  await field.click();
  // it opens on the newest salary's year: March 2026 and later can't be picked
  const panel = form.getByTestId('living-previous-month-panel');
  await expect(form.getByTestId('living-previous-month-year')).toHaveText('2026');
  await expect(panel.getByTestId('living-previous-month-month-02')).toBeEnabled();
  await expect(panel.getByTestId('living-previous-month-month-03')).toBeDisabled();
  await expect(panel.getByTestId('living-previous-month-year-next')).toBeDisabled();
  await expect(panel).toContainText('Before March 2026, when your current salary started.');
  // back a year, then forward onto 2026 by keyboard: the arrow turns off, focus stays in the
  // panel, so Escape still closes it
  await panel.getByTestId('living-previous-month-year-previous').click();
  await panel.getByTestId('living-previous-month-year-next').focus();
  await page.keyboard.press('Enter');
  await expect(form.getByTestId('living-previous-month-year')).toHaveText('2026');
  await expect(panel.getByTestId('living-previous-month-month-01')).toBeFocused();
  // Escape closes it and puts focus back on the field, with nothing picked
  await page.keyboard.press('Escape');
  await expect(panel).toHaveCount(0);
  await expect(field).toBeFocused();
  await form.getByTestId('living-previous-salary').fill('88000');
  await form.getByTestId('living-previous-add').click();
  await expect(form.getByTestId('living-previous-error')).toContainText('March 2026');
  expect(mocks.some(({ call }) => call === 'POST /api/account/salary-history')).toBe(false);
});

test('with the salary history not loaded, the month error still makes sense', async ({ page }) => {
  await mockAll(page, {
    salaryEntries: [NEWEST],
    salaryHistory: (route) =>
      route.fulfill({ status: 503, json: { statusMessage: 'Service unavailable.' } })
  });
  await signInTo(page, '/account/living');
  const form = page.getByTestId('living-previous-form');
  await form.getByTestId('living-previous-salary').fill('88000');
  await form.getByTestId('living-previous-add').click();
  await expect(form.getByTestId('living-previous-error')).toContainText(
    'Choose the month it started, before your current salary.'
  );
  await expect(form.getByTestId('living-previous-error')).not.toContainText('before .');
});

test('prices that fell between the two salaries read as a fall', async ({ page }) => {
  const earlier = salaryEntry('p1', 88000, '2025-03-01T00:00:00.000Z', 'previous');
  // CPIH 131.0 in March 2025 down to 130.6 in March 2026: a fall of 0.3%
  const series = MONEY_FIGURES.cpih.series.map((point) => ({
    ...point,
    index: point.month === '2025-03' ? 131 : point.month === '2026-03' ? 130.6 : point.index
  }));
  await mockAll(page, {
    salaryEntries: [NEWEST, earlier],
    moneyAndPlace: (route) =>
      route.fulfill({
        json: computeMoneyAndPlace({
          ...MONEY_FIGURES,
          cpih: { series, latest: series[series.length - 1]! },
          profile: PROFILE,
          entries: [NEWEST, earlier]
        })
      })
  });
  await signInTo(page, '/account/living');
  const detail = page.getByTestId('living-prices-detail');
  await expect(detail).toContainText('Prices fell 0.3%');
  await expect(detail).not.toContainText('-0.3');
});

test('no rise while prices fell says they fell', async ({ page }) => {
  const same = salaryEntry('s0', PROFILE.salary, '2025-03-10T12:00:00.000Z');
  // CPIH 139.0 in March 2025, 138.5 in November 2026 (the latest): a fall of 0.4%
  const series = MONEY_FIGURES.cpih.series.map((point) =>
    point.month === '2025-03' ? { ...point, index: 139 } : point
  );
  await mockAll(page, {
    salaryEntries: [NEWEST, same],
    moneyAndPlace: (route) =>
      route.fulfill({
        json: computeMoneyAndPlace({
          ...MONEY_FIGURES,
          cpih: { series, latest: series[series.length - 1]! },
          profile: PROFILE,
          entries: [NEWEST, same]
        })
      })
  });
  await signInTo(page, '/account/living');
  await expect(page.getByTestId('living-prices-no-rise')).toContainText(
    'No rise since March 2025, and prices have fallen 0.4% since then.'
  );
});

test('rent a few pence over take-home leaves £0, not "£0 more"', async ({ page }) => {
  const base = computeMoneyAndPlace({ ...MONEY_FIGURES, profile: PROFILE, entries: [NEWEST] });
  if (base.status !== 'ready') {
    throw new Error('expected a ready answer');
  }
  // 30p more than the exact take-home
  const rent = { ...MONEY_FIGURES.rent, average: base.takeHome.monthly + 0.3 };
  await mockAll(page, {
    salaryEntries: [NEWEST],
    moneyAndPlace: (route) =>
      route.fulfill({
        json: computeMoneyAndPlace({ ...MONEY_FIGURES, rent, profile: PROFILE, entries: [NEWEST] })
      })
  });
  await signInTo(page, '/account/living');
  await expect(page.getByTestId('living-rent-left')).toContainText(
    'Leaves you £0 a month after rent.'
  );
});

test('Edit on the take-home card saves a student loan and pension', async ({ page }) => {
  const mocks = await mockAll(page, { salaryEntries: [NEWEST] });
  await signInTo(page, '/account/living');
  await expect(page.getByTestId('living-take-home-value')).toContainText('£5,471');
  await expect(page.getByTestId('living-take-home-detail')).toContainText(
    "We've assumed no student loan or pension."
  );

  await page.getByTestId('living-take-home-edit').click();
  await page.getByTestId('take-home-student-loan').selectOption('plan2');
  await page.getByTestId('take-home-pension-pct').fill('5');
  await page.getByTestId('take-home-pension-method').selectOption('salary_sacrifice');
  await page.getByTestId('take-home-save').click();

  // Plan 2 and a 5% salary sacrifice pension: £4,785 a month, and rent is now 31%
  await expect(page.getByTestId('living-take-home-value')).toContainText('£4,785');
  await expect(page.getByTestId('living-take-home-detail')).toContainText(
    'Plan 2 student loan and a 5% pension (salary sacrifice)'
  );
  await expect(page.getByTestId('living-rent')).toContainText('31%');
  await expect(page.getByTestId('take-home-form')).toHaveCount(0);
  expect(mocks).toContainEqual({
    call: 'PATCH /api/account',
    body: { studentLoan: 'plan2', pensionPct: 5, pensionMethod: 'salary_sacrifice' }
  });
});

test('after a reload, Edit starts from the saved loan and pension', async ({ page }) => {
  const mocks = await mockAll(page, {
    salaryEntries: [NEWEST],
    profile: { studentLoan: 'plan2', pensionPct: 7.456, pensionMethod: 'net_pay' }
  });
  await signInTo(page, '/account/living');
  // let the page finish loading first, as the other reload tests do: reloading straight after the
  // sign-in can beat Firebase saving the session, and lands on the login page
  await expect(page.getByTestId('living-take-home-value')).toBeVisible();
  // a fresh load: nothing in this tab has read the profile yet
  await page.reload();
  // the pension as entered, never rounded to 7.5
  await expect(page.getByTestId('living-take-home-detail')).toContainText('a 7.456% pension');
  await page.getByTestId('living-take-home-edit').click();
  await expect(page.getByTestId('take-home-student-loan')).toHaveValue('plan2');
  await expect(page.getByTestId('take-home-pension-pct')).toHaveValue('7.456');
  await expect(page.getByTestId('take-home-pension-method')).toHaveValue('net_pay');
  await page.getByTestId('take-home-save').click();
  await expect(page.getByTestId('take-home-form')).toHaveCount(0);
  expect(mocks.account).toMatchObject({
    studentLoan: 'plan2',
    pensionPct: 7.456,
    pensionMethod: 'net_pay'
  });
});

test('settings saves where they live, and "I live where I work"', async ({ page }) => {
  const mocks = await mockAll(page, { salaryEntries: [NEWEST] });
  await signInTo(page, '/account/settings');
  const form = page.getByTestId('settings-profile');
  await expect(form.getByTestId('profile-location')).toHaveValue('E12000008');
  await expect(form.getByTestId('profile-same-place')).not.toBeChecked();

  await form.getByTestId('profile-home-location').selectOption({ label: 'London' });
  await form.getByTestId('profile-save').click();
  await expect(page.getByText('Profile saved.')).toBeVisible();
  expect(mocks).toContainEqual({
    call: 'PATCH /api/account',
    body: expect.objectContaining({ workRegionGss: 'E12000008', homeRegionGss: 'E12000007' })
  });
  expect(mocks.account.homeLocation).toBe('London');

  await form.getByTestId('profile-same-place').check();
  await expect(form.getByTestId('profile-home-location')).toHaveCount(0);
  await form.getByTestId('profile-save').click();
  await expect
    .poll(() =>
      mocks
        .filter(({ call }) => call === 'PATCH /api/account')
        .map(({ body }) => body as Record<string, unknown>)
        .some((body) => body.liveWhereYouWork === true)
    )
    .toBe(true);
  expect(mocks.account.homeLocation).toBeNull();

  // the take-home section: a Plan 1 loan, no pension
  const takeHome = page.getByTestId('settings-take-home');
  await takeHome.getByTestId('take-home-student-loan').selectOption('plan1');
  await takeHome.getByTestId('take-home-save').click();
  await expect.poll(() => mocks.account.studentLoan).toBe('plan1');
  expect(mocks).toContainEqual({
    call: 'PATCH /api/account',
    body: { studentLoan: 'plan1', pensionPct: null, pensionMethod: null }
  });

  // all three persist
  await page.reload();
  await expect(form.getByTestId('profile-same-place')).toBeChecked();
  await expect(form.getByTestId('profile-home-location')).toHaveCount(0);
  await expect(takeHome.getByTestId('take-home-student-loan')).toHaveValue('plan1');

  // the dashboard card reads the new place
  await page.goto('/account');
  await expect(page.getByTestId('money-card-where')).toContainText('South East');
  await expect(page.getByTestId('money-card-where')).toContainText('live and work');
});

test('a home region shows on the card', async ({ page }) => {
  await mockAll(page, {
    salaryEntries: [NEWEST],
    profile: { homeLocation: 'London', homeLocationGss: 'E12000007' }
  });
  await signInTo(page, '/account');
  await expect(page.getByTestId('money-card-where')).toHaveText('Where you live: London');
});

test('the card asks for a place or a salary when the answer says one is missing', async ({
  page
}) => {
  let answer = { status: 'missing_place' };
  await mockAll(page, {
    moneyAndPlace: (route) => route.fulfill({ json: answer })
  });
  await signInTo(page, '/account');
  const card = page.getByTestId('money-card');
  await expect(card.getByTestId('money-card-no-place')).toBeVisible();
  await expect(card.getByTestId('money-card-no-place-link')).toHaveAttribute(
    'href',
    '/account/settings#profile'
  );
  await expect(card.getByTestId('money-card-link')).toHaveCount(0);

  answer = { status: 'missing_salary' };
  await page.goto('/account/living');
  await expect(page.getByTestId('living-missing')).toBeVisible();
  await page.getByTestId('account-breadcrumb-0').click();
  await expect(card.getByTestId('money-card-no-salary')).toBeVisible();
  await expect(card.getByTestId('money-card-link')).toHaveCount(0);
});

test('a failure offers a retry and leaves the rest of the dashboard working', async ({ page }) => {
  let failing = true;
  await mockAll(page, {
    salaryEntries: [NEWEST],
    moneyAndPlace: (route) =>
      failing
        ? route.fulfill({ status: 503, json: { statusMessage: 'Service unavailable.' } })
        : route.fulfill({
            json: computeMoneyAndPlace({ ...MONEY_FIGURES, profile: PROFILE, entries: [NEWEST] })
          })
  });
  await signInTo(page, '/account');
  const card = page.getByTestId('money-card');
  await expect(card.getByTestId('money-card-error')).toBeVisible();
  await expect(page.getByTestId('pay-card-salary')).toBeVisible();
  await expect(page.getByTestId('profile-summary')).toBeVisible();

  failing = false;
  await card.getByTestId('money-card-retry').click();
  await expect(card.getByTestId('money-card-take-home')).toContainText('£5,471');
});

test('the privacy policy says what is kept for "How far your pay goes"', async ({ page }) => {
  await mockAll(page);
  await page.goto('/privacy-policy');
  const decline = page.getByRole('button', { name: 'Decline' });
  if (await decline.isVisible().catch(() => false)) {
    await decline.click();
  }
  const consumers = page.getByTestId('privacy-consumers');
  await expect(consumers).toContainText('the region you work in');
  await expect(consumers).toContainText('the region you live in, or that you live where you work');
  await expect(consumers).toContainText('your student loan plan');
  await expect(consumers).toContainText('the salary you had before your current one');
  await expect(consumers).toContainText('they are never sent to the AI');
});
