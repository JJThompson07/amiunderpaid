// The consumer account's shared shape and input rules (openspec consumer-auth), used by the
// /account pages and the /api/account routes alike.
import type { AiDepth } from './cvRead';
import { PENSION_METHODS } from './takeHomePay';
import type { PensionMethod, StudentLoanPlan } from './takeHomePay';
import { US_FILING_STATUSES } from './usTakeHomePay';
import type { UsFilingStatus } from './usTakeHomePay';
import type { ReportStyle } from './reports';
import type { CareerPathView } from './skills';
import { CURRENCIES } from './exchangeRate';
import type { Currency } from './exchangeRate';
import { ukRegionByGss } from './gbRegions';
import { usStateByCode } from './usStates';

export const CONSUMER_DISPLAY_NAME_MIN = 2;
export const CONSUMER_DISPLAY_NAME_MAX = 50;
/** Annual GBP, the same ceiling as the API's benchmark input (server/utils/api/handlers/benchmark.ts). */
export const CONSUMER_SALARY_MAX = 10_000_000;
/** "Name on your PDFs" (openspec report-framework): a full name is longer than a display name. */
export const CONSUMER_PDF_NAME_MIN = 2;
export const CONSUMER_PDF_NAME_MAX = 80;
/** The free-text job title (profile-matched-role design 3): long enough for real UK titles. */
export const CONSUMER_JOB_TITLE_MIN = 2;
export const CONSUMER_JOB_TITLE_MAX = 100;
/** A UK SOC 2020 unit group: the doc id in `uk_job_groups`. */
export const SOC_CODE_PATTERN = /^\d{4}$/;
/** A US SOC 2018 occupation as BLS codes it: the doc id in `usa_job_groups` (openspec us-accounts-profile). */
export const USA_SOC_CODE_PATTERN = /^\d{2}-\d{4}$/;

/**
 * Where the account works (openspec us-accounts-profile): derived by the server from "Where you
 * work", never sent by the page. US places are allowed only while US accounts are on.
 */
export type ConsumerCountry = 'uk' | 'usa';

export const CONSUMER_CURRENCIES = CURRENCIES;
export type ConsumerCurrency = Currency;

/** The rate a converted salary was worked out at, and the amount it gave (before any correction). */
export type SalaryConversion = {
  /** US dollars per pound, worked out from the ECB's euro reference rates. */
  usdPerGbp: number;
  /** The rate's own date, `YYYY-MM-DD`. */
  rateDate: string;
  /** The converted figure, whole units of the home currency; `salary` is what the user confirmed. */
  calculatedAmount: number;
};

export type ConsumerAccountProfile = {
  uid: string;
  /** null until set: a login made on BenchmarkMyRole has none on its first sign-in here */
  displayName: string | null;
  country: ConsumerCountry;
  /**
   * Annual gross in the home currency (where the user lives; where they work when that's unset),
   * as the user confirmed it, or null until saved. A UK account's is pounds.
   */
  salary: number | null;
  /** The currency they're paid in (openspec us-accounts-profile); pounds on an older account. */
  payCurrency: ConsumerCurrency;
  /** Annual gross in `payCurrency`, as entered; an older account's reads as `salary`. */
  paidSalary: number | null;
  /** Set when `payCurrency` isn't the home currency: the rate the starting figure came from. */
  salaryConversion: SalaryConversion | null;
  /**
   * The job title as the person wrote it (profile-matched-role). Only ever stored and shown as
   * plain text: never a lookup key or doc id.
   */
  jobTitle: string | null;
  socCode: string | null;
  /**
   * The job group's own title (`uk_job_groups` or `usa_job_groups` `group_name`, by the work
   * country), set by the server with `socCode`.
   */
  matchedRole: string | null;
  /**
   * The same job matched in the home country's groups, set only when work and home are in
   * different countries (openspec us-accounts-profile), so pay can be compared in both.
   */
  homeSocCode: string | null;
  homeMatchedRole: string | null;
  /**
   * "Where you work": one of the 12 UK regions' display names (openspec money-and-place), set with
   * `locationGss`. Used for the pay check. An older account's saved town reads as its region.
   */
  location: string | null;
  locationGss: string | null;
  /** "Where you live" (optional): a region's display name, set with `homeLocationGss`; null when unset. */
  homeLocation: string | null;
  homeLocationGss: string | null;
  /** "I live where I work": living costs use the work region, and the home region stays null. */
  liveWhereYouWork: boolean;
  /** Take-home settings (optional): null means none. */
  studentLoan: StudentLoanPlan | null;
  /** Pension as a % of salary, 0 to 100, or null for none. */
  pensionPct: number | null;
  /** How the pension is paid, or null (salary sacrifice when a % is set). */
  pensionMethod: PensionMethod | null;
  /**
   * US take-home settings (openspec us-take-home-living), kept beside the UK ones so a move
   * between countries loses neither; take-home reads the set for where the user lives. Null
   * filing status means single, the default.
   */
  filingStatus: UsFilingStatus | null;
  /** Pre-tax 401(k) as a % of salary, 0 to 100, or null for none. */
  retirement401kPct: number | null;
  /** The optional "add my anonymised data" choice (consumer-profile); nothing reads it yet. */
  payDataConsent: boolean;
  /** When the choice last changed, or null if it was never ticked. */
  payDataConsentAt: string | null;
  /**
   * When the one free AI CV read was used (cv-ai-reading), or null while it's unused. Set only by
   * the server after a read succeeds; `PATCH /api/account` can't change it.
   */
  freeCvReadUsedAt: string | null;
  /** The depth chosen for the free read, set with `freeCvReadUsedAt`. */
  freeCvReadDepth: AiDepth | null;
  /**
   * The depth picked for the user on every AI step (spend-credits), or null for "Ask me each
   * time". Set from settings or the read panel's "Make this my default" checkbox.
   */
  defaultAiDepth: AiDepth | null;
  /**
   * "Name on your PDFs" (openspec report-framework), or null to use the display name. Printed on
   * downloaded PDFs only: never on a share image or public link, and never sent to the AI.
   */
  pdfName: string | null;
  /** Bold or Light report cards, remembered from the report's switch; Bold to start. */
  reportStyle: ReportStyle;
  /**
   * When the user agreed to an AI reading their career profile for the CV score (openspec
   * cv-score), or null. Set only by the server; `PATCH /api/account` can't change it.
   */
  aiProfileConsentAt: string | null;
  /** Scored saves this UTC month (`YYYY-MM`), counted by the server only. */
  scoreUsage: { month: string; count: number } | null;
  /**
   * Their saved Define Your Path route for the current job group's unlocked tree, with live pay
   * (openspec paths-unlock): only on `GET`/`PATCH /api/account`, never stored on the account.
   */
  chosenPath?: CareerPathView | null;
  createdAt: string;
  updatedAt: string;
};

/** The fields `PATCH /api/account` accepts; `null` clears one. */
export type ConsumerProfilePatch = {
  displayName?: string;
  salary?: number | null;
  jobTitle?: string | null;
  socCode?: string | null;
  /** The home country's job group, when work and home are in different countries. */
  homeSocCode?: string | null;
  payCurrency?: ConsumerCurrency;
  paidSalary?: number | null;
  /** Older key for the work region: a region's name or GSS code; towns are refused. */
  location?: string | null;
  workRegionGss?: string | null;
  homeRegionGss?: string | null;
  liveWhereYouWork?: boolean;
  studentLoan?: StudentLoanPlan | 'none' | null;
  pensionPct?: number | '' | null;
  pensionMethod?: PensionMethod | null;
  /** `'default'` or null clears it (single). Accepted only while US accounts are on. */
  filingStatus?: UsFilingStatus | 'default' | null;
  /** Accepted only while US accounts are on. */
  retirement401kPct?: number | '' | null;
  payDataConsent?: boolean;
  defaultAiDepth?: AiDepth | null;
  pdfName?: string | null;
  reportStyle?: ReportStyle;
};

/**
 * What a "Now what?" click carries from a result page to onboarding, in memory only: the salary
 * never goes into a URL or an analytics event (CODE_STANDARDS §9.8).
 */
export type ConsumerProfilePrefill = {
  title?: string;
  socCode?: string;
  /** The group name for `socCode`, shown in the Matched role box before the first save. */
  matchedRole?: string;
  /** The search's place (a UK region GSS or `US-` state code), pre-filling "Where you work". */
  workRegionGss?: string;
  /** A starting value only: the user always confirms what they're paid. */
  salary?: number;
  /** The searched country's job group for the home country, when they differ (unused before 10c). */
  homeSocCode?: string;
};

// eslint-disable-next-line no-control-regex -- matching control characters is the point
const CONTROL = /[\u0000-\u001F\u007F-\u009F]/;

/**
 * A display name ready to store: trimmed, inner runs of spaces collapsed, 2 to 50 characters
 * (letters in any script), or null when it isn't one. Not unique, and only ever shown back to its
 * owner as plain text (design D3).
 */
export const normalizeDisplayName = (value: unknown): string | null => {
  if (typeof value !== 'string' || CONTROL.test(value)) {
    return null;
  }
  const name = value.trim().replace(/\s+/g, ' ');
  const length = [...name].length;
  return length >= CONSUMER_DISPLAY_NAME_MIN && length <= CONSUMER_DISPLAY_NAME_MAX ? name : null;
};

/**
 * A "Name on your PDFs" ready to store: trimmed, inner runs of spaces collapsed, 2 to 80
 * characters with at least one letter or digit; null when it isn't one.
 */
export const normalizePdfName = (value: unknown): string | null => {
  if (typeof value !== 'string' || CONTROL.test(value)) {
    return null;
  }
  const name = value.trim().replace(/\s+/g, ' ');
  const length = [...name].length;
  return length >= CONSUMER_PDF_NAME_MIN &&
    length <= CONSUMER_PDF_NAME_MAX &&
    /[\p{L}\p{N}]/u.test(name)
    ? name
    : null;
};

/**
 * A free-text job title ready to store: trimmed, inner runs of spaces collapsed, 2 to 100
 * characters with at least one letter or digit, casing and punctuation (`C# / .NET`) kept; null
 * when it isn't one.
 */
export const normalizeConsumerJobTitle = (value: unknown): string | null => {
  if (typeof value !== 'string' || CONTROL.test(value)) {
    return null;
  }
  const title = value.trim().replace(/\s+/g, ' ');
  const length = [...title].length;
  return length >= CONSUMER_JOB_TITLE_MIN &&
    length <= CONSUMER_JOB_TITLE_MAX &&
    /[\p{L}\p{N}]/u.test(title)
    ? title
    : null;
};

const AUTH_PAGES = /^\/account\/(?:login|signup)(?:[/?#]|$)/;

/**
 * Where to go after signing in: `value` when it's a path on this site, otherwise `fallback`.
 * Refuses anything a browser could read as another site (`//x`, `/\x`, with tabs or newlines in
 * between), and the login and sign-up pages themselves.
 */
export const safeAccountRedirect = (value: unknown, fallback = '/account'): string => {
  if (typeof value !== 'string' || !value.startsWith('/') || CONTROL.test(value)) {
    return fallback;
  }
  if (value.includes('\\') || value.startsWith('//') || AUTH_PAGES.test(value)) {
    return fallback;
  }
  return value;
};

/** An annual salary ready to store (whole pounds, above 0, at most 10m), or null. */
export const normalizeConsumerSalary = (value: unknown): number | null => {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    return null;
  }
  const pounds = Math.round(value);
  return pounds > 0 && pounds <= CONSUMER_SALARY_MAX ? pounds : null;
};

/** A job group code in the shape `country` uses: 4 digits for the UK (the default), `NN-NNNN` for the US. */
export const isValidSocCode = (value: unknown, country: ConsumerCountry = 'uk'): value is string =>
  typeof value === 'string' &&
  (country === 'usa' ? USA_SOC_CODE_PATTERN : SOC_CODE_PATTERN).test(value);

/** A job group code in either country's shape. */
export const isAnySocCode = (value: unknown): value is string =>
  isValidSocCode(value, 'uk') || isValidSocCode(value, 'usa');

/** Which country a job group code belongs to, by its shape, or null. */
export const socCountryOf = (value: unknown): ConsumerCountry | null => {
  if (isValidSocCode(value, 'uk')) {
    return 'uk';
  }
  return isValidSocCode(value, 'usa') ? 'usa' : null;
};

export const isConsumerCurrency = (value: unknown): value is ConsumerCurrency =>
  typeof value === 'string' && (CONSUMER_CURRENCIES as readonly string[]).includes(value);

export const defaultCurrencyForCountry = (country: ConsumerCountry): ConsumerCurrency =>
  country === 'usa' ? 'USD' : 'GBP';

export type ConsumerPlace = { name: string; gss: string; country: ConsumerCountry };

/**
 * A place by its code: one of the 12 UK regions, or (with `allowUs`) one of the 50 states and DC.
 * Null for anything else, US territories included.
 */
export const resolvePlaceByCode = (
  code: unknown,
  { allowUs = false }: { allowUs?: boolean } = {}
): ConsumerPlace | null => {
  if (typeof code !== 'string') {
    return null;
  }
  const region = ukRegionByGss(code);
  if (region) {
    return { name: region.name, gss: region.gss, country: 'uk' };
  }
  const state = allowUs ? usStateByCode(code) : null;
  return state ? { name: state.name, gss: state.code, country: 'usa' } : null;
};

/** The country of a stored place code, or null when it's neither a UK region nor a US state. */
export const placeCountryOf = (code: string | null | undefined): ConsumerCountry | null =>
  resolvePlaceByCode(code, { allowUs: true })?.country ?? null;

type PlacedProfile = Pick<
  ConsumerAccountProfile,
  'country' | 'locationGss' | 'homeLocationGss' | 'liveWhereYouWork'
>;

/** Where the user lives: the home place's country, or the work country when that's unset. */
export const homeCountryOf = (profile: PlacedProfile): ConsumerCountry =>
  (!profile.liveWhereYouWork && placeCountryOf(profile.homeLocationGss)) || profile.country;

/** The currency money is shown in: where the user lives (openspec us-accounts-profile). */
export const homeCurrencyOf = (profile: PlacedProfile): ConsumerCurrency =>
  defaultCurrencyForCountry(homeCountryOf(profile));

/** Whether work and home are in different countries, so pay is compared in both. */
export const isCrossCountry = (profile: PlacedProfile): boolean =>
  homeCountryOf(profile) !== profile.country;

export const STUDENT_LOAN_PLANS: readonly StudentLoanPlan[] = [
  'plan1',
  'plan2',
  'plan4',
  'plan5',
  'postgraduate'
];

/** A student loan plan ready to store: null for none (`null` or `'none'`), undefined when invalid. */
export const normalizeStudentLoan = (value: unknown): StudentLoanPlan | null | undefined => {
  if (value === null || value === 'none') {
    return null;
  }
  return STUDENT_LOAN_PLANS.find((plan) => plan === value);
};

/**
 * A percentage of salary ready to store: null for none (`null` or `''`), a finite 0 to 100 stored
 * exactly as entered (rounding is for display only), or undefined when invalid.
 */
export const normalizePercentage = (value: unknown): number | null | undefined => {
  if (value === null || value === '') {
    return null;
  }
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0 || value > 100) {
    return undefined;
  }
  // -0 passes the range check; store it as 0
  return value + 0;
};

/** A UK pension % ready to store ({@link normalizePercentage}). */
export const normalizePensionPct = normalizePercentage;

/** A US 401(k) % ready to store ({@link normalizePercentage}). */
export const normalizeRetirement401kPct = normalizePercentage;

/** A US filing status ready to store: null for the default (`null` or `'default'`), undefined when invalid. */
export const normalizeUsFilingStatus = (value: unknown): UsFilingStatus | null | undefined => {
  if (value === null || value === 'default') {
    return null;
  }
  return US_FILING_STATUSES.find((status) => status === value);
};

/** A pension method ready to store: null when unset, undefined when invalid. */
export const normalizePensionMethod = (value: unknown): PensionMethod | null | undefined => {
  if (value === null) {
    return null;
  }
  return PENSION_METHODS.find((method) => method === value);
};

/** Salary, job title, matched role and location all saved: what /account's onboarding asks for. */
export const isConsumerProfileComplete = (profile: ConsumerAccountProfile | null): boolean =>
  typeof profile?.salary === 'number' &&
  Boolean(profile.jobTitle) &&
  Boolean(profile.socCode) &&
  Boolean(profile.matchedRole) &&
  Boolean(profile.location);
