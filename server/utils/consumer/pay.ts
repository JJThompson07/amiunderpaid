// The dashboard's "Your pay" card (openspec dashboard, design §1): the user's saved salary against
// official ASHE figures for their saved job group and area. Official figures only: the engine runs
// with `includeLive: false`, so no live job-board (Reed) call is ever made from here.
import type { H3Event } from 'h3';
import type { ConsumerAccountProfile } from '../../../shared/utils/consumerAccount';
import type { ConsumerPayResponse } from '../../../shared/utils/consumerPay';
import { resolveUkLocation } from '../../../shared/utils/ukGeo';
import type { PercentileData } from '../../../shared/utils/types';
import { computeBenchmark } from '../engine/computeBenchmark';

type PayAccount = Pick<
  ConsumerAccountProfile,
  'salary' | 'jobTitle' | 'socCode' | 'matchedRole' | 'location'
>;

const unavailable = (): Error =>
  createError({ statusCode: 503, statusMessage: 'Pay data temporarily unavailable.' });

/**
 * The pay summary for a stored account. Reads nothing from the request but the event the engine
 * needs; the salary, job group and area all come from the account.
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

  const engine = await computeBenchmark(event, {
    country: 'UK',
    soc: account.socCode,
    title: account.jobTitle,
    location: account.location,
    salary,
    includeLive: false
  });

  // Same choice as the results page's role pay (engine/economics.ts `rolePay`)
  const regionName = resolveUkLocation(account.location)?.regionName ?? null;
  const { microRegional, microNational } = engine.baselines;
  const basis = engine.basis ?? 'national';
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
    status: 'ready',
    salary,
    typicalPay: figures.p50,
    lowerQuarter: figures.p25,
    upperQuarter: figures.p75,
    difference: salary - figures.p50,
    jobGroupName: account.matchedRole || engine.baselines.officialTitle || engine.resolution.title,
    areaName: regionalArea ?? 'UK',
    accountLocation: account.location,
    basis: regionalArea ? basis : 'national',
    dataYear: engine.baselines.dataYear
  };
};
