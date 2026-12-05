/**
 * GET /v1/benchmark (openspec api-keys-metering-billing, design D7; public-api spec): a role and
 * UK location, optionally a salary, → resolution, official pay with its regional basis, the
 * regional modifier, geo-economics, and with a salary the MCA score and take-home pay.
 *
 * Live (Reed-derived) data is included only when `apiLiveDataEnabled` is on; otherwise the engine
 * skips it entirely, so the score comes from official data alone.
 */
import type { H3Event } from 'h3';
import { calculateRegionalModifier } from '~~/shared/utils/math';
import { calculateTakeHome, PENSION_METHODS } from '~~/shared/utils/takeHomePay';
import type {
  PensionMethod,
  StudentLoanPlan,
  TakeHome,
  TaxRegion
} from '~~/shared/utils/takeHomePay';
import type { PercentileData } from '~~/shared/utils/types';
import { resolveUkLocation } from '~~/shared/utils/ukGeo';
import type { UkLocation } from '~~/shared/utils/ukGeo';
import { redactCredentials } from '~~/shared/utils/sanitize';
import { getGeoEconomics } from '../../economics';
import type { GeoEconomics } from '../../economics';
import { computeBenchmark } from '../../engine/computeBenchmark';
import type { EngineOutput, RegionalBasis } from '../../engine/types';
import { recordSuggestion } from '../../suggestions';
import type { ApiContext, ApiResponse } from '../auth';
import { ok, sendApiError } from '../envelope';
import type { ApiSource } from '../envelope';

const SCOTLAND_GSS = 'S92000003';
const MAX_TEXT = 100;
const MAX_SALARY = 10_000_000;
const STUDENT_LOAN_PLANS: readonly StudentLoanPlan[] = [
  'plan1',
  'plan2',
  'plan4',
  'plan5',
  'postgraduate'
];

const OGL = 'Open Government Licence v3.0';

export const SOURCES = {
  ashe: {
    name: 'ONS Annual Survey of Hours and Earnings (ASHE)',
    licence: OGL,
    url: 'https://www.ons.gov.uk/employmentandlabourmarket/peopleinwork/earningsandworkinghours'
  },
  cpih: {
    name: 'ONS Consumer Prices Index including owner occupiers’ housing costs (CPIH)',
    licence: OGL,
    url: 'https://www.ons.gov.uk/economy/inflationandpriceindices'
  },
  rents: {
    name: 'ONS Price Index of Private Rents (PIPR)',
    licence: OGL,
    url: 'https://www.ons.gov.uk/economy/inflationandpriceindices/bulletins/privaterentandhousepricesuk/latest'
  },
  tax: {
    name: 'GOV.UK income tax, National Insurance and student loan rates',
    licence: OGL,
    url: 'https://www.gov.uk/guidance/rates-and-thresholds-for-employers-2026-to-2027'
  },
  live: {
    name: 'Live job listings',
    licence: 'Used under licence from the listing provider',
    url: 'https://www.benchmarkmyrole.com/docs'
  }
} as const satisfies Record<string, ApiSource>;

export type PaySet = {
  p10: number | null;
  p25: number | null;
  median: number;
  p75: number | null;
  p90: number | null;
  mean: number | null;
};

export type BenchmarkData = {
  role: {
    soc: string | null;
    title: string;
    resolution: {
      method: string;
      confidence: number;
      alternatives: { soc: string; title: string }[];
    };
  };
  location: { name: string; gss: string; region: string | null };
  pay: {
    national: PaySet | null;
    regional: PaySet | null;
    regionalBasis: RegionalBasis;
    regionalModifier: number;
  };
  economics: {
    cpih: { month: string; annualChangePct: number | null } | null;
    rent: {
      month: string;
      monthlyAverage: number;
      area: string;
      annualChangePct: number | null;
    } | null;
    rentToMedianPayRatio: number | null;
  } | null;
  score?: { mca: number; confidence: number; breakdown: Record<string, number | null> } | null;
  takeHome?: TakeHome;
  live?: {
    basis: string;
    sampleSize: number | null;
    mean: number | null;
    percentiles: Record<string, number> | null;
    stale: boolean;
  } | null;
};

type Invalid = { param: string; reason: string };

type BenchmarkQuery = {
  soc: string | null;
  role: string | null;
  location: string;
  salary: number | null;
  strict: boolean;
  studentLoans: StudentLoanPlan[];
  taxRegion: TaxRegion | null;
  /** Employee pension % of salary, 0 when not given. */
  pensionPct: number;
  pensionMethod: PensionMethod;
};

const QUERY_PARAMS = [
  'role',
  'soc',
  'location',
  'salary',
  'strict',
  'student_loan',
  'tax_region',
  'pension',
  'pension_method'
] as const;

const text = (value: unknown): string | null => {
  const trimmed = typeof value === 'string' ? value.trim() : '';
  return trimmed || null;
};

/** Parse and validate the query, or say which parameter is wrong. */
export const parseBenchmarkQuery = (
  query: Record<string, unknown>
): { ok: true; value: BenchmarkQuery } | { ok: false; invalid: Invalid } => {
  // A repeated parameter arrives as an array; reading it as absent would silently drop it
  // (strict off, no student loan), so it's refused instead
  const repeated = QUERY_PARAMS.find(
    (param) => query[param] !== undefined && typeof query[param] !== 'string'
  );
  if (repeated) {
    return { ok: false, invalid: { param: repeated, reason: 'give it once' } };
  }

  const location = text(query.location);
  if (!location || location.length > MAX_TEXT) {
    return { ok: false, invalid: { param: 'location', reason: 'required, up to 100 characters' } };
  }

  const soc = text(query.soc);
  const role = text(query.role);
  if (!soc && !role) {
    return { ok: false, invalid: { param: 'role', reason: 'give role or soc' } };
  }
  if (soc && !/^\d{4}$/.test(soc)) {
    return { ok: false, invalid: { param: 'soc', reason: 'a 4-digit SOC 2020 code' } };
  }
  if (role && role.length > MAX_TEXT) {
    return { ok: false, invalid: { param: 'role', reason: 'up to 100 characters' } };
  }

  let salary: number | null = null;
  if (query.salary !== undefined && query.salary !== '') {
    salary = Number(query.salary);
    if (!Number.isFinite(salary) || salary <= 0 || salary > MAX_SALARY) {
      return {
        ok: false,
        invalid: { param: 'salary', reason: 'a positive annual amount in GBP' }
      };
    }
  }

  const strictText = text(query.strict)?.toLowerCase() ?? 'false';
  if (strictText !== 'true' && strictText !== 'false') {
    return { ok: false, invalid: { param: 'strict', reason: 'true or false' } };
  }

  const loanText = text(query.student_loan);
  const studentLoans = loanText ? loanText.split(',').map((plan) => plan.trim().toLowerCase()) : [];
  if (studentLoans.some((plan) => !(STUDENT_LOAN_PLANS as readonly string[]).includes(plan))) {
    return {
      ok: false,
      invalid: {
        param: 'student_loan',
        reason: `comma-separated: ${STUDENT_LOAN_PLANS.join(', ')}`
      }
    };
  }

  const regionText = text(query.tax_region)?.toLowerCase() ?? null;
  if (regionText !== null && regionText !== 'ruk' && regionText !== 'scotland') {
    return { ok: false, invalid: { param: 'tax_region', reason: 'ruk or scotland' } };
  }

  // openspec pension-in-take-home: a method without a percentage is accepted and changes nothing
  const pensionText = text(query.pension);
  const pensionPct = pensionText === null ? 0 : Number(pensionText);
  if (!Number.isFinite(pensionPct) || pensionPct < 0 || pensionPct > 100) {
    return { ok: false, invalid: { param: 'pension', reason: 'a percentage from 0 to 100' } };
  }

  const methodText = text(query.pension_method)?.toLowerCase() ?? 'salary_sacrifice';
  if (!(PENSION_METHODS as readonly string[]).includes(methodText)) {
    return {
      ok: false,
      invalid: { param: 'pension_method', reason: PENSION_METHODS.join(', ') }
    };
  }

  return {
    ok: true,
    value: {
      soc,
      role,
      location,
      salary,
      strict: strictText === 'true',
      studentLoans: studentLoans as StudentLoanPlan[],
      taxRegion: regionText === null ? null : regionText === 'ruk' ? 'rUK' : 'scotland',
      pensionPct,
      pensionMethod: methodText as PensionMethod
    }
  };
};

const toPaySet = (data: PercentileData | null): PaySet | null =>
  data
    ? {
        p10: data.p10,
        p25: data.p25,
        median: data.p50,
        p75: data.p75,
        p90: data.p90,
        mean: Number.isFinite(data.mean) && data.mean > 0 ? data.mean : null
      }
    : null;

const toEconomics = (
  economics: GeoEconomics | null,
  medianPay: number | null
): BenchmarkData['economics'] => {
  if (!economics) {
    return null;
  }
  const rent = economics.rent;
  return {
    cpih: economics.cpih
      ? { month: economics.cpih.month, annualChangePct: economics.cpih.annualChangePct }
      : null,
    rent: rent
      ? {
          month: rent.month,
          monthlyAverage: rent.average,
          area: rent.name,
          annualChangePct: rent.annualChangePct
        }
      : null,
    rentToMedianPayRatio:
      rent && medianPay ? Math.round(((rent.average * 12) / medianPay) * 1000) / 1000 : null
  };
};

const toLive = (live: EngineOutput['live']): BenchmarkData['live'] =>
  live
    ? {
        basis: live.basis,
        sampleSize: live.sampleSize,
        mean: live.mean,
        percentiles: live.percentiles,
        stale: live.stale
      }
    : null;

// A failed geo-economics read shouldn't fail the benchmark: the section is context
const loadEconomics = async (input: string): Promise<GeoEconomics | null> => {
  try {
    return await getGeoEconomics(input);
  } catch (error) {
    // eslint-disable-next-line no-console -- a missing economics section should be visible in the logs
    console.warn(
      'API economics unavailable:',
      redactCredentials(error instanceof Error ? error.message : String(error))
    );
    return null;
  }
};

export const benchmarkHandler = async (
  event: H3Event,
  { requestId, params }: ApiContext
): Promise<ApiResponse<BenchmarkData>> => {
  const parsed = parseBenchmarkQuery(params);
  if (!parsed.ok) {
    return sendApiError(event, 'invalid_request', requestId, parsed.invalid);
  }
  const query = parsed.value;

  const location: UkLocation | null = resolveUkLocation(query.location);
  if (!location) {
    return sendApiError(event, 'unsupported_country', requestId, { param: 'location' });
  }

  const includeLive = useRuntimeConfig().apiLiveDataEnabled === true;
  const [engine, economics] = await Promise.all([
    computeBenchmark(event, {
      country: 'UK',
      soc: query.soc,
      title: query.role,
      location: query.location,
      salary: query.salary,
      includeLive
    }),
    loadEconomics(query.location)
  ]);
  const { resolution, baselines } = engine;

  if (query.strict && resolution.method !== 'soc' && resolution.method !== 'synonym') {
    const alternatives = [
      ...(resolution.soc ? [{ soc: resolution.soc, title: resolution.title }] : []),
      ...resolution.alternatives.map(({ soc, title }) => ({ soc, title }))
    ].slice(0, 5);
    return sendApiError(event, 'role_unresolved', requestId, { alternatives });
  }

  if (resolution.method === 'fuzzy' && query.role && resolution.soc) {
    // Feeds the admin approval queue; never fails the request, and is kept alive past the response
    event.waitUntil(
      recordSuggestion({
        term: query.role,
        code: resolution.soc,
        title: resolution.title,
        country: 'UK',
        source: 'api'
      }).catch(() => undefined)
    );
  }

  const national = toPaySet(baselines.microNational);
  const regional = toPaySet(baselines.microRegional);
  const data: BenchmarkData = {
    role: {
      soc: resolution.soc,
      title: resolution.title,
      resolution: {
        method: resolution.method,
        confidence: resolution.confidence,
        alternatives: resolution.alternatives.map(({ soc, title }) => ({ soc, title }))
      }
    },
    location: { name: location.name, gss: location.gss, region: location.regionName },
    pay: {
      national,
      regional,
      regionalBasis: engine.basis ?? 'national',
      regionalModifier:
        Math.round(
          calculateRegionalModifier(baselines.macroRegional?.p50, baselines.macroNational?.p50) *
            1000
        ) / 1000
    },
    economics: toEconomics(economics, regional?.median ?? national?.median ?? null)
  };

  const sources: ApiSource[] = [SOURCES.ashe];
  if (economics?.cpih) {
    sources.push(SOURCES.cpih);
  }
  if (economics?.rent) {
    sources.push(SOURCES.rents);
  }

  if (query.salary !== null) {
    data.score = engine.score
      ? {
          mca: engine.score.score,
          confidence: engine.score.confidenceScore,
          breakdown: { ...engine.score.breakdown }
        }
      : null;
    data.takeHome = calculateTakeHome({
      gross: query.salary,
      taxRegion: query.taxRegion ?? (location.regionGss === SCOTLAND_GSS ? 'scotland' : 'rUK'),
      studentLoans: query.studentLoans,
      pensionPct: query.pensionPct,
      pensionMethod: query.pensionMethod
    });
    sources.push(SOURCES.tax);
  }

  if (includeLive) {
    data.live = toLive(engine.live);
    if (engine.live) {
      sources.push(SOURCES.live);
    }
  }

  return ok(data, { requestId, dataYear: baselines.dataYear, sources });
};
