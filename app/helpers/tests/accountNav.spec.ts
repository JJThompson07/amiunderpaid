import { describe, expect, it } from 'vitest';
import {
  ACCOUNT_NAV_GROUPS,
  ACCOUNT_NAV_SETTINGS,
  buildAccountBreadcrumbs,
  resolveActiveAccountNavId,
  visibleAccountNavGroups
} from '../accountNav';

// the key itself, so each crumb says which string it would show
const t = (key: string): string => key;

const labels = (path: string, tail?: string | null): string[] =>
  buildAccountBreadcrumbs({ path, tail, t }).map((crumb) => crumb.label);

const uk = {
  country: 'uk' as const,
  locationGss: 'E12000007',
  homeLocationGss: null,
  liveWhereYouWork: true
};
const usWorker = { ...uk, country: 'usa' as const, locationGss: 'US-CA' };
// works in London, lives in New York
const usLiver = { ...uk, homeLocationGss: 'US-NY', liveWhereYouWork: false };

const ids = (groups: ReturnType<typeof visibleAccountNavGroups>): string[] =>
  groups.flatMap((group) => group.items.map((entry) => entry.id));

describe('ACCOUNT_NAV_GROUPS', () => {
  it('holds the five groups in menu order, with Settings apart', () => {
    expect(ACCOUNT_NAV_GROUPS.map((group) => group.id)).toEqual([
      'home',
      'you',
      'money',
      'future',
      'reports-credits'
    ]);
    expect(
      Object.fromEntries(
        ACCOUNT_NAV_GROUPS.map((group) => [group.id, group.items.map((entry) => entry.to)])
      )
    ).toEqual({
      home: ['/account'],
      you: ['/account/profile', '/account/cvs', '/account/score'],
      money: ['/account/living', '/account/regions'],
      future: ['/account/paths', '/account/progress'],
      'reports-credits': ['/account/reports', '/account/credits']
    });
    expect(ACCOUNT_NAV_SETTINGS).toEqual({
      id: 'settings',
      to: '/account/settings',
      labelKey: 'account.nav.pages.settings'
    });
  });
});

describe('resolveActiveAccountNavId', () => {
  it.each([
    ['/account', 'dashboard'],
    ['/account/profile', 'profile'],
    ['/account/cvs', 'cvs'],
    ['/account/cvs?cv=cv-1', 'cvs'],
    ['/account/score', 'score'],
    ['/account/living', 'living'],
    ['/account/regions/', 'regions'],
    ['/account/paths', 'paths'],
    ['/account/progress', 'progress'],
    ['/account/reports', 'reports'],
    ['/account/credits#history', 'credits'],
    ['/account/settings', 'settings'],
    ['/account/cv', 'cvs'],
    ['/account/paths/plan/abc', 'paths'],
    ['/account/reports/cv_score', 'reports'],
    ['/account/reports/path_2134', 'reports']
  ])('%s marks %s', (path, id) => {
    expect(resolveActiveAccountNavId(path)).toBe(id);
  });

  it('marks nothing off the account pages', () => {
    expect(resolveActiveAccountNavId('/account/login')).toBeNull();
    expect(resolveActiveAccountNavId('/salary')).toBeNull();
    expect(resolveActiveAccountNavId('')).toBeNull();
  });
});

describe('buildAccountBreadcrumbs', () => {
  it('has no trail on the dashboard or off the account pages', () => {
    expect(buildAccountBreadcrumbs({ path: '/account', t })).toEqual([]);
    expect(buildAccountBreadcrumbs({ path: '/account/login', t })).toEqual([]);
  });

  it('goes Account › group › page, with only Account a link', () => {
    expect(buildAccountBreadcrumbs({ path: '/account/living', t })).toEqual([
      { label: 'account.nav.root', to: '/account' },
      { label: 'account.nav.groups.money' },
      { label: 'account.nav.pages.living', current: true }
    ]);
    expect(labels('/account/progress')).toEqual([
      'account.nav.root',
      'account.nav.groups.future',
      'account.nav.pages.progress'
    ]);
    expect(labels('/account/credits')).toEqual([
      'account.nav.root',
      'account.nav.groups.reports-credits',
      'account.nav.pages.credits'
    ]);
  });

  it('leaves the group out for Settings', () => {
    expect(labels('/account/settings')).toEqual(['account.nav.root', 'account.nav.pages.settings']);
  });

  it('puts a page below a menu item under it, the item then a link', () => {
    expect(buildAccountBreadcrumbs({ path: '/account/cv', t })).toEqual([
      { label: 'account.nav.root', to: '/account' },
      { label: 'account.nav.groups.you' },
      { label: 'account.nav.pages.cvs', to: '/account/cvs' },
      { label: 'account.nav.pages.cv', current: true }
    ]);
  });

  it('ends in the name the page loaded, or the generic one until then', () => {
    expect(labels('/account/cvs?cv=cv-1', 'Finance CV')).toEqual([
      'account.nav.root',
      'account.nav.groups.you',
      'account.nav.pages.cvs',
      'Finance CV'
    ]);
    // a saved CV not found (or none asked for): the trail ends at My CVs
    expect(labels('/account/cvs', null).at(-1)).toBe('account.nav.pages.cvs');
    expect(labels('/account/reports/cv_score', 'CV score: 72 / 100').slice(-2)).toEqual([
      'account.nav.pages.reports',
      'CV score: 72 / 100'
    ]);
    expect(labels('/account/reports/cv_score').at(-1)).toBe('account.nav.pages.report');
    expect(labels('/account/paths/plan/abc', 'Data scientist').slice(-3)).toEqual([
      'account.nav.groups.future',
      'account.nav.pages.paths',
      'Data scientist'
    ]);
    // blank is no name
    expect(labels('/account/paths/plan/abc', '  ').at(-1)).toBe('account.nav.pages.path-plan');
  });
});

describe('visibleAccountNavGroups', () => {
  const everything = ids(visibleAccountNavGroups(null, false));

  it('shows every page before the profile loads, and to UK accounts', () => {
    expect(everything).toHaveLength(10);
    expect(ids(visibleAccountNavGroups(uk, false))).toEqual(everything);
  });

  it('hides Define Your Path from someone working in the US while US accounts are off', () => {
    const shown = ids(visibleAccountNavGroups(usWorker, false));
    expect(shown).not.toContain('paths');
    // they live where they work, so Living costs and Regions go too, and with them the group
    expect(shown).not.toContain('living');
    expect(visibleAccountNavGroups(usWorker, false).map((group) => group.id)).not.toContain(
      'money'
    );
    expect(ids(visibleAccountNavGroups(usWorker, true))).toEqual(everything);
  });

  it('hides Living costs and Regions from someone living in the US while US accounts are off', () => {
    const shown = ids(visibleAccountNavGroups(usLiver, false));
    expect(shown).toContain('paths');
    expect(shown).not.toContain('living');
    expect(shown).not.toContain('regions');
    expect(ids(visibleAccountNavGroups(usLiver, true))).toEqual(everything);
  });
});
