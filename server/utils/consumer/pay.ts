// The dashboard's "Your pay" card (openspec dashboard, design §1; us-accounts-profile): the user's
// pay against official figures for their saved job group and place: ONS ASHE for a UK region, BLS
// OEWS for a US state (the US national figure when the state has none). When work and home are in
// different countries, the same job is compared where they live too. Official figures only: the
// engine runs with `includeLive: false`, so no live job-board (Reed) call is ever made from here.
import type { H3Event } from 'h3';
import type {
  ConsumerAccountProfile,
  ConsumerCountry,
  ConsumerCurrency
} from '../../../shared/utils/consumerAccount';
import { defaultCurrencyForCountry, homeCountryOf } from '../../../shared/utils/consumerAccount';
import type {
  ConsumerPayComparison,
  ConsumerPayResponse,
  PayFxUsed
} from '../../../shared/utils/consumerPay';
import { payTone, pickPayMarks } from '../../../shared/utils/consumerPay';
import { convertCurrency } from '../../../shared/utils/exchangeRate';
import { resolveUkLocation } from '../../../shared/utils/ukGeo';
import type { PercentileData } from '../../../shared/utils/types';
import { computeBenchmark } from '../engine/computeBenchmark';
import { getLatestExchangeRate } from '../exchangeRates';

type PayAccount = Pick<
  ConsumerAccountProfile,
  | 'country'
  | 'salary'
  | 'paidSalary'
  | 'payCurrency'
  | 'salaryConversion'
  | 'jobTitle'
  | 'socCode'
  | 'matchedRole'
  | 'homeSocCode'
  | 'homeMatchedRole'
  | 'location'
  | 'locationGss'
  | 'homeLocation'
  | 'homeLocationGss'
  | 'liveWhereYouWork'
>;

const unavailable = (): Error =>
  createError({ statusCode: 503, statusMessage: 'Pay data temporarily unavailable.' });

type CompareInput = {
  country: ConsumerCountry;
  soc: string;
  title: string | null;
  matchedRole: string | null;
  place: string | null;
  salary: number;
  currency: ConsumerCurrency;
  compared: number;
  fxUsed: PayFxUsed | null;
};

/** One place's comparison. Throws an opaque 503 when there are no figures to compare against. */
const compare = async (event: H3Event, input: CompareInput): Promise<ConsumerPayComparison> => {
  const us = input.country === 'usa';
  const engine = await computeBenchmark(event, {
    country: us ? 'USA' : 'UK',
    soc: input.soc,
    title: input.title,
    location: input.place,
    salary: input.compared,
    includeLive: false
  });
  const { microRegional, microNational } = engine.baselines;
  // a UK region through ASHE's cascade (the results page's choice, engine/economics.ts
  // `rolePay`); a US state when BLS publishes one, else the US national figure
  const regionName = us ? input.place : (resolveUkLocation(input.place)?.regionName ?? null);
  const basis = us ? (microRegional?.p50 ? 'regional' : 'national') : (engine.basis ?? 'national');
  const regionalArea = basis !== 'national' && microRegional?.p50 ? regionName : null;
  const figures: PercentileData | null = regionalArea
    ? microRegional
    : microNational?.p50
      ? microNational
      : null;
  // The baselines catch a Firestore failure and come back empty: never compare against nothing
  if (!figures || !(figures.p50 > 0)) {
    throw unavailable();
  }
  return {
    salary: input.salary,
    currency: input.currency,
    comparedSalary: input.compared,
    comparedCurrency: defaultCurrencyForCountry(input.country),
    typicalPay: figures.p50,
    ...pickPayMarks(figures),
    difference: input.compared - figures.p50,
    jobGroupName: input.matchedRole || engine.baselines.officialTitle || engine.resolution.title,
    areaName: regionalArea ?? (us ? 'US' : 'UK'),
    accountLocation: input.place,
    basis: regionalArea ? basis : 'national',
    dataYear: engine.baselines.dataYear,
    source: us ? 'bls' : 'ons',
    fxUsed: input.fxUsed
  };
};

/** The rate a converted home gross was saved at, when what they're paid isn't in `to`. */
const savedFxOf = (
  account: Pick<PayAccount, 'payCurrency' | 'salaryConversion'>,
  to: ConsumerCurrency
): PayFxUsed | null =>
  account.salaryConversion && account.payCurrency !== to
    ? {
        fromCurrency: account.payCurrency,
        toCurrency: to,
        usdPerGbp: account.salaryConversion.usdPerGbp,
        rateDate: account.salaryConversion.rateDate,
        when: 'saved'
      }
    : null;

/**
 * What they're paid, in the work place's currency, to compare with figures where they work: the
 * confirmed home gross when home uses that currency too, otherwise what they're paid, converted
 * at today's ECB-derived rate when it's in another currency. Shared by "Your pay" and Other roles
 * for you (openspec other-roles), so both compare the same figure.
 */
export const resolveWorkComparisonSalary = async (
  account: Pick<
    PayAccount,
    | 'country'
    | 'salary'
    | 'paidSalary'
    | 'payCurrency'
    | 'salaryConversion'
    | 'homeLocationGss'
    | 'liveWhereYouWork'
    | 'locationGss'
  >,
  salary: number
): Promise<{ compared: number; fxUsed: PayFxUsed | null }> => {
  const paid = account.paidSalary ?? salary;
  const workCurrency = defaultCurrencyForCountry(account.country);
  const homeCurrency = defaultCurrencyForCountry(homeCountryOf(account));
  if (workCurrency === homeCurrency) {
    return { compared: salary, fxUsed: savedFxOf(account, workCurrency) };
  }
  if (account.payCurrency === workCurrency) {
    return { compared: paid, fxUsed: null };
  }
  const rate = await getLatestExchangeRate();
  return {
    compared: Math.round(convertCurrency(paid, account.payCurrency, workCurrency, rate.usdPerGbp)),
    fxUsed: {
      fromCurrency: account.payCurrency,
      toCurrency: workCurrency,
      usdPerGbp: rate.usdPerGbp,
      rateDate: rate.date,
      when: 'today'
    }
  };
};

/**
 * The pay summary for a stored account. Reads nothing from the request but the event the engine
 * needs; the pay, job groups and places all come from the account.
 *
 * Where they work is compared in the work place's currency: the confirmed home gross when home
 * uses that currency too, otherwise what they're paid, converted at today's ECB-derived rate when
 * it's in another currency. Where they live (another country) is compared on the confirmed home
 * gross, with the rate it was saved at.
 */
export const getConsumerPaySummary = async (
  event: H3Event,
  account: PayAccount
): Promise<ConsumerPayResponse> => {
  const salary = account.salary;
  if (salary === null || !(salary > 0)) {
    return { status: 'missing_salary' };
  }
  if (!account.socCode) {
    return { status: 'missing_job_group', salary };
  }
  const paid = account.paidSalary ?? salary;
  const workCountry = account.country;
  const homeCountry = homeCountryOf(account);
  const homeCurrency = defaultCurrencyForCountry(homeCountry);
  const conversion = account.salaryConversion;

  const { compared: workCompared, fxUsed: workFx } = await resolveWorkComparisonSalary(
    account,
    salary
  );
  const work = await compare(event, {
    country: workCountry,
    soc: account.socCode,
    title: account.jobTitle,
    matchedRole: account.matchedRole,
    place: account.location,
    salary: paid,
    currency: account.payCurrency,
    compared: workCompared,
    fxUsed: workFx
  });

  const crossCountry = homeCountry !== workCountry;
  const home =
    crossCountry && account.homeSocCode
      ? await compare(event, {
          country: homeCountry,
          soc: account.homeSocCode,
          title: account.jobTitle,
          matchedRole: account.homeMatchedRole,
          place: account.homeLocation,
          salary: paid,
          currency: account.payCurrency,
          compared: salary,
          fxUsed: savedFxOf(account, homeCurrency)
        })
      : null;

  return {
    status: 'ready',
    work,
    home,
    homeNeedsJobGroup: crossCountry && !account.homeSocCode,
    crossCountrySummary: home
      ? {
          home: payTone(home.comparedSalary, home.typicalPay),
          work: payTone(work.comparedSalary, work.typicalPay),
          homeArea: account.homeLocation ?? home.areaName,
          workArea: account.location ?? work.areaName
        }
      : null,
    paidSalary: paid,
    payCurrency: account.payCurrency,
    homeSalary: salary,
    homeCurrency,
    salaryConversion: conversion
  };
};
