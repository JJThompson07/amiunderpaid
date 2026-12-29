export const getPercentage = (count: number, total: number, whole: boolean = false): number => {
  if (total === 0) {
    return 0;
  }
  const percent = (count / total) * 100;
  return Math.min(whole ? Math.round(percent) : percent, 100);
};

export const getUncappedPercentage = (
  count: number,
  total: number,
  whole: boolean = false
): number => {
  if (total === 0) {
    return 0;
  }
  const percent = (count / total) * 100;
  return whole ? Math.round(percent) : percent;
};

export const getDiff = (value: number, target: number, raw: boolean = false): number => {
  if (!target) {
    return 0;
  }
  return raw ? value - target : Math.abs(value - target);
};

export const getDiffPercentage = (value: number, target: number): number => {
  if (!target) {
    return 0;
  }
  return getPercentage(getDiff(value, target), target, true);
};

export const getRawDiffPercentage = (value: number, target: number): number => {
  if (!target) {
    return 0;
  }
  return getPercentage(getDiff(value, target, true), target, true);
};

export const getRawUncappedDiffPercentage = (value: number, target: number): number => {
  if (!target) {
    return 0;
  }
  return getUncappedPercentage(getDiff(value, target, true), target, true);
};

export const slugify = (text: string): string =>
  text
    .toString()
    .toLowerCase()
    .trim()
    .replace(/[/\\]/g, '-') // Replace slashes with hyphens (e.g., ui/ux -> ui-ux)
    .replace(/\s+/g, '-') // Replace spaces with -
    .replace(/[^\w-]+/g, '') // Remove all non-word chars
    .replace(/--+/g, '-'); // Replace multiple - with single -

export const levenshteinDistance = (a: string, b: string): number => {
  // 1. Guard against oversized inputs
  const strA = a.slice(0, 100);
  const strB = b.slice(0, 100);

  if (strA.length === 0) {
    return strB.length;
  }
  if (strB.length === 0) {
    return strA.length;
  }

  // 2. Memory-optimized O(N) allocation
  let prevRow: number[] = Array.from({ length: strA.length + 1 }, (_, i) => i);
  let currRow: number[] = new Array(strA.length + 1).fill(0);

  for (let i = 1; i <= strB.length; i++) {
    currRow[0] = i;
    for (let j = 1; j <= strA.length; j++) {
      const cost = strB.charAt(i - 1) === strA.charAt(j - 1) ? 0 : 1;
      currRow[j] = Math.min(
        currRow[j - 1]! + 1, // insertion
        prevRow[j]! + 1, // deletion
        prevRow[j - 1]! + cost // substitution
      );
    }
    [prevRow, currRow] = [currRow, prevRow];
  }

  return prevRow[strA.length]!;
};

export type ConsumerSalaryRouteInput = {
  jobTitle: string | null;
  socCode: string | null;
  /** The matched group's name: used only when the typed title has nothing a URL can carry. */
  matchedRole?: string | null;
  location: string | null;
  country: string;
};

export type ConsumerSalaryRoute = { path: string; query: Record<string, string> };

// a title of only punctuation or a non-Latin script slugs to '', which would give /salary//uk,
// so the matched group's name stands in for it, in the path and the search alike
const consumerRouteTitle = (
  jobTitle: string | null | undefined,
  matchedRole: string | null | undefined
): string | null =>
  [jobTitle, matchedRole]
    .map((candidate) => candidate?.trim() ?? '')
    .find((candidate) => candidate && slugify(candidate)) || null;

// The salary result for a saved consumer profile, built the way BaseSearchForm builds a search:
// gov_id skips the ambiguity check. The typed title names the page and searches the job listings;
// gov_id alone decides the pay comparison (profile-matched-role design 5). No ?compare: the
// salary page reads the saved salary itself after hydration, so a link never carries it
// (openspec jobs-and-salary-pages, design 6).
export const buildConsumerSalaryRoute = ({
  jobTitle,
  socCode,
  matchedRole,
  location,
  country
}: ConsumerSalaryRouteInput): ConsumerSalaryRoute | null => {
  const title = consumerRouteTitle(jobTitle, matchedRole);
  if (!title) {
    return null;
  }
  // a location of only punctuation slugs to '', which would leave a trailing slash
  const areaSlug = location ? slugify(location) : '';
  const base = `/salary/${slugify(title)}/${country.toLowerCase()}`;
  const query: Record<string, string> = { q: title };
  if (socCode) {
    query.gov_id = socCode;
  }
  return { path: areaSlug ? `${base}/${areaSlug}` : base, query };
};

export type ConsumerJobsRouteInput = {
  jobTitle: string | null;
  matchedRole?: string | null;
  /** "Where you work": a region's display name. */
  location: string | null;
  country: string;
};

/**
 * "Jobs for you" (openspec jobs-and-salary-pages, design 7): a /jobs search for the typed title
 * (the matched role when it can't be slugged) in the region where they work. Null with no title.
 */
export const buildConsumerJobsRoute = ({
  jobTitle,
  matchedRole,
  location,
  country
}: ConsumerJobsRouteInput): string | null => {
  const title = consumerRouteTitle(jobTitle, matchedRole);
  if (!title) {
    return null;
  }
  const areaSlug = location ? slugify(location) : '';
  const base = `/jobs/${slugify(title)}/${country.toLowerCase()}`;
  return areaSlug ? `${base}/${areaSlug}` : base;
};

// The one money formatter, kept in shared/ so the server's receipt email uses it too (openspec
// us-credits); re-exported here for the pages that already import it from this file.
export { formatCurrency } from '~~/shared/utils/exchangeRate';

/**
 * A stored ISO time as a short date in the page's locale (`18 Dec 2026`, `Dec 18, 2026`), for the
 * saved CV lists (openspec saved-cvs). Empty for a missing or unreadable time. Pass `timeZone: 'UTC'`
 * for a date that is a UTC boundary, like the CV score's monthly reset, so it never shows the day
 * before west of UTC.
 */
export const formatShortDate = (
  iso: string,
  locale: string,
  { timeZone }: { timeZone?: string } = {}
): string => {
  const date = new Date(iso);
  return iso && !Number.isNaN(date.getTime())
    ? date.toLocaleDateString(locale, {
        day: 'numeric',
        month: 'short',
        year: 'numeric',
        ...(timeZone ? { timeZone } : {})
      })
    : '';
};

// Browser storage for choices a visitor asks the site to remember (CODE_STANDARDS §9.8: no consent
// needed, listed in the privacy policy). Storage can be missing (SSR), blocked or throw (private
// mode): a choice then starts at its default and just isn't remembered.

/** A stored value, or null when there is none or storage can't be read. */
export const readBrowserStorage = (key: string): string | null => {
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
};

/** Stores a value; does nothing when storage can't be written. */
export const writeBrowserStorage = (key: string, value: string): void => {
  try {
    window.localStorage.setItem(key, value);
  } catch {
    // not remembered; the choice still holds for this visit
  }
};

/** A stored choice when it is one of `allowed`, else `fallback`. */
export const readStoredOption = <T extends string>(
  key: string,
  allowed: readonly T[],
  fallback: T
): T => {
  const stored = readBrowserStorage(key);
  return allowed.includes(stored as T) ? (stored as T) : fallback;
};
