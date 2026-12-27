// Job adverts compared with a signed-in user (openspec jobs-and-salary-pages, design 1 and 2). The
// browser sends each advert's id, place name and salary; this places each advert in a region,
// gathers the region rents and typical pay for the searched job, and works the comparisons out
// with `shared/utils/jobComparison.ts`.
//
// Reed data stays on the website (CODE_STANDARDS §9.9): nothing here calls Reed or Jooble, and
// nothing about an advert is stored or logged. Typical pay is official ASHE only, through 9a's
// `typicalPayFor` (UK-wide figure where ASHE has no regional one, Northern Ireland included).
import { type ConsumerAccountProfile, homeCountryOf } from '../../../shared/utils/consumerAccount';
import {
  type AdvertComparison,
  type AdvertPlace,
  computeAdvertComparison,
  type TypicalPayFigure
} from '../../../shared/utils/jobComparison';
import { type PlaceContext, placeContextOf } from '../../../shared/utils/moneyAndPlace';
import { getGeoEconomics } from '../economics';
import { resolveRole } from '../engine/resolveRole';
import { typicalPayFor } from './moneyAndPlace';
import { resolveAdvertPlace } from './resolveAdvertPlace';

/** The most adverts one request may carry: /jobs shows up to 100 exact and 100 similar. */
export const MAX_COMPARISON_ITEMS = 200;
const MAX_TITLE_LENGTH = 200;
const MAX_LOCATION_LENGTH = 200;
const MAX_ID_LENGTH = 100;
const MAX_SALARY = 10_000_000;
const SOC_CODE = /^\d{4}$/;

export type JobComparisonItem = {
  id: string;
  locationName: string;
  salaryMin: number | null;
  salaryMax: number | null;
};

export type JobComparisonRequest = {
  country: 'UK' | 'USA';
  /** The searched title, for the typical-pay match when no code is given. */
  title: string;
  /** A SOC code for the searched job, when the page already has one. */
  soc: string | null;
  /** True when `soc` is this page's earlier answer (null for "no match"): don't match again. */
  socResolved: boolean;
  /** A salary typed for one visit on a salary page; the saved salary otherwise. */
  overrideSalary: number | null;
  items: JobComparisonItem[];
};

export type JobComparisonResponse =
  | { supported: false }
  | { supported: true; status: 'missing_salary' | 'missing_place' }
  | {
      supported: true;
      status: 'ready';
      /** The searched job's SOC code, or null: sent back on the page's later calls. */
      resolvedSoc: string | null;
      /** Keyed by advert id; null for an advert with no salary. */
      comparisons: Record<string, AdvertComparison | null>;
      /** What the adverts were compared with, for the summary's subtitle. */
      you: JobComparisonBaselineView;
    };

export type JobComparisonBaselineView = {
  salary: number;
  workRegion: string;
  /** Where they live, when that's not where they work; null otherwise. */
  livingRegion: string | null;
};

const badRequest = (): Error =>
  createError({ statusCode: 400, statusMessage: 'Those adverts could not be compared.' });

const salaryOrNull = (value: unknown): number | null => {
  if (value === null || value === undefined) {
    return null;
  }
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0 || value > MAX_SALARY) {
    throw badRequest();
  }
  return value;
};

const boundedString = (value: unknown, max: number): string => {
  if (typeof value !== 'string' || value.length > max) {
    throw badRequest();
  }
  return value;
};

/** The request body, checked field by field; anything malformed or oversized is a 400. */
export const parseJobComparisonRequest = (body: unknown): JobComparisonRequest => {
  if (typeof body !== 'object' || body === null) {
    throw badRequest();
  }
  const input = body as Record<string, unknown>;
  if (input.country !== 'UK' && input.country !== 'USA') {
    throw badRequest();
  }
  const title = boundedString(input.title, MAX_TITLE_LENGTH).trim();
  const soc = input.soc === null || input.soc === undefined ? null : input.soc;
  if (soc !== null && (typeof soc !== 'string' || !SOC_CODE.test(soc))) {
    throw badRequest();
  }
  const overrideSalary = salaryOrNull(input.overrideSalary);
  if (overrideSalary === 0) {
    throw badRequest();
  }
  if (!Array.isArray(input.items) || input.items.length > MAX_COMPARISON_ITEMS) {
    throw badRequest();
  }
  const items = input.items.map((raw): JobComparisonItem => {
    if (typeof raw !== 'object' || raw === null) {
      throw badRequest();
    }
    const item = raw as Record<string, unknown>;
    const id =
      typeof item.id === 'number' && Number.isFinite(item.id)
        ? String(item.id)
        : boundedString(item.id, MAX_ID_LENGTH).trim();
    if (!id) {
      throw badRequest();
    }
    return {
      id,
      locationName: boundedString(item.locationName ?? '', MAX_LOCATION_LENGTH),
      salaryMin: salaryOrNull(item.salaryMin),
      salaryMax: salaryOrNull(item.salaryMax)
    };
  });
  if (!title && soc === null && input.socResolved !== true) {
    throw badRequest();
  }
  return {
    country: input.country,
    title,
    soc,
    socResolved: input.socResolved === true,
    overrideSalary,
    items
  };
};

/** The searched job's code: the page's earlier answer, a supplied code checked, or a title match. */
const searchedSoc = async (request: JobComparisonRequest): Promise<string | null> => {
  if (request.socResolved) {
    return request.soc;
  }
  const match = await resolveRole({
    country: 'UK',
    title: request.title,
    soc: request.soc ?? undefined
  });
  return match.soc;
};

/**
 * Every advert in the request compared with the account. US searches, and anyone living in the
 * US, aren't supported yet (10d); an account with no salary (and no typed figure) or no work
 * region gets a status instead of figures. Living in the UK but working in the US (openspec
 * us-accounts-profile), the adverts are compared from where they live: a US state never goes into
 * the UK figures, so remote adverts use the home region's typical pay.
 */
export const compareJobsForAccount = async (
  account: ConsumerAccountProfile,
  request: JobComparisonRequest
): Promise<JobComparisonResponse> => {
  if (request.country !== 'UK' || homeCountryOf(account) !== 'uk') {
    return { supported: false };
  }
  const salary = request.overrideSalary ?? account.salary;
  if (!(salary !== null && salary > 0)) {
    return { supported: true, status: 'missing_salary' };
  }
  const saved = placeContextOf(account);
  if (!saved) {
    return { supported: true, status: 'missing_place' };
  }
  const place: PlaceContext =
    account.country === 'uk'
      ? saved
      : { work: saved.living, living: saved.living, placeMode: 'same' };

  const placeByName = new Map<string, AdvertPlace>();
  for (const { locationName } of request.items) {
    if (!placeByName.has(locationName)) {
      placeByName.set(locationName, resolveAdvertPlace(locationName));
    }
  }
  const advertRegions = new Map<string, string>();
  for (const advertPlace of placeByName.values()) {
    if (advertPlace.kind === 'region') {
      advertRegions.set(advertPlace.region.gss, advertPlace.region.name);
    }
  }
  // rent: where they live and every advert region; typical pay: every advert region and where
  // they work (for remote adverts). Each region is read once, however many adverts it has.
  const rentRegions = new Map([[place.living.gss, place.living.name], ...advertRegions]);
  const typicalRegions = new Map([[place.work.gss, place.work.name], ...advertRegions]);

  const soc = await searchedSoc(request);
  const [rents, typicalPays] = await Promise.all([
    Promise.all(
      [...rentRegions].map(async ([gss, name]) => {
        const geo = await getGeoEconomics(name);
        return [gss, geo?.rent?.average ?? null] as const;
      })
    ),
    soc
      ? Promise.all(
          [...typicalRegions.keys()].map(
            async (gss) => [gss, await typicalPayFor(soc, gss)] as const
          )
        )
      : Promise.resolve([] as (readonly [string, TypicalPayFigure | null])[])
  ]);
  const rentByRegion = Object.fromEntries(rents);
  const typicalByRegion = Object.fromEntries(typicalPays);

  const baseline = {
    salary,
    place,
    studentLoan: account.studentLoan,
    pensionPct: account.pensionPct,
    pensionMethod: account.pensionMethod
  };
  // no prototype: an advert id of "__proto__" is just another key
  const comparisons: Record<string, AdvertComparison | null> = Object.create(null);
  for (const item of request.items) {
    comparisons[item.id] = computeAdvertComparison(baseline, {
      salaryMin: item.salaryMin,
      salaryMax: item.salaryMax,
      place: placeByName.get(item.locationName)!,
      rentByRegion,
      typicalByRegion,
      socMatched: soc !== null
    });
  }
  return {
    supported: true,
    status: 'ready',
    resolvedSoc: soc,
    comparisons,
    you: {
      salary,
      workRegion: saved.work.name,
      livingRegion: saved.placeMode === 'both' ? saved.living.name : null
    }
  };
};
