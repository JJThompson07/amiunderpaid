// cspell:ignore finanse
import { expect, test } from '@playwright/test';
import type { Page, Route } from '@playwright/test';
import {
  PROFILE as ACCOUNT,
  CV_READ_DATA,
  mockAll,
  PAY_READY,
  PAY_WORK,
  savedCv,
  savedVersion,
  signInTo,
  ukPayReady
} from './support/consumerCv';
import type { MockVersion } from './support/consumerCv';
import { scoredFields, summaryFields, unscored } from './support/cvScoreMock';
import type { MockFlag } from './support/cvScoreMock';

// The 4a dashboard (openspec dashboard, task 6.2): /account's banner, CV score, Your pay, Quick
// questions, profile, CVs and next move, in each state, and "Answer now" opening the score page at
// its question. Every Firebase, analytics and /api/account/** call is mocked
// (e2e/support/consumerCv.ts); the mocked score server runs the real rules, never an AI.

const role = (
  title: string,
  start: string,
  end: string,
  lines: string[],
  achievements: string[] = []
): MockVersion['profile']['roles'][number] => ({
  title,
  employer: null,
  start,
  end,
  partTime: false,
  responsibilities: lines,
  achievements,
  socCode: '1131',
  matchedRole: 'Financial managers and directors'
});

// older role first (out of order), no education and a misspelt word: three quick questions
const CAREER: MockVersion['profile'] = {
  summary: 'Finance leader.',
  roles: [
    role(
      'Financial Controller',
      '2019-01',
      '2021-06',
      ['Ran month-end close'],
      ['Cut close time by 40%']
    ),
    role('Finance Director', '2021-07', 'present', [
      'Led budgeting and refinancing',
      'Ran the finanse team'
    ])
  ],
  careerBreaks: [],
  skills: ['Budgeting', 'Refinancing', 'Financial modelling', 'Excel'],
  education: [],
  certifications: [],
  projects: [],
  languages: []
};

const FLAG: MockFlag = {
  location: 'role_responsibility',
  itemIndex: 1,
  lineIndex: 1,
  flaggedText: 'finanse',
  suggestion: 'finance',
  kind: 'spelling'
};

const scored = (n: number): MockVersion => savedVersion(n, CAREER, scoredFields());

const box = async (
  page: Page,
  testId: string
): Promise<{ x: number; y: number; width: number; height: number }> => {
  const found = await page.getByTestId(testId).boundingBox();
  expect(found, testId).not.toBeNull();
  return found!;
};

const payWith =
  (body: Record<string, unknown>) =>
  (route: Route): Promise<void> =>
    route.fulfill({ json: body });

const VIEWPORTS = [
  { width: 1280, height: 900 },
  { width: 390, height: 844 }
];

test.describe('with a career profile', () => {
  for (const viewport of VIEWPORTS) {
    test(`shows how we see you, score, pay, questions, profile and next move at ${viewport.width}px`, async ({
      page
    }) => {
      await page.setViewportSize(viewport);
      const payUrls: string[] = [];
      page.on('request', (request) => {
        if (request.url().includes('/api/account/pay')) {
          payUrls.push(request.url());
        }
      });
      await mockAll(page, {
        versions: [scored(3), savedVersion(2, CAREER, summaryFields(10))],
        score: { flags: [FLAG], used: 3 }
      });
      await signInTo(page, '/account');

      // 1. the banner
      const banner = page.getByTestId('account-home');
      await expect(banner).toContainText('Hi, Liz');
      await expect(page.getByTestId('account-home-summary')).toContainText("Here's how we see you");
      await expect(page.getByTestId('account-home-summary')).toContainText(
        'Financial managers and directors, '
      );
      // the CV score isn't repeated here: its card says it (openspec account-navigation)
      const metrics = page.getByTestId('account-home-metrics');
      await expect(metrics).not.toContainText('CV score');
      await expect(metrics).not.toContainText('/100');
      await expect(metrics).toContainText('Effective years');
      await expect(metrics).toContainText('Skills4');

      // 2. the CV score: ring, change since Version 2, the best fix
      const card = page.getByTestId('cv-score-card');
      const total = Number(await card.getByTestId('cv-score-card-total').textContent());
      expect(total).toBeGreaterThan(10);
      await expect(card.getByTestId('cv-score-card-delta')).toHaveText(
        `+${total - 10} since Version 2`
      );
      await expect(card).toContainText('Version 3 · scored');
      await expect(card.getByTestId('cv-score-card-fix')).toContainText('Your best fix');
      await expect(card.getByTestId('cv-score-card-link')).toHaveAttribute(
        'href',
        '/account/score'
      );

      // Your pay: official figures only, and the salary never in the URL
      const pay = page.getByTestId('pay-card');
      await expect(pay.getByTestId('pay-card-salary')).toHaveText('£95,000');
      await expect(pay.getByTestId('pay-card-difference')).toHaveText('£33,800 above typical pay');
      await expect(pay.getByTestId('pay-card-context')).toHaveText(
        'for Finance and investment analysts and advisers in South East'
      );
      // the marks sit inside the bar, so £95,000 shows past the 75th percentile (£80,100), not at it
      const bar = pay.getByTestId('pay-card-bar');
      await expect(bar.getByTestId('benchmark-bar-mid')).toHaveText(/Typical\s*£61,200/);
      await expect(bar.getByTestId('benchmark-bar-high')).toHaveText(/75th\]?\s*£80,100/);
      await expect(bar.getByTestId('benchmark-bar-callout')).toContainText('£95,000');
      await expect(pay.getByTestId('pay-card-source')).toHaveText(
        'Official figures (ONS, 2025). Live job adverts are on the full results.'
      );
      await expect(pay.getByTestId('pay-card-fallback')).toHaveCount(0);
      const payLink = new URL(
        (await pay.getByTestId('pay-card-link').getAttribute('href')) ?? '',
        'http://localhost'
      );
      // places are regions now (openspec money-and-place)
      expect(payLink.pathname).toBe('/salary/senior-finance-analyst/uk/south-east');
      expect(payUrls.length).toBeGreaterThan(0);
      expect(payUrls.every((url) => new URL(url).search === '')).toBe(true);

      // 3. quick questions: education, the role order and the spelling
      const questions = page.getByTestId('quick-questions');
      await expect(questions.getByTestId('quick-questions-count')).toHaveText('3');
      await expect(questions).toContainText('Free, and no scored save used.');
      await expect(questions).toContainText('Also waiting:');
      await expect(questions.getByTestId('quick-questions-answer')).toHaveAttribute(
        'href',
        /\/account\/score\?question=/
      );

      // 4. profile and CVs, with the career strip
      await expect(page.getByTestId('profile-summary-job-title')).toHaveText(ACCOUNT.jobTitle);
      await expect(page.getByTestId('career-profile-version')).toContainText('Version 3');
      await expect(page.getByTestId('career-profile-open')).toHaveAttribute(
        'href',
        '/account/profile'
      );
      await expect(page.getByTestId('cv-card')).toBeVisible();

      // 5. next move: the pay check and the coming-soon card with nothing to tick; the scored
      // saves left moved to the CV score card (openspec account-navigation)
      await expect(card.getByTestId('cv-score-card-saves')).toContainText('17 scored saves left');
      const next = page.getByTestId('what-next');
      await expect(next.getByTestId('what-next-cv')).toHaveCount(0);
      await expect(next.getByTestId('what-next-check-pay')).toContainText('Check your pay in full');
      const jobs = next.getByTestId('what-next-jobs');
      await expect(jobs).toContainText('Coming soon');
      await expect(jobs.locator('input, button, a')).toHaveCount(0);

      // 6. Your progress (openspec dashboard-history): one small card after next move, opening
      // the progress page; the timeline and history live there, and no nudge without a salary
      // history. Still not here: credits or tool cards.
      const progress = page.getByTestId('progress-card');
      await expect(progress).toBeVisible();
      await expect(progress.getByTestId('progress-card-link')).toHaveAttribute(
        'href',
        '/account/progress'
      );
      await expect(page.getByTestId('salary-nudge')).toHaveCount(0);
      await expect(page.getByTestId('progress-career')).toHaveCount(0);
      await expect(page.getByTestId('progress-history')).toHaveCount(0);
      // the side menu names Credits; the dashboard itself sells nothing
      await expect(page.getByTestId('account-page-content')).not.toContainText(/credit|buy/i);

      // the order: side by side on desktop, stacked in the same order on a phone
      // "How far your pay goes" follows Your pay (openspec money-and-place)
      const rows = ['account-home', 'cv-score-card', 'pay-card', 'money-card', 'quick-questions'];
      const boxes = await Promise.all(
        [...rows, 'profile-summary', 'cv-card', 'what-next'].map((id) => box(page, id))
      );
      const [home, score, payBox, money, quick, profile, cvs, whatNext] = boxes;
      if (viewport.width >= 900) {
        expect(score!.x + score!.width).toBeLessThanOrEqual(payBox!.x);
        expect(Math.abs(score!.y - payBox!.y)).toBeLessThan(2);
        expect(profile!.x + profile!.width).toBeLessThanOrEqual(cvs!.x);
        expect(score!.y + score!.height).toBeLessThanOrEqual(money!.y);
      } else {
        expect(score!.y + score!.height).toBeLessThanOrEqual(payBox!.y);
        expect(profile!.y + profile!.height).toBeLessThanOrEqual(cvs!.y);
      }
      expect(payBox!.y + payBox!.height).toBeLessThanOrEqual(money!.y);
      expect(money!.y + money!.height).toBeLessThanOrEqual(quick!.y);
      expect(home!.y + home!.height).toBeLessThanOrEqual(score!.y);
      expect(quick!.y + quick!.height).toBeLessThanOrEqual(profile!.y);
      expect(cvs!.y + cvs!.height).toBeLessThanOrEqual(whatNext!.y);
      const progressBox = await box(page, 'progress-card');
      expect(whatNext!.y + whatNext!.height).toBeLessThanOrEqual(progressBox.y);
    });
  }

  test('shows only the band when no role has a job group', async ({ page }) => {
    const version = scored(1);
    version.experience = { ...version.experience, currentSoc: null };
    await mockAll(page, { versions: [version] });
    await signInTo(page, '/account');
    await expect(page.getByTestId('account-home-summary')).toContainText(/^.*\b\w+ band$/);
    await expect(page.getByTestId('account-home-summary')).not.toContainText(
      'Financial managers and directors'
    );
  });

  test('"Answer now" opens the score page at the first question', async ({ page }) => {
    await mockAll(page, { versions: [scored(1)], score: { flags: [FLAG] } });
    await signInTo(page, '/account');
    const href = await page.getByTestId('quick-questions-answer').getAttribute('href');
    const id = new URL(href ?? '', 'http://localhost').searchParams.get('question') ?? '';
    expect(id).not.toBe('');

    await page.getByTestId('quick-questions-answer').click();
    await expect(page).toHaveURL(/\/account\/score\?question=/);
    const areaId = id.split(':')[0];
    const area = page.getByTestId(`cv-score-area-${areaId}`);
    await expect(area.getByRole('button').first()).toHaveAttribute('aria-expanded', 'true');
    await expect(area.locator('[inert]')).toHaveCount(0);
    await expect(page.locator(`[id="question-${id}"]`)).toBeInViewport();
  });

  test('an unknown question on the score page is ignored', async ({ page }) => {
    await mockAll(page, { versions: [scored(1)], score: { flags: [FLAG] } });
    await signInTo(page, '/account/score?question=unknown:id');
    await expect(page.getByTestId('cv-score-areas')).toBeVisible();
    await expect(page.getByTestId('cv-score-areas').locator('[aria-expanded="true"]')).toHaveCount(
      0
    );
  });

  test('no quick questions: the row is gone', async ({ page }) => {
    // newest first, with education: nothing left to answer in place
    const tidy: MockVersion['profile'] = {
      ...CAREER,
      roles: [...CAREER.roles].reverse().map((item) => ({
        ...item,
        responsibilities: item.responsibilities.map((line) => line.replace('finanse', 'finance'))
      })),
      education: [{ institution: 'University', qualification: 'BSc', start: null, end: '2010' }]
    } as MockVersion['profile'];
    await mockAll(page, { versions: [savedVersion(1, tidy, scoredFields())] });
    await signInTo(page, '/account');
    await expect(page.getByTestId('cv-score-card-total')).toBeVisible();
    await expect(page.getByTestId('quick-questions')).toHaveCount(0);
  });
});

test.describe('no career profile yet', () => {
  for (const viewport of VIEWPORTS) {
    test(`asks for a CV or the form, at ${viewport.width}px`, async ({ page }) => {
      await page.setViewportSize(viewport);
      await mockAll(page);
      await signInTo(page, '/account');

      await expect(page.getByTestId('account-home-upload')).toHaveAttribute('href', '/account/cv');
      await expect(page.getByTestId('account-home-manual')).toHaveAttribute(
        'href',
        '/account/profile?mode=manual'
      );
      await expect(page.getByTestId('account-home-metrics')).toHaveCount(0);
      const card = page.getByTestId('cv-score-card');
      await expect(card).toContainText('Your free CV score');
      await expect(card.getByTestId('cv-score-card-upload')).toBeVisible();
      await expect(card.getByTestId('cv-score-card-manual')).toBeVisible();
      await expect(page.getByTestId('quick-questions')).toHaveCount(0);
      await expect(page.getByTestId('profile-career-strip')).toHaveCount(0);
      // the banner and the score card offer it; "What next" doesn't say it a third time
      await expect(page.getByTestId('what-next-cv')).toHaveCount(0);
      await expect(card.getByTestId('cv-score-card-saves')).toHaveCount(0);
      await expect(page.getByTestId('pay-card-salary')).toBeVisible();
    });
  }
});

// the 1 Jan 2027 walkthrough: with a CV saved but never turned into a career profile (its read
// failed, or they left before confirming), every "get your score" offered only an upload
test.describe('a CV saved, no career profile yet', () => {
  test('scores the saved CV first, with uploading a new one beside it', async ({ page }) => {
    await mockAll(page, { cvs: [savedCv('cv-1', 'Finance CV', 18)] });
    await signInTo(page, '/account');

    const readIt = '/account/cvs?cv=cv-1';
    await expect(page.getByTestId('account-home-saved')).toHaveAttribute('href', readIt);
    await expect(page.getByTestId('account-home-upload')).toHaveAttribute('href', '/account/cv');
    await expect(page.getByTestId('account-home-upload')).toContainText('Upload a new CV');
    const card = page.getByTestId('cv-score-card');
    await expect(card.getByTestId('cv-score-card-saved')).toHaveAttribute('href', readIt);
    await expect(card.getByTestId('cv-score-card-upload')).toContainText('Upload a new CV');

    await page.goto('/account/score');
    await expect(page.getByTestId('cv-score-empty-saved')).toHaveAttribute('href', readIt);
    await expect(page.getByTestId('cv-score-empty-upload')).toHaveAttribute('href', '/account/cv');
  });

  test('a read CV goes to the profile form filled from it', async ({ page }) => {
    const read = { data: CV_READ_DATA, depth: 'base', readAt: '2026-12-18T10:00:00.000Z' };
    await mockAll(page, { cvs: [savedCv('cv-1', 'Finance CV', 18, { read })] });
    await signInTo(page, '/account');
    await expect(page.getByTestId('account-home-saved')).toHaveAttribute(
      'href',
      '/account/profile?cv=cv-1'
    );
  });

  test('several saved CVs go to the list, to choose one', async ({ page }) => {
    await mockAll(page, {
      cvs: [savedCv('cv-2', 'Platform CV', 19), savedCv('cv-1', 'Finance CV', 18)]
    });
    await signInTo(page, '/account');
    await expect(page.getByTestId('cv-score-card-saved')).toHaveAttribute('href', '/account/cvs');
  });
});

test.describe('Your pay', () => {
  test('a national figure is labelled as one', async ({ page }) => {
    await mockAll(page, {
      profile: { location: 'Northern Ireland', locationGss: 'N92000002' },
      pay: payWith(
        ukPayReady({
          ...PAY_WORK,
          areaName: 'UK',
          accountLocation: 'Northern Ireland',
          basis: 'national'
        })
      )
    });
    await signInTo(page, '/account');
    const pay = page.getByTestId('pay-card');
    await expect(pay.getByTestId('pay-card-context')).toContainText('across the UK');
    await expect(pay.getByTestId('pay-card-fallback')).toContainText('UK-wide figure');
    await expect(pay.getByTestId('pay-card-fallback')).toContainText('Northern Ireland');
  });

  test('asks for what is missing', async ({ page }) => {
    await mockAll(page, { pay: payWith({ status: 'missing_job_group', salary: 95000 }) });
    await signInTo(page, '/account');
    await expect(page.getByTestId('pay-card')).toContainText('Pick your job group');
    await expect(page.getByTestId('pay-card-link')).toHaveCount(0);
  });

  test('a failure offers a retry and leaves the rest of the page working', async ({ page }) => {
    let failing = true;
    await mockAll(page, {
      versions: [scored(1)],
      pay: (route) =>
        failing
          ? route.fulfill({ status: 503, json: { statusMessage: 'Unavailable.' } })
          : route.fulfill({ json: PAY_READY })
    });
    await signInTo(page, '/account');
    await expect(page.getByTestId('pay-card-error')).toContainText(
      "We couldn't load your pay comparison."
    );
    await expect(page.getByTestId('cv-score-card-total')).toBeVisible();
    await expect(page.getByTestId('profile-summary')).toBeVisible();
    await expect(page.getByTestId('cv-card')).toBeVisible();
    await expect(page.getByTestId('what-next')).toBeVisible();
    failing = false;
    await page.getByTestId('pay-card-retry').click();
    await expect(page.getByTestId('pay-card-salary')).toHaveText('£95,000');
  });
});

test.describe('latest version not scored', () => {
  test('cap reached: the last score stays, with no questions', async ({ page }) => {
    await mockAll(page, {
      versions: [savedVersion(2, CAREER, unscored('cap_reached')), scored(1)],
      score: { flags: [FLAG], used: 20 }
    });
    await signInTo(page, '/account');
    const card = page.getByTestId('cv-score-card');
    await expect(card.getByTestId('cv-score-card-status')).toContainText('Version 2');
    await expect(card.getByTestId('cv-score-card-total')).toBeVisible();
    await expect(card).toContainText('Last scored: Version 1');
    await expect(page.getByTestId('quick-questions')).toHaveCount(0);
    // the notice gives the date they come back, so the card doesn't say it twice
    await expect(card.getByTestId('cv-score-card-status')).toContainText('come back on');
    await expect(card.getByTestId('cv-score-card-saves')).toHaveCount(0);
  });

  test('AI down: "Try scoring again" scores it', async ({ page }) => {
    await mockAll(page, {
      versions: [savedVersion(2, CAREER, unscored('ai_unavailable')), scored(1)],
      score: { mode: 'down', recover: true }
    });
    await signInTo(page, '/account');
    const card = page.getByTestId('cv-score-card');
    await expect(page.getByTestId('quick-questions')).toHaveCount(0);
    await card.getByTestId('cv-score-card-rescore').click();
    await expect(card.getByTestId('cv-score-card-status')).toHaveCount(0);
    await expect(card).toContainText('Version 2 · scored');
  });

  test('waiting for consent: asks for it, with no score shown', async ({ page }) => {
    await mockAll(page, { versions: [savedVersion(1, CAREER)], score: { consent: false } });
    await signInTo(page, '/account');
    const card = page.getByTestId('cv-score-card');
    await expect(card.getByTestId('cv-score-card-status')).toContainText('go-ahead');
    await expect(card.getByTestId('cv-score-card-ring')).toHaveCount(0);
    await expect(card.getByTestId('cv-score-card-link')).toContainText('Get your CV score');
    await expect(page.getByTestId('account-home-metrics')).not.toContainText('CV score');
    await expect(card.getByTestId('cv-score-card-saves')).toHaveCount(0);
  });

  test('an older number-only score shows without an invented fix', async ({ page }) => {
    await mockAll(page, {
      versions: [
        savedVersion(2, CAREER, unscored('ai_unavailable')),
        savedVersion(1, CAREER, summaryFields(60))
      ],
      score: { mode: 'down' }
    });
    await signInTo(page, '/account');
    const card = page.getByTestId('cv-score-card');
    await expect(card.getByTestId('cv-score-card-total')).toHaveText('60');
    await expect(card.getByTestId('cv-score-card-fix')).toHaveCount(0);
    await expect(card).toContainText('Only the number of this older score is kept.');
    await expect(page.getByTestId('account-home-metrics')).not.toContainText('60/100');
    await expect(card.getByTestId('cv-score-card-saves')).toContainText('scored saves left');
    await expect(page.getByTestId('quick-questions')).toHaveCount(0);
  });
});
