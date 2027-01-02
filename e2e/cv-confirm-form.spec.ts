import { expect, test } from '@playwright/test';
import type { Locator, Page } from '@playwright/test';
import {
  CV_READ_DATA,
  mockAll,
  savedCv,
  savedVersion,
  saveProfile,
  signInTo
} from './support/consumerCv';
import type { MockSavedCv, MockVersion } from './support/consumerCv';

// The career profile (openspec cv-confirm-form, task 8.2): /account/profile pre-filled from a
// CV's AI read in Read mode, editing, per-role role groups and the live experience band, ESCO
// skill suggestions, saving numbered versions (the last 10 kept, each save going on to the CV
// score), manual entry with no AI read of a CV,
// the non-destructive CV switch banner, and the skills-unavailable fallback. Every Firebase,
// analytics, Algolia and /api/account/** call is mocked (e2e/support/consumerCv.ts); the mocked
// versions endpoint works the band out with the same calculation the server runs.

const FINANCE_DIRECTORS = { id_code: '1131', group_name: 'Financial managers and directors' };
const ACCOUNTANTS = { id_code: '2421', group_name: 'Chartered and certified accountants' };
const TITLE_MATCHES = {
  'finance director': [FINANCE_DIRECTORS],
  'financial controller': [ACCOUNTANTS]
};

const readCv = (
  id: string,
  name: string,
  day: number,
  extra: Partial<MockSavedCv> = {}
): MockSavedCv =>
  savedCv(id, name, day, {
    read: {
      data: CV_READ_DATA,
      depth: 'base',
      readAt: new Date(Date.UTC(2026, 11, day, 11)).toISOString()
    },
    ...extra
  });

const form = (page: Page): Locator => page.getByTestId('cv-profile-form');
const bandName = (page: Page): Locator => page.getByTestId('cv-profile-band-name');
const roles = (page: Page): Locator => page.getByTestId('career-role');

const fillRole = async (
  role: Locator,
  title: string,
  start: string,
  end: string
): Promise<void> => {
  await role.getByTestId('career-role-title-input').fill(title);
  await role.getByTestId('career-role-start-input').fill(start);
  await role.getByTestId('career-role-end-input').fill(end);
  await role.getByTestId('career-role-title-input').blur();
};

const profileWith = (
  roles: MockVersion['profile']['roles'],
  extra = {}
): MockVersion['profile'] => ({
  summary: 'Saved summary.',
  roles,
  careerBreaks: [],
  skills: ['Budgeting'],
  education: [],
  certifications: [],
  projects: [],
  languages: [],
  ...extra
});

const savedRole = (
  title: string,
  start: string,
  end: string,
  soc: string | null = null
): MockVersion['profile']['roles'][number] => ({
  title,
  employer: null,
  start,
  end,
  partTime: false,
  responsibilities: ['Ran the month end'],
  achievements: [],
  socCode: soc,
  matchedRole: soc ? 'Financial managers and directors' : null
});

test.describe('desktop', () => {
  test.use({ viewport: { width: 1280, height: 900 } });

  // a US account (openspec us-cv-skills): ESCO skills reach US job groups through the ESCO–O*NET
  // crosswalk, so suggestions and real transfer factors work as they do for a UK one
  test('a US account gets ESCO skill suggestions and real transfer factors', async ({ page }) => {
    const usRole = (
      title: string,
      start: string,
      end: string,
      soc: string,
      group: string
    ): MockVersion['profile']['roles'][number] => ({
      ...savedRole(title, start, end, soc),
      matchedRole: group
    });
    const profile = profileWith([
      usRole('Software Developer', '2021-01', 'present', '15-1252', 'Software Developers'),
      usRole(
        'QA Analyst',
        '2015-01',
        '2020-12',
        '15-1253',
        'Software Quality Assurance Analysts and Testers'
      )
    ]);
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
      versions: [savedVersion(1, profile)],
      factors: { '15-1253': 0.5 }
    });
    await signInTo(page, '/account/profile', 'http://ami-us.localhost:3000');
    await expect(roles(page).first().getByTestId('career-role-match')).toContainText(
      'US SOC 15-1252'
    );
    const skills = page.getByTestId('cv-profile-skills');
    await skills.getByTestId('cv-profile-skills-add').click();
    await expect(
      skills.getByTestId('cv-profile-skills-suggestion').filter({ hasText: 'IFRS reporting' })
    ).toBeVisible();
    expect(mocks.map(({ call }) => call)).toContain('GET /api/account/skills/suggest');
    await expect(skills.getByTestId('cv-profile-skills-esco-credit')).toHaveAttribute(
      'href',
      '/data-sources#esco'
    );
    // the earlier US role counts at its ESCO transfer factor, not the 0.1 floor
    await expect(page.getByTestId('cv-profile-band-breakdown')).toContainText('Transfer × 0.50');
    expect(
      mocks.find(({ call }) => call === 'POST /api/account/cv/transfer-factors')?.body
    ).toMatchObject({ currentSoc: '15-1252', otherSocs: ['15-1253'] });
  });

  test('a CV read opens pre-filled in Read mode, matched, with Add working before Edit', async ({
    page
  }) => {
    const mocks = await mockAll(page, {
      cvs: [readCv('cv-1', 'Finance CV', 18, { inUse: true })],
      titleMatches: TITLE_MATCHES
    });
    await signInTo(page, '/account/profile?cv=cv-1');

    await expect(page.getByTestId('cv-profile-eyebrow')).toContainText('Finance CV');
    // the display name stands in for [Candidate]
    await expect(page.getByTestId('cv-profile-summary')).toContainText(
      'Liz is a chartered accountant.'
    );
    await expect(page.getByTestId('cv-profile-edit-toggle')).toHaveText(/Edit details/);
    await expect(page.getByTestId('career-role-title-input')).toHaveCount(0);
    // the role's title matched its group on opening: it's the current line of work
    await expect(roles(page).first().getByTestId('career-role-match')).toContainText('SOC 1131');
    await expect(page.getByTestId('cv-profile-band-current')).toContainText(
      FINANCE_DIRECTORS.group_name
    );
    await expect(bandName(page)).toHaveText('Senior');

    // + Add works in Read mode: a free-text skill, then an ESCO suggestion
    const skills = page.getByTestId('cv-profile-skills');
    await skills.getByTestId('cv-profile-skills-add').click();
    await skills.getByTestId('cv-profile-skills-input').fill('Treasury');
    await skills.getByTestId('cv-profile-skills-submit').click();
    await skills
      .getByTestId('cv-profile-skills-suggestion')
      .filter({ hasText: 'IFRS reporting' })
      .click();
    // ESCO-derived suggestions and transfer factors credit ESCO (openspec skills-data-import)
    await expect(skills.getByTestId('cv-profile-skills-esco-credit')).toHaveAttribute(
      'href',
      '/data-sources#esco'
    );
    await expect(page.getByTestId('cv-profile-band-esco-credit')).toHaveAttribute(
      'href',
      '/data-sources#esco'
    );
    await expect(skills.getByTestId('cv-profile-skills-pill')).toHaveText([
      'Refinancing',
      'Treasury',
      'IFRS reporting'
    ]);

    // Edit details turns the existing role into inputs
    await page.getByTestId('cv-profile-edit-toggle').click();
    await expect(page.getByTestId('cv-profile-editing-banner')).toBeVisible();
    await expect(roles(page).first().getByTestId('career-role-title-input')).toHaveValue(
      'Finance Director'
    );

    // back to Read mode, then a role added there and saved without pressing its Done
    await page.getByTestId('cv-profile-edit-toggle').click();
    await page.getByTestId('cv-profile-add-role').click();
    await fillRole(roles(page).nth(1), 'Financial Controller', '2012', '2017');
    await saveProfile(page);
    await expect(page.getByText('Saved as version 1.')).toBeVisible();
    // back on the profile, the saved version reads, with no entry left open for editing
    await page.goto('/account/profile');
    await expect(page.getByTestId('cv-profile-version')).toContainText('Version 1 · last 10 kept');
    await expect(page.getByTestId('career-role-title-input')).toHaveCount(0);
    await expect(page.getByTestId('cv-profile-skills-input')).toHaveCount(0);
    await expect(page.getByTestId('cv-profile-edit-toggle')).toHaveText(/Edit details/);
    const save = mocks.find(({ call }) => call === 'POST /api/account/cv/versions');
    expect(save?.body).toMatchObject({
      source: 'cv_read',
      sourceCvId: 'cv-1',
      profile: {
        summary: 'Liz is a chartered accountant.',
        skills: ['Refinancing', 'Treasury', 'IFRS reporting'],
        roles: [
          { title: 'Finance Director', socCode: '1131', end: 'present' },
          { title: 'Financial Controller', socCode: '2421' }
        ]
      }
    });
    expect(mocks.some(({ call }) => call === 'POST /api/account/cv/read')).toBe(false);
  });

  test('editing roles updates the band live with real transfer factors', async ({ page }) => {
    const mocks = await mockAll(page, {
      cvs: [readCv('cv-1', 'Finance CV', 18, { inUse: true })],
      titleMatches: TITLE_MATCHES,
      factors: { '2421': 0.5 }
    });
    await signInTo(page, '/account/profile?cv=cv-1');
    await page.getByTestId('cv-profile-edit-toggle').click();

    // 2018 to now as the only role: Senior
    await expect(bandName(page)).toHaveText('Senior');
    // a shorter current role drops the band
    const first = roles(page).first();
    await first.getByTestId('career-role-start-input').fill('2025-01');
    await expect(bandName(page)).toHaveText('Junior');
    // part-time halves it
    await first.getByTestId('career-role-part-time').check();
    await expect(page.getByTestId('cv-profile-band-breakdown')).toContainText('Part-time × 0.5');

    // an earlier role in a related field counts at its transfer factor
    await page.getByTestId('cv-profile-add-role').click();
    await fillRole(roles(page).nth(1), 'Financial Controller', '2012-01', '2023-12');
    await expect(roles(page).nth(1).getByTestId('career-role-match')).toContainText('SOC 2421');
    await expect(page.getByTestId('cv-profile-band-breakdown')).toContainText('Transfer × 0.50');
    expect(
      mocks.find(({ call }) => call === 'POST /api/account/cv/transfer-factors')?.body
    ).toMatchObject({ currentSoc: '1131', otherSocs: expect.arrayContaining(['2421']) });
    // 12 years at half weight, plus the part-time current role
    await expect(bandName(page)).toHaveText('Senior');
  });

  test('retitling a matched role asks whether its group still fits', async ({ page }) => {
    await mockAll(page, {
      cvs: [readCv('cv-1', 'Finance CV', 18, { inUse: true })],
      titleMatches: TITLE_MATCHES
    });
    await signInTo(page, '/account/profile?cv=cv-1');
    await page.getByTestId('cv-profile-edit-toggle').click();
    const role = roles(page).first();
    await expect(role.getByTestId('career-role-match')).toContainText('SOC 1131');
    await expect(role.getByTestId('career-role-confirm-match')).toHaveCount(0);

    await role.getByTestId('career-role-title-input').fill('Chief Financial Officer');
    await expect(role.getByTestId('career-role-confirm-match')).toBeVisible();
    await role.getByTestId('career-role-keep-match').click();
    await expect(role.getByTestId('career-role-confirm-match')).toHaveCount(0);
    await expect(role.getByTestId('career-role-match')).toContainText('SOC 1131');

    await role.getByTestId('career-role-title-input').fill('Head Chef');
    await role.getByTestId('career-role-change-match').click();
    await expect(role.getByTestId('role-group-picker')).toBeVisible();
  });

  test('Save waits for a title lookup still running, and a closed card leaves the tab order', async ({
    page
  }) => {
    const mocks = await mockAll(page);
    // a slow lookup, registered after mockAll so it answers first
    await page.route(/\/api\/engine\/match-title/, async (route) => {
      await new Promise((resolve) => setTimeout(resolve, 800));
      await route.fulfill({ json: { matches: [FINANCE_DIRECTORS] } });
    });
    await signInTo(page, '/account/profile?mode=manual');
    await page.getByTestId('cv-profile-add-role').click();
    const role = roles(page).first();
    await role.getByTestId('career-role-start-input').fill('2022-03');
    await role.getByTestId('career-role-end-input').fill('present');
    await role.getByTestId('career-role-title-input').fill('Finance Director');
    // straight to Save: the click blurs the title, starting the lookup
    await saveProfile(page);
    const save = mocks.find(({ call }) => call === 'POST /api/account/cv/versions');
    expect(save?.body).toMatchObject({ profile: { roles: [{ socCode: '1131' }] } });

    await page.goto('/account/profile');
    const saved = roles(page).first();
    await saved.getByTestId('career-role-toggle').click();
    await expect(saved.locator('[id$="-body"]')).toHaveAttribute('inert', '');
  });

  test('a title lookup that failed is tried again on the next blur', async ({ page }) => {
    await mockAll(page);
    // failing until the test says otherwise ($fetch retries a 5xx once by itself)
    let failing = true;
    let lookups = 0;
    await page.route(/\/api\/engine\/match-title/, (route) => {
      lookups++;
      return failing
        ? route.fulfill({ status: 503, json: { statusMessage: 'Unavailable.' } })
        : route.fulfill({ json: { matches: [FINANCE_DIRECTORS] } });
    });
    await signInTo(page, '/account/profile?mode=manual');
    await page.getByTestId('cv-profile-add-role').click();
    const role = roles(page).first();
    await role.getByTestId('career-role-title-input').fill('Finance Director');
    await role.getByTestId('career-role-title-input').blur();
    // the lookup and $fetch's own retry have both failed before it's allowed to work
    await expect.poll(() => lookups).toBe(2);
    await expect(role.getByTestId('career-role-match')).not.toContainText('SOC');
    failing = false;
    await role.getByTestId('career-role-title-input').focus();
    await role.getByTestId('career-role-title-input').blur();
    await expect(role.getByTestId('career-role-match')).toContainText('SOC 1131');
  });

  test('an empty role is kept, flagged, and can be filled in', async ({ page }) => {
    const data = {
      ...CV_READ_DATA,
      roles: [
        ...CV_READ_DATA.roles,
        {
          title: 'Assistant Accountant',
          employer: null,
          start: '2010',
          end: '2012',
          partTime: false,
          responsibilities: [],
          achievements: []
        }
      ]
    };
    await mockAll(page, {
      cvs: [
        savedCv('cv-1', 'Finance CV', 18, {
          inUse: true,
          read: { data, depth: 'base', readAt: '2026-12-18T11:00:00.000Z' }
        })
      ]
    });
    await signInTo(page, '/account/profile?cv=cv-1');

    const empty = roles(page).nth(1);
    await expect(empty.getByTestId('career-role-needs-details')).toBeVisible();
    await expect(empty.getByTestId('career-role-empty')).toContainText('We keep empty roles');
    await empty.getByTestId('career-role-add-details').click();
    await expect(empty.getByTestId('career-role-title-input')).toHaveValue('Assistant Accountant');
    await empty.getByTestId('career-role-add-responsibilities').click();
    await empty.getByTestId('career-role-responsibilities-line').fill('Ran the purchase ledger');
    await expect(empty.getByTestId('career-role-needs-details')).toHaveCount(0);
  });

  test('the 11th save shows version 11, keeping the last 10', async ({ page }) => {
    const profile = profileWith([savedRole('Finance Director', '2018', 'present', '1131')]);
    const mocks = await mockAll(page, {
      versions: Array.from({ length: 10 }, (_, index) => savedVersion(10 - index, profile))
    });
    await signInTo(page, '/account/profile');

    await expect(page.getByTestId('cv-profile-version')).toContainText('Version 10 · last 10 kept');
    await page.getByTestId('cv-profile-edit-toggle').click();
    await page.getByTestId('cv-profile-summary-input').fill('A new summary.');
    await saveProfile(page);
    await page.goto('/account/profile');
    await expect(page.getByTestId('cv-profile-version')).toContainText('Version 11 · last 10 kept');
    expect(mocks.versions.map((version) => version.version)).toEqual([
      11, 10, 9, 8, 7, 6, 5, 4, 3, 2
    ]);
  });

  test('switching the CV in use offers its read without overwriting the saved profile', async ({
    page
  }) => {
    const profile = profileWith([savedRole('Finance Director', '2018', 'present', '1131')]);
    await mockAll(page, {
      cvs: [readCv('cv-b', 'New CV', 18, { inUse: true }), readCv('cv-a', 'Old CV', 10)],
      versions: [
        savedVersion(1, profile, { source: 'cv_read', sourceCvId: 'cv-a', sourceCvName: 'Old CV' })
      ]
    });
    await signInTo(page, '/account/profile');

    const banner = page.getByTestId('cv-profile-switch');
    await expect(banner).toContainText('New CV');
    await expect(page.getByTestId('cv-profile-summary')).toContainText('Saved summary.');
    await banner.getByTestId('cv-profile-switch-keep').click();
    await expect(banner).toHaveCount(0);
    await expect(page.getByTestId('cv-profile-summary')).toContainText('Saved summary.');

    await page.reload();
    await page.getByTestId('cv-profile-switch-load').click();
    await expect(page.getByTestId('cv-profile-summary')).toContainText(
      'Liz is a chartered accountant.'
    );
    await expect(page.getByText('Loaded from "New CV"')).toBeVisible();
  });

  test('a profile whose CV was deleted still saves, as a manual edit', async ({ page }) => {
    const profile = profileWith([savedRole('Finance Director', '2018', 'present', '1131')]);
    const from = { source: 'cv_read' as const, sourceCvId: 'cv-gone', sourceCvName: 'Gone CV' };
    const mocks = await mockAll(page, { versions: [savedVersion(1, profile, from)] });
    await signInTo(page, '/account/profile');
    await saveProfile(page);
    const saves = mocks.filter(({ call }) => call === 'POST /api/account/cv/versions');
    expect(saves.map(({ body }) => (body as { sourceCvId: string | null }).sourceCvId)).toEqual([
      null
    ]);
  });

  test('with the CV list unavailable, a save refused for a deleted CV retries as manual', async ({
    page
  }) => {
    const profile = profileWith([savedRole('Finance Director', '2018', 'present', '1131')]);
    const from = { source: 'cv_read' as const, sourceCvId: 'cv-gone', sourceCvName: 'Gone CV' };
    const mocks = await mockAll(page, {
      versions: [savedVersion(1, profile, from)],
      list: (route) => route.fulfill({ status: 503, json: { statusMessage: 'Unavailable.' } })
    });
    await signInTo(page, '/account/profile');
    await saveProfile(page);
    const saves = mocks.filter(({ call }) => call === 'POST /api/account/cv/versions');
    expect(saves.map(({ body }) => (body as { sourceCvId: string | null }).sourceCvId)).toEqual([
      'cv-gone',
      null
    ]);
    expect(mocks.versions[0]).toMatchObject({ version: 2, source: 'manual', sourceCvId: null });
  });

  test('after saving a profile by hand, the CV in use is not offered again', async ({ page }) => {
    await mockAll(page, {
      cvs: [readCv('cv-1', 'Finance CV', 18, { inUse: true })],
      titleMatches: TITLE_MATCHES
    });
    await signInTo(page, '/account/profile?mode=manual');
    await page.getByTestId('cv-profile-add-role').click();
    await fillRole(roles(page).first(), 'Finance Director', '2022-03', 'present');
    await saveProfile(page);
    await page.goto('/account/profile');
    await expect(page.getByTestId('cv-profile-version')).toContainText('Version 1');
    await expect(page.getByTestId('cv-profile-switch')).toHaveCount(0);
    // asking for that CV still offers it
    await page.goto('/account/profile?cv=cv-1');
    await expect(page.getByTestId('cv-profile-switch')).toContainText('Finance CV');
  });

  test('a failed career profile load on /account offers a retry', async ({ page }) => {
    const profile = profileWith([savedRole('Finance Director', '2018', 'present', '1131')]);
    const mocks = await mockAll(page, { versions: [savedVersion(1, profile)] });
    // every list fails until the retry is clicked; registered after mockAll so it answers first
    let failing = true;
    await page.route(/\/api\/account\/cv\/versions$/, (route) =>
      failing
        ? route.fulfill({ status: 503, json: { statusMessage: 'Unavailable.' } })
        : route.fulfill({ json: { versions: mocks.versions } })
    );
    await signInTo(page, '/account');
    const card = page.getByTestId('cv-score-card');
    await expect(card.getByTestId('cv-score-card-error')).toBeVisible();
    await expect(page.getByTestId('profile-summary')).toBeVisible();
    await expect(page.getByTestId('pay-card-salary')).toBeVisible();
    failing = false;
    await card.getByTestId('cv-score-card-retry').click();
    // the band is said once, in the banner (openspec account-navigation)
    await expect(page.getByTestId('account-home-summary')).toContainText('Senior');
    await expect(page.getByTestId('career-profile-band')).not.toContainText('Senior');
  });

  test('skills data unavailable: a notice, free-text skills and saving still work', async ({
    page
  }) => {
    const mocks = await mockAll(page, {
      cvs: [readCv('cv-1', 'Finance CV', 18, { inUse: true })],
      titleMatches: TITLE_MATCHES,
      skillsUnavailable: true
    });
    await signInTo(page, '/account/profile?cv=cv-1');

    const skills = page.getByTestId('cv-profile-skills');
    await skills.getByTestId('cv-profile-skills-add').click();
    await expect(page.getByTestId('cv-profile-skills-unavailable')).toBeVisible();
    await expect(skills.getByTestId('cv-profile-skills-suggestion')).toHaveCount(0);
    await skills.getByTestId('cv-profile-skills-input').fill('Treasury');
    await skills.getByTestId('cv-profile-skills-submit').click();
    await saveProfile(page);
    expect(mocks.versions[0]?.skillsFallback).toBe(true);
  });
});

test.describe('manual entry', () => {
  for (const viewport of [
    { width: 1280, height: 900 },
    { width: 390, height: 844 }
  ]) {
    test(`from /account/cv with no AI step, at ${viewport.width}px`, async ({ page }) => {
      await page.setViewportSize(viewport);
      const mocks = await mockAll(page, { titleMatches: TITLE_MATCHES, score: { consent: false } });
      await signInTo(page, '/account/cv');
      await page.getByTestId('cv-manual-entry').click();
      await expect(page).toHaveURL(/\/account\/profile\?mode=manual$/);

      // Edit mode from the start, with the upload alternative and no AI consent
      await expect(page.getByTestId('cv-profile-manual-bar')).toBeVisible();
      await expect(page.getByTestId('cv-profile-edit-toggle')).toHaveText(/Done editing/);
      await expect(page.getByTestId('cv-ai-consent-input')).toHaveCount(0);

      await page.getByTestId('cv-profile-add-role').click();
      await fillRole(roles(page).first(), 'Finance Director', '2022-03', 'present');
      await expect(roles(page).first().getByTestId('career-role-match')).toContainText('SOC 1131');
      // the score's AI read needs the user's agreement, asked once, before the first save
      await expect(page.getByTestId('cv-profile-ai-consent-label')).toContainText(
        'I agree to an AI reading my career profile, without my name or employers.'
      );
      // the top save says why too, and brings the consent box into view
      await page.getByTestId('cv-profile-save-top').click();
      await expect(page.getByTestId('cv-profile-save-top-error')).toContainText('Tick the box');
      await expect(page.getByTestId('cv-profile-ai-consent')).toBeInViewport();
      await page.getByTestId('cv-profile-save').click();
      await expect(page.getByTestId('cv-profile-save-error')).toContainText('Tick the box');
      expect(mocks.some(({ call }) => call === 'POST /api/account/cv/versions')).toBe(false);
      await page.getByTestId('cv-profile-ai-consent').check();
      await saveProfile(page);

      const save = mocks.find(({ call }) => call === 'POST /api/account/cv/versions');
      expect(save?.body).toMatchObject({ source: 'manual', sourceCvId: null, aiConsent: true });
      expect(mocks.some(({ call }) => call.includes('/cv/read'))).toBe(false);

      await page.goto('/account');
      await expect(page.getByTestId('account-home-summary')).toContainText('Intermediate');
      await expect(page.getByTestId('career-profile-version')).toContainText('Version 1');
      await expect(page.getByTestId('cv-score-card-total')).toHaveText(/^\s*\d+\s*$/);
      await expect(page.getByTestId('what-next')).toBeVisible();
    });
  }
});

test.describe('mobile', () => {
  test.use({ viewport: { width: 390, height: 844 } });

  test('the pre-filled profile reads, edits and saves on a phone', async ({ page }) => {
    await mockAll(page, {
      cvs: [readCv('cv-1', 'Finance CV', 18, { inUse: true })],
      titleMatches: TITLE_MATCHES
    });
    await signInTo(page, '/account/profile?cv=cv-1');
    await expect(form(page)).toBeVisible();
    await expect(bandName(page)).toHaveText('Senior');
    await page.getByTestId('cv-profile-edit-toggle').click();
    await roles(page).first().getByTestId('career-role-title-input').fill('Group Finance Director');
    await saveProfile(page);
    await page.goto('/account/profile');
    await expect(page.getByTestId('cv-profile-version')).toContainText('Version 1 · last 10 kept');
    await expect(roles(page).first().getByTestId('career-role-title')).toHaveText(
      'Group Finance Director'
    );
  });
});
