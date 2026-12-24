// The consumer account's shared shape and input rules (openspec consumer-auth), used by the
// /account pages and the /api/account routes alike.
import type { AiDepth } from './cvRead';
import { PENSION_METHODS } from './takeHomePay';
import type { PensionMethod, StudentLoanPlan } from './takeHomePay';
import type { ReportStyle } from './reports';

export const CONSUMER_DISPLAY_NAME_MIN = 2;
export const CONSUMER_DISPLAY_NAME_MAX = 50;
/** Annual GBP, the same ceiling as the API's benchmark input (server/utils/api/handlers/benchmark.ts). */
export const CONSUMER_SALARY_MAX = 10_000_000;
export const CONSUMER_LOCATION_MAX = 100;
/** "Name on your PDFs" (openspec report-framework): a full name is longer than a display name. */
export const CONSUMER_PDF_NAME_MIN = 2;
export const CONSUMER_PDF_NAME_MAX = 80;
/** The free-text job title (profile-matched-role design 3): long enough for real UK titles. */
export const CONSUMER_JOB_TITLE_MIN = 2;
export const CONSUMER_JOB_TITLE_MAX = 100;
/** A UK SOC 2020 unit group: the doc id in `uk_job_groups`. */
export const SOC_CODE_PATTERN = /^\d{4}$/;

/** UK only at launch (Platform decision 7); the field exists so US can come without a migration. */
export type ConsumerCountry = 'uk';

export type ConsumerAccountProfile = {
  uid: string;
  /** null until set: a login made on BenchmarkMyRole has none on its first sign-in here */
  displayName: string | null;
  country: ConsumerCountry;
  /** Annual GBP, or null until saved. */
  salary: number | null;
  /**
   * The job title as the person wrote it (profile-matched-role). Only ever stored and shown as
   * plain text: never a lookup key or doc id.
   */
  jobTitle: string | null;
  socCode: string | null;
  /** The SOC unit group's own title (`uk_job_groups.group_name`), set by the server with `socCode`. */
  matchedRole: string | null;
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
  createdAt: string;
  updatedAt: string;
};

/** The fields `PATCH /api/account` accepts; `null` clears one. */
export type ConsumerProfilePatch = {
  displayName?: string;
  salary?: number | null;
  jobTitle?: string | null;
  socCode?: string | null;
  /** Older key for the work region: a region's name or GSS code; towns are refused. */
  location?: string | null;
  workRegionGss?: string | null;
  homeRegionGss?: string | null;
  liveWhereYouWork?: boolean;
  studentLoan?: StudentLoanPlan | 'none' | null;
  pensionPct?: number | '' | null;
  pensionMethod?: PensionMethod | null;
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
  /** The search's UK region (EngineEconomics `regionGss`), pre-filling "Where you work". */
  workRegionGss?: string;
  salary?: number;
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

export const isValidSocCode = (value: unknown): value is string =>
  typeof value === 'string' && SOC_CODE_PATTERN.test(value);

/** A typed place or postcode, trimmed, ready for the server's UK lookup; null when it isn't one. */
export const normalizeLocationInput = (value: unknown): string | null => {
  if (typeof value !== 'string' || CONTROL.test(value)) {
    return null;
  }
  const text = value.trim().replace(/\s+/g, ' ');
  return text.length > 0 && text.length <= CONSUMER_LOCATION_MAX ? text : null;
};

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
 * A pension % ready to store: null for none (`null` or `''`), a finite 0 to 100 stored exactly as
 * entered (rounding is for display only), or undefined when invalid.
 */
export const normalizePensionPct = (value: unknown): number | null | undefined => {
  if (value === null || value === '') {
    return null;
  }
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0 || value > 100) {
    return undefined;
  }
  return value;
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
