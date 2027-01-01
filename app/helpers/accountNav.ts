// The signed-in account section's pages and groups (openspec account-navigation): one list that the
// side menu and the breadcrumbs both read, so a page added here shows up in both. Pure data and
// lookups: the menu maps each id to its icon, and the pages pass any name they've already loaded
// (a saved CV's, a report's, a plan's) as the breadcrumb's last step.
import type { ConsumerAccountProfile } from '~~/shared/utils/consumerAccount';
import { homeCountryOf } from '~~/shared/utils/consumerAccount';

export type AccountNavId =
  | 'dashboard'
  | 'profile'
  | 'cvs'
  | 'score'
  | 'living'
  | 'regions'
  | 'paths'
  | 'progress'
  | 'reports'
  | 'credits'
  | 'settings';

export type AccountNavGroupId = 'home' | 'you' | 'money' | 'future' | 'reports-credits';

export type AccountNavItem = { id: AccountNavId; to: string; labelKey: string };

export type AccountNavGroup = {
  id: AccountNavGroupId;
  labelKey: string;
  items: AccountNavItem[];
};

/** A page below a menu item, which marks that item as the current one. */
type AccountNavChild = {
  parentId: AccountNavId;
  labelKey: string;
  matches: (path: string) => boolean;
};

export type AccountBreadcrumb = { label: string; to?: string; current?: boolean };

const item = (id: AccountNavId, to: string): AccountNavItem => ({
  id,
  to,
  labelKey: `account.nav.pages.${id}`
});

/** The five groups, in menu order (Josh, 1 Jan 2027). */
export const ACCOUNT_NAV_GROUPS: readonly AccountNavGroup[] = [
  { id: 'home', labelKey: 'account.nav.groups.home', items: [item('dashboard', '/account')] },
  {
    id: 'you',
    labelKey: 'account.nav.groups.you',
    items: [
      item('profile', '/account/profile'),
      item('cvs', '/account/cvs'),
      item('score', '/account/score')
    ]
  },
  {
    id: 'money',
    labelKey: 'account.nav.groups.money',
    items: [item('living', '/account/living'), item('regions', '/account/regions')]
  },
  {
    id: 'future',
    labelKey: 'account.nav.groups.future',
    items: [item('paths', '/account/paths'), item('progress', '/account/progress')]
  },
  {
    id: 'reports-credits',
    labelKey: 'account.nav.groups.reports-credits',
    items: [item('reports', '/account/reports'), item('credits', '/account/credits')]
  }
];

/** Settings sits at the bottom of the menu, outside the groups. */
export const ACCOUNT_NAV_SETTINGS: AccountNavItem = item('settings', '/account/settings');

const ACCOUNT_NAV_CHILDREN: readonly AccountNavChild[] = [
  {
    parentId: 'cvs',
    labelKey: 'account.nav.pages.cv',
    matches: (path) => path === '/account/cv'
  },
  {
    parentId: 'paths',
    labelKey: 'account.nav.pages.path-plan',
    matches: (path) => path.startsWith('/account/paths/plan/')
  },
  {
    parentId: 'reports',
    labelKey: 'account.nav.pages.report',
    matches: (path) => path.startsWith('/account/reports/')
  }
];

const ALL_ITEMS: readonly AccountNavItem[] = [
  ...ACCOUNT_NAV_GROUPS.flatMap((group) => group.items),
  ACCOUNT_NAV_SETTINGS
];

// "/account/cvs/" and "/account/cvs" are the same page
const normalise = (path: string): string => {
  const bare = path.split(/[?#]/)[0] ?? '';
  return bare.length > 1 ? bare.replace(/\/+$/, '') : bare;
};

type ResolvedNav = {
  item: AccountNavItem;
  group: AccountNavGroup | null;
  child: AccountNavChild | null;
};

const resolve = (path: string): ResolvedNav | null => {
  const bare = normalise(path);
  const child = ACCOUNT_NAV_CHILDREN.find((candidate) => candidate.matches(bare)) ?? null;
  const found = child
    ? ALL_ITEMS.find((candidate) => candidate.id === child.parentId)
    : ALL_ITEMS.find((candidate) => candidate.to === bare);
  if (!found) {
    return null;
  }
  const group = ACCOUNT_NAV_GROUPS.find((candidate) => candidate.items.includes(found)) ?? null;
  return { item: found, group, child };
};

/** The menu item to mark as current on `path`: its own, or its parent's on a page below it. */
export const resolveActiveAccountNavId = (path: string): AccountNavId | null =>
  resolve(path)?.item.id ?? null;

/**
 * The trail on a page below the dashboard: Account › group › page › the page below it, if any.
 * The group is plain text (it has no page of its own), and Settings has none. `tail` is a name the
 * page already loaded (a saved CV's on `/account/cvs?cv=`, a report's, a plan's); without one a
 * page below a menu item falls back to its generic name. The dashboard has no trail.
 */
export const buildAccountBreadcrumbs = ({
  path,
  tail = null,
  t
}: {
  path: string;
  tail?: string | null;
  t: (key: string) => string;
}): AccountBreadcrumb[] => {
  const found = resolve(path);
  if (!found || found.item.id === 'dashboard') {
    return [];
  }
  const crumbs: AccountBreadcrumb[] = [{ label: t('account.nav.root'), to: '/account' }];
  if (found.group) {
    crumbs.push({ label: t(found.group.labelKey) });
  }
  const last = tail?.trim() || (found.child ? t(found.child.labelKey) : null);
  if (last) {
    crumbs.push({ label: t(found.item.labelKey), to: found.item.to });
    crumbs.push({ label: last, current: true });
  } else {
    crumbs.push({ label: t(found.item.labelKey), current: true });
  }
  return crumbs;
};

type NavProfile = Pick<
  ConsumerAccountProfile,
  'country' | 'locationGss' | 'homeLocationGss' | 'liveWhereYouWork'
>;

/**
 * The groups to show, with the pages the US switch keeps from US users while it's off: Define
 * Your Path goes by where they work, Living costs and Regions by where they live (the same tests
 * the pages and their servers make). Before the profile loads, everything shows: each page still
 * gates itself, so a stray link only ever reaches that page's own notice.
 */
export const visibleAccountNavGroups = (
  profile: NavProfile | null,
  usAccountsOn: boolean
): AccountNavGroup[] => {
  const hidden = new Set<AccountNavId>();
  if (profile && !usAccountsOn) {
    if (profile.country === 'usa') {
      hidden.add('paths');
    }
    if (homeCountryOf(profile) === 'usa') {
      hidden.add('living');
      hidden.add('regions');
    }
  }
  return ACCOUNT_NAV_GROUPS.map((group) => ({
    ...group,
    items: group.items.filter((candidate) => !hidden.has(candidate.id))
  })).filter((group) => group.items.length > 0);
};
