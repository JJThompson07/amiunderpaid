// Job adverts compared with a signed-in user (openspec jobs-and-salary-pages, design 1 and 2; US
// and other-country adverts in us-job-comparisons, 10d). The browser sends each advert's id, place
// name and salary; this places each advert in a UK region or US state, gathers the rents and
// typical pay for the searched job, and works the comparisons out with
// `shared/utils/jobComparison.ts`.
//
// Reed and Jooble data stay on the website (CODE_STANDARDS §9.9): nothing here calls Reed or
// Jooble, and nothing about an advert is stored or logged. Typical pay is official data only (ASHE
// through 9a's `typicalPayFor`, BLS through `typicalPayForUs`). The US switch is checked here and
// nowhere else on the server.
import {
  type ConsumerAccountProfile,
  type ConsumerCountry,
  defaultCurrencyForCountry,
  homeCountryOf,
  homeCurrencyOf,
  isValidSocCode
} from '../../../shared/utils/consumerAccount';
import { convertCurrency, type Currency, type RateUsed } from '../../../shared/utils/exchangeRate';
import {
  type AdvertComparison,
  type AdvertPlace,
  computeAdvertComparison,
  type TypicalPayFigure
} from '../../../shared/utils/jobComparison';
import type { SalaryPeriod } from '../../../shared/utils/market-data';
import { placeContextOf, takeHomeSettingsFor } from '../../../shared/utils/moneyAndPlace';
import { usAccountsActive } from '../../../shared/utils/usAccounts';
import { isUsStateCode } from '../../../shared/utils/usStates';
import { getGeoEconomics } from '../economics';
import { resolveRole } from '../engine/resolveRole';
import { getLatestExchangeRate } from '../exchangeRates';
import { getUsStateRent } from '../usEconomics';
import { typicalPayFor, typicalPayForUs } from './moneyAndPlace';
import { resolveAdvertPlace } from './resolveAdvertPlace';

/** The most adverts one request may carry: /jobs shows up to 100 exact and 100 similar. */
export const MAX_COMPARISON_ITEMS = 200;
const MAX_TITLE_LENGTH = 200;
const MAX_LOCATION_LENGTH = 200;
const MAX_ID_LENGTH = 100;
const MAX_SALARY = 10_000_000;
const MAX_CONTRACT_TIME_LENGTH = 50;
const SALARY_PERIODS: readonly SalaryPeriod[] = ['year', 'month', 'week', 'hour'];
/** The typical-pay key for the whole country, when a remote advert has no place there. */
const NATIONAL = '__national__';

export type JobComparisonItem = {
  id: string;
  locationName: string;
  salaryMin: number | null;
  salaryMax: number | null;
  /** How the advert quoted its pay (Jooble); null when unknown. */
  salaryPeriod: SalaryPeriod | null;
  /** The search's contract time, e.g. `part-time`; null when unknown. */
  contractTime: string | null;
};

export type JobComparisonRequest = {
  country: 'UK' | 'USA';
  /** The searched title, for the typical-pay match when no code is given. */
  title: string;
  /** A SOC code (UK 4-digit, or US 2018 `NN-NNNN`) for the searched job, when the page has one. */
  soc: string | null;
  /** True when `soc` is this page's earlier answer (null for "no match"): don't match again. */
  socResolved: boolean;
  /** A salary typed for one visit on a salary page, in the page's currency; else the saved one. */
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
  /** Their salary in `currency`, where they live. */
  salary: number;
  currency: Currency;
  /** The currency the adverts pay in. */
  advertCurrency: Currency;
  /** The ECB rate the adverts were converted at, or null when nothing was converted. */
  rate: RateUsed | null;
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

const salaryPeriodOrNull = (value: unknown): SalaryPeriod | null => {
  if (value === null || value === undefined) {
    return null;
  }
  if (!(SALARY_PERIODS as readonly unknown[]).includes(value)) {
    throw badRequest();
  }
  return value as SalaryPeriod;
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
  if (soc !== null && !isValidSocCode(soc, input.country === 'USA' ? 'usa' : 'uk')) {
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
      salaryMax: salaryOrNull(item.salaryMax),
      salaryPeriod: salaryPeriodOrNull(item.salaryPeriod),
      contractTime:
        item.contractTime === null || item.contractTime === undefined
          ? null
          : boundedString(item.contractTime, MAX_CONTRACT_TIME_LENGTH)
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
    country: request.country,
    title: request.title,
    soc: request.soc ?? undefined
  });
  return match.soc;
};

/** A place's rent a month, in its own country's currency: a US state or a UK region. */
const rentOf = async (gss: string, name: string): Promise<number | null> =>
  isUsStateCode(gss)
    ? ((await getUsStateRent(gss))?.average ?? null)
    : ((await getGeoEconomics(name))?.rent?.average ?? null);

/**
 * Every advert in the request compared with the account, in the currency of where they live. An
 * advert in the other country counts as a move there (us-job-comparisons): its pay converts at
 * today's ECB rate, which is read only when the currencies differ, and an unavailable rate is the
 * reader's opaque 503. With the US switch off, US searches and anyone living in the US aren't
 * supported; an account with no salary (and no typed figure) or no work place gets a status.
 */
export const compareJobsForAccount = async (
  account: ConsumerAccountProfile,
  request: JobComparisonRequest
): Promise<JobComparisonResponse> => {
  const homeCountry = homeCountryOf(account);
  const advertCountry: ConsumerCountry = request.country === 'USA' ? 'usa' : 'uk';
  if (
    (advertCountry === 'usa' || homeCountry === 'usa') &&
    !usAccountsActive(useRuntimeConfig().public)
  ) {
    return { supported: false };
  }
  const homeCurrency = homeCurrencyOf(account);
  const advertCurrency = defaultCurrencyForCountry(advertCountry);
  const typed = request.overrideSalary;
  if (!(typed !== null || (account.salary !== null && account.salary > 0))) {
    return { supported: true, status: 'missing_salary' };
  }
  const place = placeContextOf(account);
  if (!place) {
    return { supported: true, status: 'missing_place' };
  }
  const rate = homeCurrency === advertCurrency ? null : await getLatestExchangeRate();
  // a typed figure is in the page's currency, the advert's
  const salary =
    typed === null
      ? account.salary!
      : rate
        ? convertCurrency(typed, advertCurrency, homeCurrency, rate.usdPerGbp)
        : typed;

  const placeByName = new Map<string, AdvertPlace>();
  for (const { locationName } of request.items) {
    if (!placeByName.has(locationName)) {
      placeByName.set(locationName, resolveAdvertPlace(locationName, request.country));
    }
  }
  const advertRegions = new Map<string, string>();
  for (const advertPlace of placeByName.values()) {
    if (advertPlace.kind === 'region') {
      advertRegions.set(advertPlace.region.gss, advertPlace.region.name);
    }
  }
  // a remote advert's typical pay: where they work, else where they live, in the advert's
  // country, else that country's own figure
  const inAdvertCountry = (gss: string): boolean =>
    isUsStateCode(gss) === (advertCountry === 'usa');
  const remoteRegion = inAdvertCountry(place.work.gss)
    ? place.work
    : inAdvertCountry(place.living.gss)
      ? place.living
      : { gss: NATIONAL, name: '' };
  const hasRemote = [...placeByName.values()].some((advertPlace) => advertPlace.kind === 'remote');

  // rent: where they live and every advert place; typical pay: every advert place, and the
  // remote place when an advert is remote. Each place is read once, however many adverts it has.
  const rentRegions = new Map([[place.living.gss, place.living.name], ...advertRegions]);
  const typicalRegions = new Map([
    ...(hasRemote ? [[remoteRegion.gss, remoteRegion.name] as const] : []),
    ...advertRegions
  ]);
  const typicalAt = (gss: string, name: string, soc: string): Promise<TypicalPayFigure | null> =>
    advertCountry === 'usa'
      ? typicalPayForUs(soc, name)
      : typicalPayFor(soc, gss === NATIONAL ? '' : gss);

  const soc = await searchedSoc(request);
  const [rents, typicalPays] = await Promise.all([
    Promise.all(
      [...rentRegions].map(async ([gss, name]) => [gss, await rentOf(gss, name)] as const)
    ),
    soc
      ? Promise.all(
          [...typicalRegions].map(
            async ([gss, name]) => [gss, await typicalAt(gss, name, soc)] as const
          )
        )
      : Promise.resolve([] as (readonly [string, TypicalPayFigure | null])[])
  ]);
  const rentByRegion = Object.fromEntries(rents);
  const typicalByRegion = Object.fromEntries(typicalPays);

  const baseline = {
    salary,
    place,
    homeCountry,
    homeCurrency,
    takeHome: {
      uk: takeHomeSettingsFor(account, 'uk'),
      usa: takeHomeSettingsFor(account, 'usa')
    }
  };
  // no prototype: an advert id of "__proto__" is just another key
  const comparisons: Record<string, AdvertComparison | null> = Object.create(null);
  for (const item of request.items) {
    const isHourly = item.salaryPeriod === 'hour';
    // compared as full-time pay (Josh): a part-time search's hourly pay was turned into 1,040 hours
    const fullTime = isHourly && item.contractTime === 'part-time' ? 2 : 1;
    comparisons[item.id] = computeAdvertComparison(baseline, {
      salaryMin: item.salaryMin === null ? null : item.salaryMin * fullTime,
      salaryMax: item.salaryMax === null ? null : item.salaryMax * fullTime,
      place: placeByName.get(item.locationName)!,
      advertCountry,
      advertCurrency,
      usdPerGbp: rate?.usdPerGbp ?? null,
      isHourly,
      rentByRegion,
      typicalByRegion,
      remoteTypicalKey: remoteRegion.gss,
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
      currency: homeCurrency,
      advertCurrency,
      rate,
      workRegion: place.work.name,
      livingRegion: place.placeMode === 'both' ? place.living.name : null
    }
  };
};
