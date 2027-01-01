/**
 * Shared pieces of the consumer account endpoints under `/api/account/**` (openspec consumer-auth
 * D1, D8): the feature switch, Firebase ID-token verification (CODE_STANDARDS §7), per-IP limits,
 * and the server-only `consumer_accounts` collection. Mirrors `server/utils/api/developer.ts`.
 */
import type { H3Event } from 'h3';
import type { Auth } from 'firebase-admin/auth';
import type { Firestore } from 'firebase-admin/firestore';
import { getAuth } from 'firebase-admin/auth';
import { getClientIP } from '../clientIp';
import { checkRateLimit } from '../api/rateLimit';
import { useAdminFirestore } from '../firebase';
import { API_ACCOUNTS_COLLECTION } from '../api/plans';
import {
  defaultCurrencyForCountry,
  homeCountryOf,
  homeCurrencyOf,
  isConsumerCurrency,
  isValidSocCode,
  normalizeConsumerJobTitle,
  normalizeConsumerSalary,
  normalizeDisplayName,
  normalizePdfName,
  normalizePensionMethod,
  normalizePensionPct,
  normalizeRetirement401kPct,
  normalizeStudentLoan,
  normalizeUsFilingStatus,
  placeCountryOf,
  resolvePlaceByCode
} from '../../../shared/utils/consumerAccount';
import type {
  ConsumerAccountProfile,
  ConsumerCountry,
  ConsumerCurrency,
  ConsumerPlace,
  SalaryConversion
} from '../../../shared/utils/consumerAccount';
import { ukRegionByGss, ukRegionByName } from '../../../shared/utils/gbRegions';
import { usStateByCode, usStateByName } from '../../../shared/utils/usStates';
import { convertCurrency } from '../../../shared/utils/exchangeRate';
import { getLatestExchangeRate } from '../exchangeRates';
import { DEFAULT_REPORT_STYLE, isReportStyle } from '../../../shared/utils/reports';
import { deletePublicLinksOf } from '../reports/links';
import { isAiDepth } from '../../../shared/utils/cvRead';
import { redactCredentials } from '../../../shared/utils/sanitize';
import { consumerCreditsTaxActive, usAccountsActive } from '../../../shared/utils/usAccounts';
import { resolveUkLocation } from '../../../shared/utils/ukGeo';
import { readSalaryState, storedSalaryOf, writeSalaryEntries } from './salaryHistoryStore';
import { claimFromAccount, emailClaimRef, getEmailClaim } from './emailClaim';

// never `users` (admin roles) or `api_accounts` (developers): Platform decision 3
export const CONSUMER_ACCOUNTS_COLLECTION = 'consumer_accounts';

/** Per-IP limits per minute. */
export const CONSUMER_IP_LIMITS = {
  create: 10,
  read: 60,
  update: 20,
  verifyEmail: 10,
  resetPassword: 10,
  delete: 5,
  cvUpload: 10,
  cvConfirm: 20,
  cvRead: 10,
  // saved CVs (openspec saved-cvs)
  cvList: 60,
  cvSave: 20,
  cvUpdate: 30,
  cvDelete: 20,
  // confirmed career profile (openspec cv-confirm-form); the live band preview asks for factors
  // as the user edits, so it gets the same room as a read
  cvVersionList: 60,
  cvVersionSave: 20,
  skillsSuggest: 60,
  cvTransferFactors: 60,
  // CV score (openspec cv-score): a scoring read is billed; answers are free recounts
  cvScore: 10,
  cvScoreAnswer: 60,
  // the dashboard's pay card (openspec dashboard): official figures for the saved profile
  payRead: 60,
  // "How far your pay goes" (openspec money-and-place): official figures for the saved profile
  moneyAndPlaceRead: 60,
  // "Where your job goes furthest" (openspec regions-ranking): the same, across the GB regions
  regionsRankingRead: 60,
  // Other roles for you (openspec other-roles): the same, for the job's linked groups
  otherRolesRead: 60,
  // Define Your Path (openspec define-your-path): the same, for the stored routes, and the pay
  // for jobs that come into view (openspec paths-unlock)
  pathsRead: 60,
  // the 1-credit unlock spends a credit; saving the chosen path is a free write
  pathsUnlock: 10,
  pathsChosen: 30,
  // keeping or removing a kept path (openspec paths-gaps-and-report): a free write, like the above
  pathsKept: 30,
  // starting a path dive or a free rewrite (openspec paths-dive): an AI call, like a CV read
  pathsDive: 10,
  // the dive toast polls every 2.5 s while a plan is being written (about a minute or two)
  pathsDiveStatus: 120,
  // reading a plan, choosing its favourite version, or closing its toast
  pathsDiveRead: 60,
  // a detailed comparison summary (openspec paths-compare): an AI call, like a dive, and reading
  // one or choosing its favourite version
  pathsCompare: 10,
  pathsCompareRead: 60,
  // the profile form's conversion preview (openspec us-accounts-profile)
  exchangeRateRead: 60,
  // job adverts compared with the account (openspec jobs-and-salary-pages): once per /jobs or salary
  // page, again for "Try another figure"
  jobComparisons: 60,
  // salary history and the "Update your salary" nudge (openspec dashboard-history)
  salaryHistoryRead: 60,
  salaryHistoryWrite: 20,
  salaryNudgeDismiss: 20,
  // credits (openspec credits): the balance is read on most signed-in pages (the header pill)
  creditsRead: 60,
  creditsCheckout: 10,
  // reports (openspec report-framework); a public link is read signed out
  reportList: 60,
  reportUpdate: 30,
  reportDelete: 20,
  reportPdf: 20,
  publicReportRead: 60
} as const;

/** Per-user limits, on top of the per-IP ones: parsing a CV is the costliest consumer request. */
export const CONSUMER_USER_LIMITS = {
  cvUpload: { limit: 10, windowSeconds: 15 * 60 },
  // an AI read is billed; only the first is free until credits (5b) arrive
  cvRead: { limit: 5, windowSeconds: 15 * 60 },
  // saving anonymises the CV again on the server
  cvSave: { limit: 20, windowSeconds: 15 * 60 },
  // each save writes a version and may prune one: free, but not unlimited
  cvVersionSave: { limit: 30, windowSeconds: 15 * 60 },
  // "Try scoring again" and automatic scoring: each may be a billed read (the monthly cap of 20
  // scored saves is counted separately, in the scoring transaction)
  cvScore: { limit: 10, windowSeconds: 15 * 60 },
  // in-place answers recount with our rules only
  cvScoreAnswer: { limit: 60, windowSeconds: 15 * 60 },
  // each starts a Checkout Session (openspec credits)
  creditsCheckout: { limit: 10, windowSeconds: 15 * 60 },
  // each builds a PDF on the server (openspec report-framework)
  reportPdf: { limit: 30, windowSeconds: 15 * 60 },
  // each may spend a credit (openspec paths-unlock); a retry of a done unlock spends nothing
  pathsUnlock: { limit: 10, windowSeconds: 15 * 60 },
  // each calls the AI (openspec paths-dive); one runs at a time, so these are failed or quick ones
  pathsDive: { limit: 10, windowSeconds: 15 * 60 },
  // each calls the AI (openspec paths-compare), sharing the one job slot with the dive
  pathsCompare: { limit: 10, windowSeconds: 15 * 60 }
} as const;

/** How fresh a sign-in must be to delete the account: the password was re-entered just now. */
export const RECENT_AUTH_MAX_AGE_SECONDS = 300;

export type Consumer = {
  uid: string;
  emailVerified: boolean;
  email: string | null;
  /** When the user last entered their password (the token's `auth_time`, in seconds). */
  authTime: number | null;
};

/**
 * An opaque 404 while the consumer section is switched off. Every consumer endpoint calls this
 * first, so nothing touches Redis, Firebase or Resend while it's off.
 */
export const requireConsumerAccountsEnabled = (): void => {
  if (useRuntimeConfig().public.consumerAccountsEnabled !== true) {
    throw createError({ statusCode: 404, statusMessage: 'Not found.' });
  }
};

/**
 * An opaque 404 unless US accounts are on too (openspec us-accounts-profile): for endpoints that
 * exist only for US accounts. Call after requireConsumerAccountsEnabled.
 */
export const requireUsAccountsEnabled = (): void => {
  if (!usAccountsActive(useRuntimeConfig().public)) {
    throw createError({ statusCode: 404, statusMessage: 'Not found.' });
  }
};

/**
 * Whether US sales tax is switched on for credits (openspec us-credits): the one server read of
 * that switch. Off at launch, and only ever applied to purchases in dollars.
 */
export const isConsumerCreditsTaxEnabled = (): boolean =>
  consumerCreditsTaxActive(useRuntimeConfig().public);

/**
 * What new credit purchases are paid in (openspec us-credits): where the user lives, never the
 * site or the request; pounds while US accounts are off.
 */
export const creditsCurrencyOf = (
  profile: Pick<
    ConsumerAccountProfile,
    'country' | 'locationGss' | 'homeLocationGss' | 'liveWhereYouWork'
  >
): ConsumerCurrency =>
  usAccountsActive(useRuntimeConfig().public) ? homeCurrencyOf(profile) : 'GBP';

/** The signed-in user behind the request's Firebase ID token, or a 401. */
export const requireConsumer = async (event: H3Event): Promise<Consumer> => {
  const header = getRequestHeader(event, 'authorization');
  const token = header?.startsWith('Bearer ') ? header.slice('Bearer '.length).trim() : '';
  if (!token) {
    throw createError({ statusCode: 401, statusMessage: 'Sign in to continue.' });
  }
  try {
    const decoded = await getAuth().verifyIdToken(token);
    return {
      uid: decoded.uid,
      emailVerified: decoded.email_verified === true,
      email: typeof decoded.email === 'string' ? decoded.email : null,
      authTime: typeof decoded.auth_time === 'number' ? decoded.auth_time : null
    };
  } catch {
    // an expired or forged token; the reason stays server-side
    throw createError({ statusCode: 401, statusMessage: 'Sign in to continue.' });
  }
};

/**
 * The signed-in user, who entered their password in the last five minutes, or a 403 the page
 * answers by asking for the password again. Guards account deletion against a stolen session.
 */
export const requireRecentConsumer = async (
  event: H3Event,
  nowSeconds = Math.floor(Date.now() / 1000)
): Promise<Consumer> => {
  const consumer = await requireConsumer(event);
  if (consumer.authTime === null || nowSeconds - consumer.authTime > RECENT_AUTH_MAX_AGE_SECONDS) {
    throw createError({
      statusCode: 403,
      statusMessage: 'Please confirm your password to continue.',
      data: { reason: 'recent-auth-required' }
    });
  }
  return consumer;
};

/** Count one request from the caller's IP against `route`'s per-minute limit, or 429. */
export const limitConsumerByIp = async (
  event: H3Event,
  route: keyof typeof CONSUMER_IP_LIMITS,
  now = Date.now()
): Promise<void> => {
  const result = await checkRateLimit(
    `ip:consumer-${route}:${getClientIP(event)}`,
    CONSUMER_IP_LIMITS[route],
    60,
    { now }
  );
  if (!result.allowed) {
    setResponseHeader(event, 'Retry-After', result.retryAfter);
    throw createError({ statusCode: 429, statusMessage: 'Too many requests. Try again shortly.' });
  }
};

/** Count one request from a signed-in user against `route`'s per-user limit, or 429. */
export const limitConsumerByUser = async (
  event: H3Event,
  uid: string,
  route: keyof typeof CONSUMER_USER_LIMITS,
  now = Date.now()
): Promise<void> => {
  const { limit, windowSeconds } = CONSUMER_USER_LIMITS[route];
  const result = await checkRateLimit(`uid:consumer-${route}:${uid}`, limit, windowSeconds, {
    now
  });
  if (!result.allowed) {
    setResponseHeader(event, 'Retry-After', result.retryAfter);
    throw createError({ statusCode: 429, statusMessage: 'Too many requests. Try again shortly.' });
  }
};

/**
 * Define a consumer endpoint. Our own h3 errors pass through; anything unexpected (a store
 * outage, a bug) is logged with credentials redacted and answered with an opaque 503.
 */
export const defineConsumerHandler = <T>(
  handler: (event: H3Event) => Promise<T>
): ((event: H3Event) => Promise<T>) =>
  defineEventHandler(async (event) => {
    try {
      return await handler(event);
    } catch (error) {
      if (isError(error)) {
        throw error;
      }
      // eslint-disable-next-line no-console -- unexpected consumer-endpoint failures must show in the logs
      console.error(
        'Consumer endpoint failed:',
        redactCredentials(error instanceof Error ? error.message : String(error))
      );
      throw createError({
        statusCode: 503,
        statusMessage: 'Temporarily unavailable. Please retry shortly.'
      });
    }
  });

// added by openspec us-accounts-profile: an older document has none of them, and a new account
// writes them only when its pay is first saved
// and by us-take-home-living: the US take-home settings, written only when first saved
type UsAccountFields =
  | 'payCurrency'
  | 'paidSalary'
  | 'salaryConversion'
  | 'homeSocCode'
  | 'homeMatchedRole'
  | 'filingStatus'
  | 'retirement401kPct';
type StoredAccount = Omit<ConsumerAccountProfile, 'uid' | UsAccountFields> &
  Partial<Pick<ConsumerAccountProfile, UsAccountFields>>;

const stringOrNull = (value: unknown): string | null => (typeof value === 'string' ? value : null);

/** The CV score's monthly count (openspec cv-score), or null when unset or damaged. */
export const scoreUsageOrNull = (value: unknown): { month: string; count: number } | null => {
  if (typeof value !== 'object' || value === null) {
    return null;
  }
  const { month, count } = value as Record<string, unknown>;
  return typeof month === 'string' && /^\d{4}-\d{2}$/.test(month) && Number.isInteger(count)
    ? { month, count: Math.max(0, count as number) }
    : null;
};

// Before profile-matched-role, `jobTitle` held the group name and there was no `matchedRole`.
// Such a doc reads its stored name as both, with nothing rewritten (design 2: production had no
// consumer accounts when this shipped, so this only covers local and test data).
const readMatchedRole = (data: Partial<StoredAccount>): string | null => {
  if (data.matchedRole !== undefined) {
    return stringOrNull(data.matchedRole);
  }
  return stringOrNull(data.socCode) ? stringOrNull(data.jobTitle) : null;
};

/**
 * The stored work place as one of the 12 UK regions (openspec money-and-place, design 2), or one
 * of the 50 states and DC (openspec us-accounts-profile). Before 9a it could be a town, district,
 * county or postcode area: that reads as its region, with nothing rewritten until the next save.
 * A place spanning several regions ("United Kingdom") reads as none.
 */
export const resolveStoredWorkRegion = (
  location: unknown,
  locationGss: unknown
): { name: string | null; gss: string | null } => {
  const state = usStateByCode(stringOrNull(locationGss));
  if (state) {
    return { name: state.name, gss: state.code };
  }
  const region =
    ukRegionByGss(stringOrNull(locationGss)) ??
    ukRegionByGss(resolveUkLocation(stringOrNull(location))?.regionGss ?? null);
  return region ? { name: region.name, gss: region.gss } : { name: null, gss: null };
};

const readHomePlace = (data: Partial<StoredAccount>): ConsumerPlace | null =>
  data.liveWhereYouWork === true
    ? null
    : resolvePlaceByCode(stringOrNull(data.homeLocationGss), { allowUs: true });

const readConversion = (value: unknown): SalaryConversion | null => {
  if (typeof value !== 'object' || value === null) {
    return null;
  }
  const { usdPerGbp, rateDate, calculatedAmount } = value as Record<string, unknown>;
  return typeof usdPerGbp === 'number' &&
    usdPerGbp > 0 &&
    typeof rateDate === 'string' &&
    typeof calculatedAmount === 'number'
    ? { usdPerGbp, rateDate, calculatedAmount }
    : null;
};

// a 1a profile has none of the 1b fields: they read as empty
// a 10a field missing from an older UK document reads as pounds, its salary as paid, and no
// second job group or conversion (openspec us-accounts-profile): nothing is rewritten
export const toProfile = (uid: string, data: Partial<StoredAccount>): ConsumerAccountProfile => {
  const work = resolveStoredWorkRegion(data.location, data.locationGss);
  const home = readHomePlace(data);
  const salary = typeof data.salary === 'number' ? data.salary : null;
  return {
    uid,
    displayName: stringOrNull(data.displayName),
    country: placeCountryOf(work.gss) ?? 'uk',
    salary,
    payCurrency: isConsumerCurrency(data.payCurrency) ? data.payCurrency : 'GBP',
    paidSalary: typeof data.paidSalary === 'number' ? data.paidSalary : salary,
    salaryConversion: readConversion(data.salaryConversion),
    jobTitle: stringOrNull(data.jobTitle),
    socCode: stringOrNull(data.socCode),
    matchedRole: readMatchedRole(data),
    homeSocCode: stringOrNull(data.homeSocCode),
    homeMatchedRole: stringOrNull(data.homeMatchedRole),
    location: work.name,
    locationGss: work.gss,
    homeLocation: home?.name ?? null,
    homeLocationGss: home?.gss ?? null,
    liveWhereYouWork: data.liveWhereYouWork === true,
    studentLoan: normalizeStudentLoan(data.studentLoan) ?? null,
    pensionPct: normalizePensionPct(data.pensionPct) ?? null,
    pensionMethod: normalizePensionMethod(data.pensionMethod) ?? null,
    // openspec us-take-home-living: older docs have neither, and read as unset without a write
    filingStatus: normalizeUsFilingStatus(data.filingStatus) ?? null,
    retirement401kPct: normalizeRetirement401kPct(data.retirement401kPct) ?? null,
    payDataConsent: data.payDataConsent === true,
    payDataConsentAt: stringOrNull(data.payDataConsentAt),
    freeCvReadUsedAt: stringOrNull(data.freeCvReadUsedAt),
    freeCvReadDepth: isAiDepth(data.freeCvReadDepth) ? data.freeCvReadDepth : null,
    defaultAiDepth: isAiDepth(data.defaultAiDepth) ? data.defaultAiDepth : null,
    pdfName: stringOrNull(data.pdfName),
    reportStyle: isReportStyle(data.reportStyle) ? data.reportStyle : DEFAULT_REPORT_STYLE,
    aiProfileConsentAt: stringOrNull(data.aiProfileConsentAt),
    scoreUsage: scoreUsageOrNull(data.scoreUsage),
    createdAt: data.createdAt ?? '',
    updatedAt: data.updatedAt ?? ''
  };
};

const EMPTY_PROFILE_FIELDS = {
  salary: null,
  jobTitle: null,
  socCode: null,
  matchedRole: null,
  location: null,
  locationGss: null,
  homeLocation: null,
  homeLocationGss: null,
  liveWhereYouWork: false,
  studentLoan: null,
  pensionPct: null,
  pensionMethod: null,
  payDataConsent: false,
  payDataConsentAt: null,
  freeCvReadUsedAt: null,
  freeCvReadDepth: null,
  defaultAiDepth: null,
  pdfName: null,
  reportStyle: DEFAULT_REPORT_STYLE,
  aiProfileConsentAt: null,
  scoreUsage: null
} as const;

type Store = { db?: Firestore };

/**
 * Mark the free CV read used when this email used it on an account it has since deleted (openspec
 * credits, design §5): the record survives deletion, the account doesn't. Read only, nothing is
 * written.
 */
const withEmailClaim = async (
  profile: ConsumerAccountProfile,
  email: string | null | undefined,
  db: Firestore
): Promise<ConsumerAccountProfile> => {
  if (!email || profile.freeCvReadUsedAt !== null) {
    return profile;
  }
  const claim = await getEmailClaim(email, { db });
  return claim.freeCvReadUsed
    ? { ...profile, freeCvReadUsedAt: claim.freeCvReadUsedAt ?? profile.createdAt }
    : profile;
};

/**
 * The user's consumer profile, or null when they have none yet. With `email`, a free CV read this
 * email already used on a deleted account counts as used.
 */
export const getConsumerAccount = async (
  uid: string,
  { db = useAdminFirestore(), email }: Store & { email?: string | null } = {}
): Promise<ConsumerAccountProfile | null> => {
  const snapshot = await db.collection(CONSUMER_ACCOUNTS_COLLECTION).doc(uid).get();
  return snapshot.exists
    ? withEmailClaim(toProfile(uid, snapshot.data() as StoredAccount), email, db)
    : null;
};

// Firestore's gRPC status for a create() over an existing document
const ALREADY_EXISTS = 6;

/**
 * Create the user's consumer profile if they have none. Idempotent: an existing profile comes
 * back unchanged, so a retried sign-in never overwrites a saved display name.
 */
export const createConsumerAccount = async (
  uid: string,
  {
    displayName = null,
    db = useAdminFirestore(),
    now = Date.now(),
    email
  }: Store & { displayName?: string | null; now?: number; email?: string | null } = {}
): Promise<{ profile: ConsumerAccountProfile; created: boolean }> => {
  const at = new Date(now).toISOString();
  // an email that used its free read on a deleted account starts with it used (openspec credits)
  const claim = email ? await getEmailClaim(email, { db }) : null;
  const fresh: StoredAccount = {
    displayName,
    country: 'uk',
    ...EMPTY_PROFILE_FIELDS,
    ...(claim?.freeCvReadUsed ? { freeCvReadUsedAt: claim.freeCvReadUsedAt ?? at } : {}),
    createdAt: at,
    updatedAt: at
  };
  try {
    await db.collection(CONSUMER_ACCOUNTS_COLLECTION).doc(uid).create(fresh);
    return { profile: toProfile(uid, fresh), created: true };
  } catch (error) {
    if ((error as { code?: unknown } | null)?.code !== ALREADY_EXISTS) {
      throw error;
    }
    const existing = await getConsumerAccount(uid, { db, email });
    // it existed a moment ago; only a concurrent deletion could empty it
    return { profile: existing ?? toProfile(uid, fresh), created: false };
  }
};

const UK_JOB_GROUPS_COLLECTION = 'uk_job_groups';
const USA_JOB_GROUPS_COLLECTION = 'usa_job_groups';
// never `matchedRole`, `homeMatchedRole` or `country`: the server sets them
const PROFILE_FIELDS = new Set([
  'displayName',
  'salary',
  'jobTitle',
  'socCode',
  // openspec us-accounts-profile
  'homeSocCode',
  'payCurrency',
  'paidSalary',
  'location',
  // openspec money-and-place
  'workRegionGss',
  'homeRegionGss',
  'liveWhereYouWork',
  'studentLoan',
  'pensionPct',
  'pensionMethod',
  // openspec us-take-home-living
  'filingStatus',
  'retirement401kPct',
  'payDataConsent',
  'defaultAiDepth',
  // openspec report-framework
  'pdfName',
  'reportStyle'
]);

/**
 * The UK SOC unit group's own title from `uk_job_groups`, or null when the code isn't a real
 * group. The one place a matched role is looked up: the profile and the confirmed career profile
 * (openspec cv-confirm-form) both use it, and neither trusts a group name the page sends.
 */
export const resolveJobGroup = async (
  country: ConsumerCountry,
  socCode: unknown,
  { db = useAdminFirestore() }: { db?: Firestore } = {}
): Promise<string | null> => {
  if (!isValidSocCode(socCode, country)) {
    return null;
  }
  const collection = country === 'usa' ? USA_JOB_GROUPS_COLLECTION : UK_JOB_GROUPS_COLLECTION;
  const group = await db.collection(collection).doc(socCode).get();
  const groupName = group.exists ? group.data()?.group_name : undefined;
  return typeof groupName === 'string' && groupName.trim() ? groupName.trim() : null;
};

/** A UK SOC unit group's title (see resolveJobGroup). */
export const resolveUkJobGroup = (
  socCode: unknown,
  options: { db?: Firestore } = {}
): Promise<string | null> => resolveJobGroup('uk', socCode, options);

const invalid = (statusMessage: string, reason?: string): Error =>
  createError({ statusCode: 400, statusMessage, ...(reason ? { data: { reason } } : {}) });

/**
 * Check a partial profile update and work out what to store: the job title as typed (plain text,
 * never a lookup key), the SOC code's own title from `uk_job_groups` as the matched role, and the place's area name and GSS code (never the postcode typed). Throws a
 * 400 before anything is written when any field is wrong.
 */
const resolveProfileUpdate = async (
  body: unknown,
  existing: ConsumerAccountProfile,
  stored: Partial<StoredAccount>,
  db: Firestore,
  at: string
): Promise<Partial<StoredAccount>> => {
  const allowUs = usAccountsActive(useRuntimeConfig().public);
  if (typeof body !== 'object' || body === null || Array.isArray(body)) {
    throw invalid('Nothing to update.');
  }
  const input = body as Record<string, unknown>;
  const keys = Object.keys(input);
  // the country is derived from "Where you work", so it isn't accepted either
  if (keys.length === 0 || keys.some((key) => !PROFILE_FIELDS.has(key))) {
    throw invalid('Nothing to update.');
  }
  const changes: Partial<StoredAccount> = {};
  if ('displayName' in input) {
    const displayName = normalizeDisplayName(input.displayName);
    if (!displayName) {
      throw invalid('Enter a display name.');
    }
    changes.displayName = displayName;
  }
  if ('salary' in input) {
    const salary = input.salary === null ? null : normalizeConsumerSalary(input.salary);
    if (input.salary !== null && salary === null) {
      throw invalid('Enter a valid annual salary.');
    }
    changes.salary = salary;
  }
  if ('jobTitle' in input) {
    const jobTitle = input.jobTitle === null ? null : normalizeConsumerJobTitle(input.jobTitle);
    if (input.jobTitle !== null && jobTitle === null) {
      throw invalid('Enter your job title.', 'invalid-job-title');
    }
    changes.jobTitle = jobTitle;
  }
  // "Where you work" is one of the 12 regions, or with US accounts on one of the 50 states and
  // DC, by code or (the older `location` key) by name or code; a town, county, postcode or US
  // territory is refused (openspec money-and-place, us-accounts-profile)
  const workPlace = (key: 'location' | 'workRegionGss'): ConsumerPlace | null | undefined => {
    if (!(key in input)) {
      return undefined;
    }
    const value = input[key];
    if (value === null) {
      return null;
    }
    const place =
      resolvePlaceByCode(value, { allowUs }) ??
      (key === 'location' ? placeByName(value, allowUs) : null);
    if (!place) {
      throw invalid('Choose where you work.', 'invalid-location');
    }
    return place;
  };
  const byName = workPlace('location');
  const byCode = workPlace('workRegionGss');
  if (byName !== undefined && byCode !== undefined && byName?.gss !== byCode?.gss) {
    throw invalid('Choose where you work.', 'invalid-location');
  }
  const work = byCode !== undefined ? byCode : byName;
  if (work !== undefined) {
    changes.location = work?.name ?? null;
    changes.locationGss = work?.gss ?? null;
  }
  if ('liveWhereYouWork' in input && typeof input.liveWhereYouWork !== 'boolean') {
    throw invalid('Nothing to update.');
  }
  if ('homeRegionGss' in input) {
    const home =
      input.homeRegionGss === null ? null : resolvePlaceByCode(input.homeRegionGss, { allowUs });
    if (input.homeRegionGss !== null && !home) {
      throw invalid('Choose where you live.', 'invalid-home-location');
    }
    if (home && input.liveWhereYouWork === true) {
      throw invalid('Choose where you live.', 'invalid-home-location');
    }
    changes.homeLocation = home?.name ?? null;
    changes.homeLocationGss = home?.gss ?? null;
    if (home) {
      changes.liveWhereYouWork = false;
    }
  }
  if (typeof input.liveWhereYouWork === 'boolean') {
    changes.liveWhereYouWork = input.liveWhereYouWork;
    if (input.liveWhereYouWork) {
      changes.homeLocation = null;
      changes.homeLocationGss = null;
    }
  }

  // the country is where they work, and the home country where they live (where they work when
  // that's unset): both decide which job groups and currency apply (openspec us-accounts-profile)
  const placed = {
    country: placeCountryOf(
      'locationGss' in changes ? changes.locationGss : existing.locationGss
    ) as ConsumerCountry | null,
    locationGss: 'locationGss' in changes ? (changes.locationGss ?? null) : existing.locationGss,
    homeLocationGss:
      'homeLocationGss' in changes ? (changes.homeLocationGss ?? null) : existing.homeLocationGss,
    liveWhereYouWork: changes.liveWhereYouWork ?? existing.liveWhereYouWork
  };
  const workCountry: ConsumerCountry = placed.country ?? 'uk';
  const homeCountry = homeCountryOf({ ...placed, country: workCountry });
  if (workCountry !== existing.country) {
    changes.country = workCountry;
  }

  if ('socCode' in input) {
    if (input.socCode === null) {
      // clears the match only: the typed title stays unless it's cleared too
      changes.socCode = null;
      changes.matchedRole = null;
    } else {
      // a code from the other country's groups is refused, not looked up there
      const matchedRole = await resolveJobGroup(workCountry, input.socCode, { db });
      if (!matchedRole) {
        throw invalid('Choose a matched role.', 'invalid-soc-code');
      }
      changes.socCode = input.socCode as string;
      changes.matchedRole = matchedRole;
    }
  } else if (existing.socCode !== null && !isValidSocCode(existing.socCode, workCountry)) {
    // moving to another country: the old country's match no longer applies (the title stays)
    changes.socCode = null;
    changes.matchedRole = null;
  }

  // the same job in the home country's groups, kept only while home and work are in different
  // countries, so pay can be compared in both
  if (homeCountry === workCountry) {
    if (existing.homeSocCode !== null || existing.homeMatchedRole !== null) {
      changes.homeSocCode = null;
      changes.homeMatchedRole = null;
    }
  } else if ('homeSocCode' in input) {
    if (input.homeSocCode === null) {
      changes.homeSocCode = null;
      changes.homeMatchedRole = null;
    } else {
      const homeMatchedRole = await resolveJobGroup(homeCountry, input.homeSocCode, { db });
      if (!homeMatchedRole) {
        throw invalid('Choose a matched role.', 'invalid-home-soc-code');
      }
      changes.homeSocCode = input.homeSocCode as string;
      changes.homeMatchedRole = homeMatchedRole;
    }
  } else if (existing.homeSocCode !== null && !isValidSocCode(existing.homeSocCode, homeCountry)) {
    changes.homeSocCode = null;
    changes.homeMatchedRole = null;
  }
  if ('studentLoan' in input) {
    const plan = normalizeStudentLoan(input.studentLoan);
    if (plan === undefined) {
      throw invalid('Choose a student loan plan.', 'invalid-student-loan');
    }
    changes.studentLoan = plan;
  }
  if ('pensionPct' in input) {
    const pct = normalizePensionPct(input.pensionPct);
    if (pct === undefined) {
      throw invalid('Enter a pension between 0 and 100%.', 'invalid-pension-pct');
    }
    changes.pensionPct = pct;
  }
  if ('pensionMethod' in input) {
    const method = normalizePensionMethod(input.pensionMethod);
    if (method === undefined) {
      throw invalid('Choose how your pension is paid.', 'invalid-pension-method');
    }
    changes.pensionMethod = method;
  }
  // US take-home settings sit beside the UK ones (design Decision 5): neither set is touched when
  // the other changes or the user moves country. Refused while US accounts are off.
  if (('filingStatus' in input || 'retirement401kPct' in input) && !allowUs) {
    throw invalid('Nothing to update.');
  }
  if ('filingStatus' in input) {
    const status = normalizeUsFilingStatus(input.filingStatus);
    if (status === undefined) {
      throw invalid('Choose Single or Head of household.', 'invalid-filing-status');
    }
    changes.filingStatus = status;
  }
  if ('retirement401kPct' in input) {
    const pct = normalizeRetirement401kPct(input.retirement401kPct);
    if (pct === undefined) {
      throw invalid('Enter a 401(k) between 0 and 100%.', 'invalid-retirement-401k-pct');
    }
    changes.retirement401kPct = pct;
  }
  if ('payDataConsent' in input) {
    if (typeof input.payDataConsent !== 'boolean') {
      throw invalid('Nothing to update.');
    }
    // the time records when the choice changed; saving the same choice again keeps it
    if (input.payDataConsent !== existing.payDataConsent) {
      changes.payDataConsent = input.payDataConsent;
      changes.payDataConsentAt = at;
    }
  }
  if ('defaultAiDepth' in input) {
    // null is "Ask me each time" (spend-credits)
    if (input.defaultAiDepth !== null && !isAiDepth(input.defaultAiDepth)) {
      throw invalid('Choose an AI depth.', 'invalid-ai-depth');
    }
    changes.defaultAiDepth = input.defaultAiDepth;
  }
  if ('pdfName' in input) {
    // null (or a blank box) clears it: PDFs then use the display name
    const blank =
      input.pdfName === null || (typeof input.pdfName === 'string' && !input.pdfName.trim());
    const pdfName = blank ? null : normalizePdfName(input.pdfName);
    if (!blank && pdfName === null) {
      throw invalid('Enter the name for your PDFs.', 'invalid-pdf-name');
    }
    changes.pdfName = pdfName;
  }
  if ('reportStyle' in input) {
    if (!isReportStyle(input.reportStyle)) {
      throw invalid('Choose a report style.', 'invalid-report-style');
    }
    changes.reportStyle = input.reportStyle;
  }
  await resolvePayUpdate(input, existing, stored, changes, { allowUs, homeCountry });
  return changes;
};

// a change to any of these may change what's paid, in which currency, or the home currency
const PAY_KEYS = [
  'salary',
  'paidSalary',
  'payCurrency',
  'homeRegionGss',
  'liveWhereYouWork',
  'location',
  'workRegionGss'
];

/**
 * The pay fields of an update (openspec us-accounts-profile): `paidSalary` in `payCurrency` as
 * paid, and `salary` in the home currency as the user confirmed it. Paid in the home currency,
 * the two are the same (an older page sends `salary` alone, as before). Paid in another currency,
 * the server converts at today's ECB-derived rate as a starting value only, and a change that
 * could move the figure must carry the user's own `salary`, or nothing is saved: a converted,
 * pre-filled or advertised figure is never saved as what they earn.
 */
const resolvePayUpdate = async (
  input: Record<string, unknown>,
  existing: ConsumerAccountProfile,
  stored: Partial<StoredAccount>,
  changes: Partial<StoredAccount>,
  { allowUs, homeCountry }: { allowUs: boolean; homeCountry: ConsumerCountry }
): Promise<void> => {
  if ('payCurrency' in input) {
    // pounds only while US accounts are off
    if (!isConsumerCurrency(input.payCurrency) || (!allowUs && input.payCurrency !== 'GBP')) {
      throw invalid("Choose the currency you're paid in.", 'invalid-pay-currency');
    }
  }
  let paidInput: number | null | undefined;
  if ('paidSalary' in input) {
    paidInput = input.paidSalary === null ? null : normalizeConsumerSalary(input.paidSalary);
    if (input.paidSalary !== null && paidInput === null) {
      throw invalid('Enter a valid annual salary.');
    }
  }
  if (!PAY_KEYS.some((key) => key in input)) {
    return;
  }
  // a salary saved without a currency (pounds only, while US accounts were off) was pounds: it
  // keeps them, so a move abroad asks for the gross there instead of relabelling £ as $
  const storedCurrency = isConsumerCurrency(stored.payCurrency)
    ? stored.payCurrency
    : existing.salary !== null
      ? existing.payCurrency
      : null;
  const payCurrency: ConsumerCurrency =
    (input.payCurrency as ConsumerCurrency | undefined) ??
    storedCurrency ??
    // nothing chosen yet: where they live, as the profile form starts (Josh, 26 Dec 2026)
    defaultCurrencyForCountry(homeCountry);
  const homeCurrency = defaultCurrencyForCountry(homeCountry);
  const salaryInput = 'salary' in input ? (changes.salary ?? null) : undefined;

  let paid: number | null;
  let salary: number | null;
  let conversion: SalaryConversion | null;
  if (payCurrency === homeCurrency) {
    if (paidInput !== undefined && salaryInput !== undefined && paidInput !== salaryInput) {
      throw invalid('Enter a valid annual salary.');
    }
    // a saved salary in another currency needs its amount in this one: never relabel £ as $
    if (
      storedCurrency !== null &&
      payCurrency !== storedCurrency &&
      existing.paidSalary !== null &&
      paidInput === undefined &&
      salaryInput === undefined
    ) {
      throw invalid(`Confirm your gross pay in ${homeCurrency}.`, 'salary-confirmation-required');
    }
    paid = paidInput !== undefined ? paidInput : (salaryInput ?? existing.paidSalary);
    if (paidInput === undefined && salaryInput === null) {
      paid = null;
    }
    salary = paid;
    conversion = null;
  } else {
    paid = paidInput !== undefined ? paidInput : existing.paidSalary;
    const payMoved =
      paid !== existing.paidSalary ||
      payCurrency !== existing.payCurrency ||
      homeCurrency !== defaultCurrencyForCountry(homeCountryOf(existing));
    if (paid === null) {
      if (salaryInput !== undefined && salaryInput !== null) {
        throw invalid('Enter a valid annual salary.');
      }
      salary = null;
      conversion = null;
    } else if (
      // a move only matters when it changes the home currency (payMoved): within one country the
      // confirmed gross and its rate stand
      payMoved ||
      // the form resends the gross with every save: only a new figure is a new confirmation, so
      // an unrelated edit keeps the saved rate (and needs no rate today)
      (salaryInput !== undefined && salaryInput !== existing.salary) ||
      existing.salaryConversion === null
    ) {
      if (salaryInput === undefined) {
        throw invalid(`Confirm your gross pay in ${homeCurrency}.`, 'salary-confirmation-required');
      }
      if (salaryInput === null) {
        throw invalid('Enter a valid annual salary.');
      }
      const rate = await getLatestExchangeRate();
      conversion = {
        usdPerGbp: rate.usdPerGbp,
        rateDate: rate.date,
        calculatedAmount: Math.round(
          convertCurrency(paid, payCurrency, homeCurrency, rate.usdPerGbp)
        )
      };
      salary = salaryInput;
    } else {
      salary = existing.salary;
      conversion = existing.salaryConversion;
    }
  }

  if (salaryInput !== undefined || salary !== existing.salary) {
    changes.salary = salary;
  }
  // an account that has only ever been pounds keeps none of these: a read gives the same values
  if (storedCurrency === null && payCurrency === 'GBP' && conversion === null) {
    return;
  }
  changes.payCurrency = payCurrency;
  changes.paidSalary = paid;
  changes.salaryConversion = conversion;
};

/** A place by its display name: a UK region, or (with US accounts on) a state. */
const placeByName = (value: unknown, allowUs: boolean): ConsumerPlace | null => {
  if (typeof value !== 'string') {
    return null;
  }
  const region = ukRegionByName(value);
  if (region) {
    return { name: region.name, gss: region.gss, country: 'uk' };
  }
  const state = allowUs ? usStateByName(value) : null;
  return state ? { name: state.name, gss: state.code, country: 'usa' } : null;
};

/**
 * A history entry's currency fields: none for pounds paid and shown in pounds (as every entry was
 * before 10a), otherwise the currency, and when converted the confirmed home figure and the rate.
 */
export const historyCurrencyFields = (
  profile: ConsumerAccountProfile
): {
  currency?: ConsumerCurrency;
  homeAmount?: number;
  homeCurrency?: ConsumerCurrency;
  fxUsdPerGbp?: number;
  fxRateDate?: string;
} => {
  const homeCurrency = defaultCurrencyForCountry(homeCountryOf(profile));
  const conversion = profile.salaryConversion;
  if (profile.payCurrency !== homeCurrency && conversion && profile.salary !== null) {
    return {
      currency: profile.payCurrency,
      homeAmount: profile.salary,
      homeCurrency,
      fxUsdPerGbp: conversion.usdPerGbp,
      fxRateDate: conversion.rateDate
    };
  }
  return profile.payCurrency === 'GBP' ? {} : { currency: profile.payCurrency };
};

/**
 * Save a partial profile update (display name, salary, job title, matched role, location, pay-data consent, default AI depth), or 404
 * when the user has no consumer profile, or 400 when any field is wrong (nothing is saved then).
 */
export const updateConsumerProfile = async (
  uid: string,
  body: unknown,
  { db = useAdminFirestore(), now = Date.now() }: Store & { now?: number } = {}
): Promise<ConsumerAccountProfile> => {
  const ref = db.collection(CONSUMER_ACCOUNTS_COLLECTION).doc(uid);
  const snapshot = await ref.get();
  if (!snapshot.exists) {
    throw createError({ statusCode: 404, statusMessage: 'Account not found.' });
  }
  const stored = snapshot.data() as StoredAccount;
  const updatedAt = new Date(now).toISOString();
  const existing = toProfile(uid, stored);
  const changes = await resolveProfileUpdate(body, existing, stored, db, updatedAt);
  // an older account's town is saved as its region with the next change (openspec money-and-place)
  if (
    !('location' in changes) &&
    (stored.location !== existing.location || stored.locationGss !== existing.locationGss)
  ) {
    changes.location = existing.location;
    changes.locationGss = existing.locationGss;
  }
  const next = toProfile(uid, { ...stored, ...changes });
  if (typeof changes.salary !== 'number' && typeof changes.paidSalary !== 'number') {
    // no salary, or a cleared one: past entries stay, nothing is added
    await ref.update({ ...changes, updatedAt });
    return toProfile(uid, { ...stored, ...changes, updatedAt });
  }
  // a salary saved at onboarding or changed in settings becomes a dated history entry
  // (openspec dashboard-history), in the same transaction as the profile write. The entry is
  // what's paid, in its currency (openspec us-accounts-profile)
  const saved = await db.runTransaction(async (transaction) => {
    const state = await readSalaryState(transaction, ref);
    if (!state.exists) {
      throw createError({ statusCode: 404, statusMessage: 'Account not found.' });
    }
    const current = toProfile(uid, state.account as Partial<StoredAccount>);
    const paidNow = current.paidSalary ?? storedSalaryOf(state.account);
    // a new confirmed gross where they live is a change too: history entries carry it, and
    // progress and pay vs prices read it (a move to another currency isn't: nothing was paid anew)
    const changed =
      next.paidSalary !== paidNow ||
      next.payCurrency !== current.payCurrency ||
      (next.salary !== current.salary && homeCurrencyOf(next) === homeCurrencyOf(current));
    const entry =
      changed && next.paidSalary !== null
        ? {
            amount: next.paidSalary,
            source: paidNow === null ? ('onboarding' as const) : ('settings' as const),
            ...historyCurrencyFields(next)
          }
        : undefined;
    const { accountFields } = writeSalaryEntries(transaction, ref, state, {
      at: updatedAt,
      now: new Date(now),
      ...(entry ? { entry } : {})
    });
    const write = {
      ...changes,
      updatedAt,
      ...accountFields,
      ...(entry ? { salaryNudgeDismissed: null } : {})
    };
    transaction.update(ref, write);
    return { ...(state.account as Partial<StoredAccount>), ...changes, updatedAt };
  });
  return toProfile(uid, saved);
};

/**
 * Delete the user's consumer account (UK GDPR): the profile and everything under it (saved CVs and
 * their AI reads included), and the
 * Firebase login too unless BenchmarkMyRole or the admin area still needs it (Platform decision
 * 3). Whether to keep the login is decided before anything is deleted, so a failed read leaves
 * everything in place and the request can be retried.
 */
export const deleteConsumerAccount = async (
  uid: string,
  { db = useAdminFirestore(), auth = getAuth() }: Store & { auth?: Auth } = {}
): Promise<{ deleted: true; authDeleted: boolean }> => {
  const ref = db.collection(CONSUMER_ACCOUNTS_COLLECTION).doc(uid);
  const account = await ref.get();
  if (!account.exists) {
    // a developer or admin with no consumer profile can never reach the login deletion below
    throw createError({ statusCode: 404, statusMessage: 'Account not found.' });
  }
  const [developer, user, login] = await Promise.all([
    db.collection(API_ACCOUNTS_COLLECTION).doc(uid).get(),
    db.collection('users').doc(uid).get(),
    auth.getUser(uid)
  ]);
  const keepLogin =
    developer.exists || user.data()?.role === 'admin' || login.customClaims?.admin === true;
  // The once-per-email record outlives the account (openspec credits). Written from the account
  // itself before anything is deleted, so an account from before 5a that used its free read is
  // covered too, and a failed write leaves the account in place for a retry.
  const claim = claimFromAccount(account.data() ?? {});
  if (login.email && Object.keys(claim).length > 0) {
    await emailClaimRef(db, login.email).set(claim, { merge: true });
  }
  // public report links live outside the account, so they go first (openspec report-framework)
  await deletePublicLinksOf(db, uid);
  await db.recursiveDelete(ref);
  if (keepLogin) {
    return { deleted: true, authDeleted: false };
  }
  await auth.deleteUser(uid);
  return { deleted: true, authDeleted: true };
};
