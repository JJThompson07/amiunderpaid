import { expect, test } from '@playwright/test';
import type { Locator, Page } from '@playwright/test';
import { CV_READ_DATA, mockAll, savedCv, savedVersion, signInTo } from './support/consumerCv';
import type { MockVersion } from './support/consumerCv';
import { scoredFields, summaryFields, unscored } from './support/cvScoreMock';
import type { MockFlag } from './support/cvScoreMock';

// The CV score (openspec cv-score, task 8.2): /account/score after a save, the skills checklist,
// the results, every in-place answer, and every state (no skills list, monthly cap, AI down,
// background scoring, rules updated, consent on a version saved before scoring). Every Firebase,
// analytics and /api/account/** call is mocked (e2e/support/consumerCv.ts); the mocked score
// server (e2e/support/cvScoreMock.ts) runs the real rules over a fixed read, never an AI.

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

// older role first (out of order), no education, a misspelt word and a project with no link
const PROFILE: MockVersion['profile'] = {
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
  projects: [
    {
      kind: 'project',
      title: 'Cash model',
      description: 'A cash flow model',
      start: null,
      end: null,
      hasLink: false
    }
  ],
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

const scored = (n: number, extra = {}): MockVersion =>
  savedVersion(n, PROFILE, { ...scoredFields(), ...extra });

const total = async (page: Page): Promise<number> =>
  Number(await page.getByTestId('cv-score-total').textContent());

const area = (page: Page, id: string): Locator => page.getByTestId(`cv-score-area-${id}`);
const openArea = async (page: Page, id: string): Promise<Locator> => {
  const found = area(page, id);
  await found.getByRole('button').first().click();
  // a closed area's answers are inert, and a click that lands before it opens does nothing
  await expect(found.locator('[inert]')).toHaveCount(0);
  // and while it grows the page moves, so a press and its release can land on different elements
  // (seen on Firefox under load: the button focused, no click): wait for the opening to finish
  await found
    .locator(':scope > .grid')
    .evaluate((grid) => Promise.all(grid.getAnimations().map((animation) => animation.finished)));
  return found;
};

const scoreCalls = (mocks: { call: string }[]): string[] =>
  mocks.map(({ call }) => call).filter((call) => call.includes('/score'));

test.describe('results', () => {
  for (const viewport of [
    { width: 1280, height: 900 },
    { width: 390, height: 844 }
  ]) {
    test(`show how we see you, the score and how it adds up, at ${viewport.width}px`, async ({
      page
    }) => {
      await page.setViewportSize(viewport);
      await mockAll(page, {
        versions: [scored(2), savedVersion(1, PROFILE)],
        score: { flags: [FLAG], used: 3 }
      });
      await signInTo(page, '/account/score');

      const hero = page.getByTestId('cv-score-hero');
      await expect(hero).toContainText("Here's how we see you");
      await expect(page.getByTestId('cv-score-title')).toHaveText(
        'Financial managers and directors, Senior band'
      );
      await expect(page.getByTestId('cv-score-meta')).toContainText('Version 2 · scored');
      await expect(page.getByTestId('cv-score-ring')).toBeVisible();
      expect(await total(page)).toBeGreaterThan(0);
      // no nudge to a paid tool
      await expect(page.getByTestId('account-page-shell')).not.toContainText(
        /upgrade|buy|premium/i
      );

      await expect(page.getByTestId('cv-score-fix')).toHaveCount(3);
      await expect(page.getByTestId('cv-score-areas')).toContainText('Achievements');
      await page.getByTestId('cv-score-toggle-table').click();
      await expect(page.getByTestId('cv-score-table')).toContainText('Total');
      await page.getByTestId('cv-score-toggle-table').click();
      await expect(area(page, 'readability')).toBeVisible();

      const history = page.getByTestId('cv-score-history-row');
      await expect(history.first()).toContainText('Version 2');
      await expect(history.nth(1)).toContainText('Not scored');
      await expect(page.getByTestId('cv-score-usage')).toContainText(
        '3 of 20 scored saves used this month'
      );

      // the dashboard's score card shows the score and links here
      await page.goto('/account');
      const card = page.getByTestId('cv-score-card');
      await expect(card.getByTestId('cv-score-card-total')).toBeVisible();
      // said once, in the card, not again in the banner (openspec account-navigation)
      await expect(page.getByTestId('account-home-metrics')).not.toContainText('/100');
      const link = card.getByTestId('cv-score-card-link');
      await expect(link).toHaveAttribute('href', '/account/score');
      // the dashboard's other cards are still loading and move it, and on Firefox under load a
      // click on a moving link can be lost: the link is checked above, so try the click again
      await expect(async () => {
        // a click that worked but navigates slowly must not be followed by one on a gone link
        if (!/\/account\/score$/.test(page.url())) {
          await link.click({ timeout: 2_000 });
        }
        await expect(page).toHaveURL(/\/account\/score$/, { timeout: 1_000 });
      }).toPass({ timeout: 15_000 });
    });
  }

  test('a tip names a project with no link, and costs nothing', async ({ page }) => {
    await mockAll(page, { versions: [scored(1)] });
    await signInTo(page, '/account/score');
    const readability = await openArea(page, 'readability');
    const tip = readability.getByTestId('cv-score-reason').filter({ hasText: 'Cash model' });
    await expect(tip).toContainText('Tip only');
  });
});

test.describe('the skills checklist', () => {
  test('comes first, and ticked skills are added with no new AI read', async ({ page }) => {
    const mocks = await mockAll(page, {
      versions: [scored(1, scoredFields({ checklistCompleted: false }))]
    });
    await signInTo(page, '/account/score');
    const checklist = page.getByTestId('cv-score-checklist');
    await expect(checklist).toBeVisible();
    await expect(page.getByTestId('cv-score-results')).toHaveCount(0);
    // a skill the profile already has (by meaning) is never offered
    await expect(checklist).not.toContainText('Financial modelling');
    await expect(checklist.getByRole('link', { name: 'About this data' })).toHaveAttribute(
      'href',
      '/data-sources#esco'
    );
    await expect(checklist).toContainText('ESCO classification of the European Commission');

    await checklist.getByText('IFRS reporting').click();
    await page.getByTestId('cv-score-checklist-add').click();
    await expect(page.getByTestId('cv-score-results')).toBeVisible();
    expect(scoreCalls(mocks)).toEqual(['PATCH /api/account/cv/versions/1/score']);
    expect(mocks.at(-1)?.body).toEqual({
      action: 'complete_checklist',
      addedSkills: ['esco-ifrs']
    });
    expect(mocks.versions[0]?.profile.skills).toContain('IFRS reporting');
  });

  // a US account (openspec us-cv-skills): a US job group with a skills list gets the checklist
  // and a job-specific rating, as a UK one does
  test('a US account gets the checklist and a job-specific rating', async ({ page }) => {
    const usProfile: MockVersion['profile'] = {
      ...PROFILE,
      roles: PROFILE.roles.map((item) => ({
        ...item,
        socCode: '15-1252',
        matchedRole: 'Software Developers'
      }))
    };
    const mocks = await mockAll(page, {
      profile: {
        country: 'usa',
        payCurrency: 'USD',
        jobTitle: 'Software developer',
        socCode: '15-1252',
        matchedRole: 'Software Developers',
        location: 'California',
        locationGss: 'US-CA'
      },
      versions: [savedVersion(1, usProfile, scoredFields({ checklistCompleted: false }))]
    });
    await signInTo(page, '/account/score', 'http://ami-us.localhost:3000');
    const checklist = page.getByTestId('cv-score-checklist');
    await expect(checklist).toBeVisible();
    await expect(checklist.getByRole('link', { name: 'About this data' })).toHaveAttribute(
      'href',
      '/data-sources#esco'
    );
    await checklist.getByText('IFRS reporting').click();
    await page.getByTestId('cv-score-checklist-add').click();
    await expect(page.getByTestId('cv-score-results')).toBeVisible();
    expect(scoreCalls(mocks)).toEqual(['PATCH /api/account/cv/versions/1/score']);
    await expect(page.getByTestId('cv-score-general-rating')).toHaveCount(0);
  });

  test('"None of these" goes straight to the score, losing nothing', async ({ page }) => {
    const mocks = await mockAll(page, {
      versions: [scored(1, scoredFields({ checklistCompleted: false }))]
    });
    await signInTo(page, '/account/score');
    await page.getByTestId('cv-score-checklist-none').click();
    await expect(page.getByTestId('cv-score-results')).toBeVisible();
    expect(mocks.at(-1)?.body).toEqual({ action: 'complete_checklist', addedSkills: [] });
  });
});

test.describe('answers in place', () => {
  test('"This is correct" gives the point back, using no scored save', async ({ page }) => {
    const mocks = await mockAll(page, { versions: [scored(1)], score: { flags: [FLAG] } });
    await signInTo(page, '/account/score');
    const before = await total(page);
    const readability = await openArea(page, 'readability');
    await expect(readability).toContainText('"finanse"');
    await readability.getByTestId('cv-score-accept-word').click();
    await expect.poll(() => total(page)).toBe(before + 1);
    await expect(page.getByTestId('cv-score-usage')).toContainText('0 of 20');
    expect(scoreCalls(mocks)).toEqual(['PATCH /api/account/cv/versions/1/score']);
  });

  test('"No, not relevant" clears a missing section', async ({ page }) => {
    await mockAll(page, { versions: [scored(1)] });
    await signInTo(page, '/account/score');
    const before = await total(page);
    // closed, its answers are out of the tab order
    await expect(area(page, 'completeness').locator('[inert]')).toHaveCount(1);
    const completeness = await openArea(page, 'completeness');
    await expect(completeness.locator('[inert]')).toHaveCount(0);
    await expect(completeness).toContainText('Does this apply to you?');
    await completeness.getByTestId('cv-score-not-relevant').click();
    await expect.poll(() => total(page)).toBeGreaterThan(before);
  });

  for (const [label, testid] of [
    ['"Sort newest first"', 'cv-score-sort'],
    ['"Keep my order"', 'cv-score-keep-order']
  ] as const) {
    test(`${label} clears the order reason`, async ({ page }) => {
      const mocks = await mockAll(page, { versions: [scored(1)] });
      await signInTo(page, '/account/score');
      const before = await total(page);
      const timeline = await openArea(page, 'timeline');
      await timeline.getByTestId(testid).click();
      await expect.poll(() => total(page)).toBe(before + 3);
      await expect(timeline.getByTestId('cv-score-sort')).toHaveCount(0);
      if (testid === 'cv-score-sort') {
        expect(mocks.versions[0]?.profile.roles.map((item) => item.title)).toEqual([
          'Finance Director',
          'Financial Controller'
        ]);
      }
    });
  }
});

test.describe('states', () => {
  test('no skills list: a general rating and a tip to pick the job group, no checklist', async ({
    page
  }) => {
    await mockAll(page, {
      versions: [scored(1, scoredFields({ checklistCompleted: false }))],
      score: { noList: true, noJobGroup: true }
    });
    await signInTo(page, '/account/score');
    await expect(page.getByTestId('cv-score-checklist')).toHaveCount(0);
    await expect(page.getByTestId('cv-score-general-rating')).toHaveText('General rating');
    const skills = await openArea(page, 'skills');
    await expect(skills.getByTestId('cv-score-pick-group')).toHaveAttribute(
      'href',
      '/account/settings'
    );
  });

  test('monthly cap: the last score stays, view-only, with the date scoring comes back', async ({
    page
  }) => {
    const mocks = await mockAll(page, {
      versions: [savedVersion(2, PROFILE, unscored('cap_reached')), scored(1)],
      score: { used: 20 }
    });
    await signInTo(page, '/account/score');
    const banner = page.getByTestId('cv-score-banner-cap');
    await expect(banner).toContainText(
      "Saved as Version 2. You've used this month's 20 scored saves."
    );
    await expect(banner).toContainText('This is your last score, from Version 1.');
    await expect(page.getByTestId('cv-score-meta')).toContainText('Last scored: Version 1');
    await expect(page.getByTestId('cv-score-usage')).toContainText('20 of 20');
    await expect(page.getByTestId('cv-score-history-row').first()).toContainText('Scored');
    const completeness = await openArea(page, 'completeness');
    await expect(completeness.getByTestId('cv-score-not-relevant')).toHaveCount(0);
    expect(scoreCalls(mocks)).toEqual([]);
  });

  test('AI down: the last score stays, and "Try scoring again" scores the new one', async ({
    page
  }) => {
    const mocks = await mockAll(page, {
      versions: [savedVersion(2, PROFILE, unscored('ai_unavailable')), scored(1)],
      score: { mode: 'down', recover: true, scoreDelayMs: 1500 }
    });
    await signInTo(page, '/account/score');
    await expect(page.getByTestId('cv-score-banner-down')).toContainText(
      "Saved as Version 2, but we couldn't score it just now."
    );
    const timeline = await openArea(page, 'timeline');
    await expect(timeline.getByTestId('cv-score-sort')).toHaveCount(0);
    await page.getByTestId('cv-score-retry').click();
    // the banner stays while it scores, the button saying so
    await expect(page.getByTestId('cv-score-retry')).toHaveText('Scoring…');
    await expect(page.getByTestId('cv-score-retry')).toBeDisabled();
    await expect(page.getByTestId('cv-score-banner-down')).toHaveCount(0);
    await expect(page.getByTestId('cv-score-meta')).toContainText('Version 2 · scored');
    expect(scoreCalls(mocks)).toEqual(['POST /api/account/cv/versions/2/score']);
  });

  for (const [label, latest] of [
    ['an AI outage', unscored('ai_unavailable')],
    ['a cap last month', { ...unscored('cap_reached'), scoreCapMonth: '2026-11' }]
  ] as const) {
    test(`after ${label}, the latest version is scored in the background`, async ({ page }) => {
      const mocks = await mockAll(page, {
        versions: [savedVersion(2, PROFILE, latest), scored(1)],
        score: { autoScoreDue: true, scoreDelayMs: 1500 }
      });
      await signInTo(page, '/account/score');
      // the page shows before the score comes back, with no "used this month's" banner
      await expect(page.getByTestId('cv-score-hero')).toBeVisible();
      await expect(page.getByTestId('cv-score-banner-cap')).toHaveCount(0);
      await expect(page.getByTestId('cv-score-meta')).toContainText('Last scored: Version 1');
      await expect(page.getByTestId('cv-score-meta')).toContainText('Version 2 · scored', {
        timeout: 10_000
      });
      expect(scoreCalls(mocks)).toEqual(['POST /api/account/cv/versions/2/score']);
    });
  }

  test('the dashboard scores a due version in the background too', async ({ page }) => {
    const mocks = await mockAll(page, {
      versions: [savedVersion(2, PROFILE, unscored('ai_unavailable')), scored(1)],
      score: { autoScoreDue: true, scoreDelayMs: 1500 }
    });
    await signInTo(page, '/account');
    await expect(page.getByTestId('career-profile-version')).toContainText('Version 2');
    await expect.poll(() => scoreCalls(mocks)).toEqual(['POST /api/account/cv/versions/2/score']);
  });

  test('rules updated: the latest is scored again free, older versions keep theirs', async ({
    page
  }) => {
    await mockAll(page, {
      versions: [scored(2), savedVersion(1, PROFILE, summaryFields(60, 0))],
      score: { rulesUpdated: true, used: 1 }
    });
    await signInTo(page, '/account/score');
    await expect(page.getByTestId('cv-score-banner-rules')).toContainText(
      "We've updated how we score."
    );
    const history = page.getByTestId('cv-score-history-row');
    await expect(history.first()).toContainText('rules v1');
    await expect(history.nth(1)).toContainText('rules v0');
    await expect(history.nth(1)).toContainText('60');
    await expect(page.getByTestId('cv-score-usage')).toContainText('1 of 20');
  });

  test('a version saved before scoring asks for consent, on the latest only', async ({ page }) => {
    const mocks = await mockAll(page, {
      versions: [savedVersion(2, PROFILE), savedVersion(1, PROFILE)],
      score: { consent: false }
    });
    await signInTo(page, '/account/score');
    const card = page.getByTestId('cv-score-consent');
    await expect(card).toBeVisible();
    await expect(page.getByTestId('cv-score-consent-submit')).toBeDisabled();
    await page.getByTestId('cv-score-consent-box').check();
    await page.getByTestId('cv-score-consent-submit').click();
    // a first score with skills to tick starts at the checklist
    await expect(page.getByTestId('cv-score-checklist')).toBeVisible();
    await expect(card).toHaveCount(0);
    expect(mocks.find(({ call }) => call.endsWith('/2/score'))?.body).toEqual({ aiConsent: true });
    await page.getByTestId('cv-score-checklist-none').click();
    // the older version saved before scoring is never scored on its own
    await expect(page.getByTestId('cv-score-history-row').nth(1)).toContainText('Not scored');
    expect(scoreCalls(mocks).filter((call) => call.startsWith('POST'))).toEqual([
      'POST /api/account/cv/versions/2/score'
    ]);
  });
});

// the 2 Jan 2027 walkthrough (openspec cv-score-confirm): a read CV in use, but no career
// profile yet, left people without a way to their score
test.describe('no career profile yet, a CV in use', () => {
  const READ = { data: CV_READ_DATA, depth: 'base', readAt: '2026-12-18T10:00:00.000Z' };
  const FINANCE = { 'finance director': [{ id_code: '1131', group_name: 'Financial managers' }] };
  const scoredOrChecklist = (page: Page): Locator =>
    page.getByTestId('cv-score-checklist').or(page.getByTestId('cv-score-results'));
  const saves = (mocks: { call: string; body?: unknown }[]): unknown[] =>
    mocks.filter(({ call }) => call === 'POST /api/account/cv/versions').map(({ body }) => body);

  for (const viewport of [
    { width: 1280, height: 900 },
    { width: 390, height: 844 }
  ]) {
    test.describe(`${viewport.width}px`, () => {
      test.use({ viewport });

      test('a read CV is confirmed and scored in one click, without a consent box', async ({
        page
      }) => {
        const mocks = await mockAll(page, {
          cvs: [savedCv('cv-1', 'Finance CV', 18, { inUse: true, read: READ })],
          titleMatches: FINANCE,
          score: { consent: false }
        });
        await signInTo(page, '/account/score');
        const card = page.getByTestId('cv-score-ready');
        await expect(card).toContainText('Finance CV');
        await expect(card.getByRole('checkbox')).toHaveCount(0);
        await expect(page.getByTestId('cv-score-empty')).toHaveCount(0);
        await expect(page.getByTestId('cv-score-check-first')).toHaveAttribute(
          'href',
          '/account/profile?cv=cv-1'
        );
        await page.getByTestId('cv-score-confirm-and-score').click();
        await expect(scoredOrChecklist(page)).toBeVisible();
        await expect(page).toHaveURL(/\/account\/score$/);
        const [request] = saves(mocks) as {
          source: string;
          sourceCvId: string;
          aiConsent?: boolean;
          profile: MockVersion['profile'];
        }[];
        expect(request).toMatchObject({ source: 'cv_read', sourceCvId: 'cv-1' });
        expect(request!.aiConsent).toBeUndefined();
        expect(request!.profile.roles[0]).toMatchObject({
          socCode: '1131',
          matchedRole: 'Financial managers'
        });
      });

      test('"Check it first" opens the profile, whose top save scores it', async ({ page }) => {
        const mocks = await mockAll(page, {
          cvs: [savedCv('cv-1', 'Finance CV', 18, { inUse: true, read: READ })],
          titleMatches: FINANCE
        });
        await signInTo(page, '/account/score');
        await page.getByTestId('cv-score-check-first').click();
        await expect(page).toHaveURL(/\/account\/profile\?cv=cv-1$/);
        const top = page.getByTestId('cv-profile-top-save');
        await expect(top).toContainText('scores your CV');
        await expect(page.getByTestId('cv-profile-save-top')).toBeInViewport();
        await page.getByTestId('cv-profile-save-top').click();
        await expect(page).toHaveURL(/\/account\/score$/);
        await expect(scoredOrChecklist(page)).toBeVisible();
        expect(saves(mocks)).toHaveLength(1);
      });

      test('an unread CV in use is read here, then ready to score', async ({ page }) => {
        const mocks = await mockAll(page, {
          cvs: [savedCv('cv-1', 'Finance CV', 18, { inUse: true }), savedCv('cv-2', 'Old CV', 17)]
        });
        await signInTo(page, '/account/score');
        const card = page.getByTestId('cv-score-read-first');
        await expect(card).toContainText('Finance CV');
        await expect(page.getByTestId('cv-score-read-first-switch')).toHaveAttribute(
          'href',
          '/account/cvs'
        );
        await card.getByTestId('cv-depth-base').check();
        await card.getByTestId('cv-read-submit').click();
        await expect(page.getByTestId('cv-score-ready')).toBeVisible();
        expect(mocks.map(({ call }) => call)).toContain('POST /api/account/cv/read');
        expect(saves(mocks)).toHaveLength(0);
      });
    });
  }

  test('a read the server refuses as a profile sends the user to check it', async ({ page }) => {
    await mockAll(page, {
      cvs: [savedCv('cv-1', 'Finance CV', 18, { inUse: true, read: READ })]
    });
    await page.route('**/api/account/cv/versions', (route) =>
      route.request().method() === 'POST'
        ? route.fulfill({
            status: 400,
            json: { statusCode: 400, data: { reason: 'invalid-cv-profile' } }
          })
        : route.fallback()
    );
    await signInTo(page, '/account/score');
    await page.getByTestId('cv-score-confirm-and-score').click();
    await expect(page.getByTestId('cv-score-ready-error')).toContainText('need checking');
    await expect(page.getByTestId('cv-score-check-first')).toBeVisible();
    await expect(scoredOrChecklist(page)).toHaveCount(0);
  });

  test('several CVs with none in use keep the usual start choice', async ({ page }) => {
    await mockAll(page, {
      cvs: [
        savedCv('cv-1', 'Finance CV', 18, { read: READ }),
        savedCv('cv-2', 'Old CV', 17, { read: READ })
      ]
    });
    await signInTo(page, '/account/score');
    await expect(page.getByTestId('cv-score-empty-saved')).toHaveAttribute('href', '/account/cvs');
    await expect(page.getByTestId('cv-score-ready')).toHaveCount(0);
  });

  test('a US account matches its roles in US job groups and scores in en-US', async ({ page }) => {
    const mocks = await mockAll(page, {
      profile: {
        country: 'usa',
        payCurrency: 'USD',
        jobTitle: 'Software developer',
        socCode: '15-1252',
        matchedRole: 'Software Developers',
        location: 'California',
        locationGss: 'US-CA'
      },
      cvs: [savedCv('cv-1', 'Finance CV', 18, { inUse: true, read: READ })],
      titleMatches: {
        'finance director': [{ id_code: '11-3031', group_name: 'Financial Managers' }]
      }
    });
    const lookups: string[] = [];
    page.on('request', (request) => {
      if (request.url().includes('/api/engine/match-title')) {
        lookups.push(new URL(request.url()).searchParams.get('country') ?? '');
      }
    });
    await signInTo(page, '/account/score', 'http://ami-us.localhost:3000');
    await expect(page.locator('html')).toHaveAttribute('lang', 'en-US');
    await page.getByTestId('cv-score-confirm-and-score').click();
    await expect(scoredOrChecklist(page)).toBeVisible();
    expect(lookups).toEqual(['USA']);
    const [request] = saves(mocks) as { profile: MockVersion['profile'] }[];
    expect(request!.profile.roles[0]!.socCode).toBe('11-3031');
  });
});
