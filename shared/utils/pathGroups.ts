/**
 * The grouped paths web (openspec paths-grouped-web): which group and job family each unlocked route
 * belongs in, each family's fixed colour, and the official family names shown in sentence case.
 * Pure and imported with relative paths, so the skills import (plain `tsx`), the server and the
 * page all share it (CODE_STANDARDS §8).
 */
import type { ConsumerCountry } from './consumerAccount';
import { pathLabelOf, type PathRatingLabel, routeKey, type StoredTreeRoute } from './skills';

/** The ten family colours' seeds: Tailwind 700 stops, none teal, slate or amber (the groups' own). */
export const PALETTE_HEX = {
  blue: '#1d4ed8',
  purple: '#7e22ce',
  rose: '#be123c',
  green: '#15803d',
  fuchsia: '#a21caf',
  sky: '#0369a1',
  lime: '#4d7c0f',
  indigo: '#4338ca',
  red: '#b91c1c',
  stone: '#57534e'
} as const;

export type FamilyColour = keyof typeof PALETTE_HEX;

/**
 * Each job family's fixed colour (Josh, 1 Jan 2027): copied from
 * `docs/user-login-feature/paths-family-colours.json`, where the decisions doc says how they were
 * picked. Never re-pick or reorder them: a family keeps its colour for good.
 */
export const PATH_FAMILY_COLOURS: Readonly<
  Record<ConsumerCountry, Readonly<Record<string, FamilyColour>>>
> = {
  uk: {
    '111': 'blue',
    '112': 'purple',
    '113': 'rose',
    '114': 'green',
    '115': 'fuchsia',
    '116': 'sky',
    '117': 'lime',
    '121': 'indigo',
    '122': 'red',
    '123': 'stone',
    '124': 'blue',
    '125': 'purple',
    '211': 'rose',
    '212': 'green',
    '213': 'fuchsia',
    '214': 'sky',
    '215': 'lime',
    '216': 'indigo',
    '221': 'red',
    '222': 'stone',
    '223': 'blue',
    '224': 'purple',
    '225': 'rose',
    '231': 'green',
    '232': 'fuchsia',
    '241': 'sky',
    '242': 'lime',
    '243': 'red',
    '244': 'stone',
    '245': 'indigo',
    '246': 'blue',
    '247': 'purple',
    '248': 'rose',
    '249': 'green',
    '311': 'fuchsia',
    '312': 'sky',
    '313': 'lime',
    '321': 'indigo',
    '322': 'red',
    '323': 'stone',
    '324': 'blue',
    '331': 'purple',
    '341': 'rose',
    '342': 'green',
    '343': 'fuchsia',
    '351': 'sky',
    '352': 'lime',
    '353': 'indigo',
    '354': 'blue',
    '355': 'stone',
    '356': 'purple',
    '357': 'red',
    '358': 'rose',
    '411': 'green',
    '412': 'sky',
    '413': 'lime',
    '414': 'indigo',
    '415': 'red',
    '421': 'stone',
    '511': 'stone',
    '521': 'blue',
    '522': 'purple',
    '523': 'rose',
    '524': 'green',
    '525': 'fuchsia',
    '531': 'sky',
    '532': 'lime',
    '533': 'indigo',
    '541': 'red',
    '542': 'stone',
    '543': 'blue',
    '544': 'purple',
    '611': 'rose',
    '612': 'green',
    '613': 'fuchsia',
    '621': 'sky',
    '622': 'lime',
    '623': 'indigo',
    '624': 'red',
    '625': 'stone',
    '631': 'blue',
    '711': 'purple',
    '712': 'rose',
    '713': 'green',
    '721': 'fuchsia',
    '722': 'sky',
    '811': 'lime',
    '812': 'indigo',
    '813': 'red',
    '814': 'stone',
    '815': 'blue',
    '816': 'purple',
    '821': 'rose',
    '822': 'green',
    '823': 'fuchsia',
    '911': 'sky',
    '912': 'lime',
    '913': 'indigo',
    '921': 'red',
    '922': 'stone',
    '923': 'blue',
    '924': 'purple',
    '925': 'rose',
    '926': 'green'
  },
  usa: {
    '11-1000': 'blue',
    '11-2000': 'purple',
    '11-3000': 'rose',
    '11-9000': 'green',
    '13-1000': 'fuchsia',
    '13-2000': 'sky',
    '15-1200': 'lime',
    '15-2000': 'indigo',
    '17-1000': 'red',
    '17-2000': 'stone',
    '17-3000': 'blue',
    '19-1000': 'purple',
    '19-2000': 'rose',
    '19-3000': 'green',
    '19-4000': 'fuchsia',
    '19-5000': 'sky',
    '21-1000': 'lime',
    '21-2000': 'indigo',
    '23-1000': 'red',
    '23-2000': 'stone',
    '25-1000': 'blue',
    '25-2000': 'purple',
    '25-3000': 'rose',
    '25-4000': 'green',
    '25-9000': 'fuchsia',
    '27-1000': 'sky',
    '27-2000': 'lime',
    '27-3000': 'indigo',
    '27-4000': 'red',
    '29-1000': 'stone',
    '29-2000': 'blue',
    '29-9000': 'purple',
    '31-1100': 'rose',
    '31-2000': 'green',
    '31-9000': 'fuchsia',
    '33-1000': 'sky',
    '33-2000': 'lime',
    '33-3000': 'indigo',
    '33-9000': 'red',
    '35-1000': 'stone',
    '35-2000': 'blue',
    '35-3000': 'purple',
    '35-9000': 'rose',
    '37-1000': 'green',
    '37-2000': 'fuchsia',
    '37-3000': 'sky',
    '39-1000': 'lime',
    '39-2000': 'indigo',
    '39-3000': 'red',
    '39-4000': 'stone',
    '39-5000': 'blue',
    '39-6000': 'purple',
    '39-7000': 'rose',
    '39-9000': 'green',
    '41-1000': 'fuchsia',
    '41-2000': 'sky',
    '41-3000': 'lime',
    '41-4000': 'indigo',
    '41-9000': 'red',
    '43-1000': 'stone',
    '43-2000': 'rose',
    '43-3000': 'green',
    '43-4000': 'fuchsia',
    '43-5000': 'sky',
    '43-6000': 'lime',
    '43-9000': 'indigo',
    '45-1000': 'lime',
    '45-2000': 'indigo',
    '45-4000': 'red',
    '47-1000': 'stone',
    '47-2000': 'blue',
    '47-3000': 'purple',
    '47-4000': 'rose',
    '47-5000': 'green',
    '49-1000': 'fuchsia',
    '49-2000': 'sky',
    '49-3000': 'lime',
    '49-9000': 'indigo',
    '51-1000': 'red',
    '51-2000': 'stone',
    '51-3000': 'blue',
    '51-4000': 'purple',
    '51-5100': 'rose',
    '51-6000': 'green',
    '51-7000': 'fuchsia',
    '51-8000': 'sky',
    '51-9000': 'lime',
    '53-1000': 'indigo',
    '53-2000': 'red',
    '53-3000': 'stone',
    '53-4000': 'blue',
    '53-5000': 'purple',
    '53-6000': 'rose',
    '53-7000': 'green'
  }
};

/** Each area opens with this many of its strongest routes, and "Show all N" adds the rest. */
export const PATH_AREA_FIRST_ROUTES = 5;

/** The groups in the order the web and the list show them: a route's rating picks its group. */
export const PATH_GROUP_ORDER: readonly PathRatingLabel[] = ['strong', 'good', 'possible'];

/**
 * A job code's official minor group, the family it belongs to: a UK unit group's first 3 digits
 * (SOC 2020), and for the US the `XX-XX00` code when it's a minor group (`15-1252` is in `15-1200`)
 * and otherwise `XX-X000` (`11-3111` is in `11-3000`). Null for a major group or root code
 * (`11-0000`, `00-0000`), which is never a step on a route, and for anything else.
 */
export const minorGroupCodeOf = (
  soc: string,
  country: ConsumerCountry,
  knownCodes: Readonly<Record<string, unknown>> = PATH_FAMILY_COLOURS[country]
): string | null => {
  if (country === 'uk') {
    return /^\d{4}$/.test(soc) ? soc.slice(0, 3) : null;
  }
  if (!/^\d{2}-\d{4}$/.test(soc) || soc.endsWith('-0000')) {
    return null;
  }
  const narrow = `${soc.slice(0, 5)}00`;
  if (Object.hasOwn(knownCodes, narrow)) {
    return narrow;
  }
  const broad = `${soc.slice(0, 4)}000`;
  return Object.hasOwn(knownCodes, broad) ? broad : null;
};

/** A family's colour; stone for a family the map doesn't have (a future SOC change). */
export const familyColourNameOf = (familyCode: string, country: ConsumerCountry): FamilyColour =>
  PATH_FAMILY_COLOURS[country][familyCode] ?? 'stone';

/** A family colour's seed hex, for `generateColorScale` and the area's title. */
export const familyColourSeedOf = (familyCode: string, country: ConsumerCountry): string =>
  PALETTE_HEX[familyColourNameOf(familyCode, country)];

// a word kept as it is: an acronym ("HR", "CAD", "(R&D)") has two capitals or more
const isAcronym = (word: string): boolean => (word.match(/[A-Z]/g)?.length ?? 0) >= 2;

/**
 * An official family name in sentence case, for both countries: the sources write them in title
 * case ("Functional Managers and Directors" becomes "Functional managers and directors"), and
 * acronyms stay as they are ("Research and Development (R&D) and Other Research Professionals").
 */
export const formatFamilyName = (raw: string): string => {
  const words = raw.trim().split(/\s+/).filter(Boolean);
  return words
    .map((word, index) => {
      if (isAcronym(word)) {
        return word;
      }
      const lower = word.toLowerCase();
      return index === 0 ? lower.charAt(0).toUpperCase() + lower.slice(1) : lower;
    })
    .join(' ');
};

/** One family's routes in one group, strongest first. */
export type PathArea<T> = {
  /** `strong:242`: unique on the page. */
  key: string;
  group: PathRatingLabel;
  /** The end job's minor group; `''` when it has none (never for real data). */
  familyCode: string;
  /** The official name as the source writes it; `''` when the import has no name for it. */
  familyName: string;
  routes: T[];
};

export type PathGroup<T> = {
  group: PathRatingLabel;
  areas: PathArea<T>[];
  /** How many routes the group holds, over all its areas. */
  routeCount: number;
};

export type GroupRoutesOptions<T> = {
  country: ConsumerCountry;
  /** Family names by minor group code, as `GET /api/account/paths` sends them. */
  families: Readonly<Record<string, string>>;
  labelOf: (route: T) => PathRatingLabel;
  endSocOf: (route: T) => string;
};

/** The area key of a route: its rating and its end job's family. */
export const areaKeyOf = (group: PathRatingLabel, familyCode: string): string =>
  `${group}:${familyCode}`;

/**
 * Routes, strongest first, put in exactly one area each: the group their rating picks (Most
 * suited, Alternative paths, Less likely but possible) and the family of the job they end at.
 * Areas keep the routes' order and sit in the order of their best route; an empty area or group
 * isn't there at all.
 */
export const groupPathRoutes = <T>(
  routes: readonly T[],
  { country, families, labelOf, endSocOf }: GroupRoutesOptions<T>
): PathGroup<T>[] => {
  const areas = new Map<string, PathArea<T>>();
  for (const route of routes) {
    const group = labelOf(route);
    const familyCode = minorGroupCodeOf(endSocOf(route), country, families) ?? '';
    const key = areaKeyOf(group, familyCode);
    let area = areas.get(key);
    if (!area) {
      area = { key, group, familyCode, familyName: families[familyCode] ?? '', routes: [] };
      areas.set(key, area);
    }
    area.routes.push(route);
  }
  return PATH_GROUP_ORDER.flatMap((group) => {
    const inGroup = [...areas.values()].filter((area) => area.group === group);
    return inGroup.length
      ? [
          {
            group,
            areas: inGroup,
            routeCount: inGroup.reduce((sum, area) => sum + area.routes.length, 0)
          }
        ]
      : [];
  });
};

/** An area's routes as the web and the list draw them: its top 5 and any pinned one (the chosen path), or all once expanded. */
export const shownAreaRoutes = <T>(
  area: PathArea<T>,
  expanded: boolean,
  pinned: (route: T) => boolean = () => false
): T[] =>
  expanded
    ? [...area.routes]
    : area.routes.filter((route, index) => index < PATH_AREA_FIRST_ROUTES || pinned(route));

/** How many areas the unfiltered routes fill that the filtered ones leave empty. */
export const hiddenAreaCount = (
  all: readonly PathGroup<unknown>[],
  shown: readonly PathGroup<unknown>[]
): number => {
  const shownKeys = new Set(shown.flatMap((group) => group.areas.map((area) => area.key)));
  return all.flatMap((group) => group.areas).filter((area) => !shownKeys.has(area.key)).length;
};

/** The family names for the minor groups a tree's jobs are in, and no others. */
export const sliceJobFamilies = (
  families: Readonly<Record<string, string>>,
  socs: Iterable<string>,
  country: ConsumerCountry
): Record<string, string> => {
  const sliced: Record<string, string> = {};
  for (const soc of socs) {
    const code = minorGroupCodeOf(soc, country, families);
    if (code && families[code] !== undefined) {
      sliced[code] = families[code];
    }
  }
  return sliced;
};

/** Before the family names are imported, the page keeps today's single web of this many routes. */
export const PATH_WEB_FALLBACK_ROUTES = 25;

/**
 * The jobs the unlocked web draws first, for their typical pay: every step of each area's top 5
 * routes with no filters, or of the strongest `PATH_WEB_FALLBACK_ROUTES` while there are no family
 * names yet (the single web). Each job once, in the order first met.
 */
export const initialGroupedRouteSocs = (
  routes: readonly StoredTreeRoute[],
  families: Readonly<Record<string, string>>,
  country: ConsumerCountry
): string[] => {
  const drawn = Object.keys(families).length
    ? groupPathRoutes(routes, {
        country,
        families,
        labelOf: (route) => pathLabelOf(route.sc),
        endSocOf: (route) => route.s.at(-1) ?? ''
      }).flatMap((group) => group.areas.flatMap((area) => shownAreaRoutes(area, false)))
    : routes.slice(0, PATH_WEB_FALLBACK_ROUTES);
  return [...new Set(drawn.flatMap((route) => route.s))];
};
