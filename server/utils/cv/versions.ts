/**
 * Confirmed career profile versions (openspec cv-confirm-form): numbered versions of the profile
 * the user confirmed on /account/profile, in the server-only
 * `consumer_accounts/{uid}/cv_versions/{version}` sub-collection. One chain per account, the last
 * 10 kept. Real employer names are kept as the user left them (Josh, 2026-12-20): the user can edit
 * or clear each one. Account deletion removes the sub-collection with the rest of the account
 * (`deleteConsumerAccount`'s `recursiveDelete`).
 *
 * The experience band is worked out here on every save, from SOC codes checked against
 * `uk_job_groups` and transfer factors read from `uk_soc_skills`; whatever band the page showed
 * is only a preview. Those reads all happen before the transaction, which only numbers, writes
 * and prunes, so a Firestore retry never repeats them.
 *
 * The CV score (openspec cv-score, design §1–§5) lives on each version too. Saving runs the
 * scoring read straight away, under the user's score lock; the monthly count goes up only in the
 * transaction that writes a score, so a failed read never uses a scored save. Only the latest
 * version keeps the full breakdown and its scoring read: the transaction that scores a newer one
 * trims every older one to its number. Listing never calls the AI: it only says when the page
 * should score the latest version in the background.
 */
import type {
  CollectionReference,
  DocumentReference,
  Firestore,
  QuerySnapshot,
  Transaction
} from 'firebase-admin/firestore';
import {
  CV_VERSION_MAX_DOC_BYTES,
  CV_VERSION_MAX_KEEP,
  CV_VERSION_SOURCES,
  cvVersionByteSize,
  normalizeConfirmedCvProfile
} from '../../../shared/utils/cvConfirm';
import type {
  ConfirmedCvProfile,
  CvScoreMeta,
  CvVersion,
  CvVersionListResponse,
  CvVersionSaveRequest,
  CvVersionSaveResponse,
  CvVersionSource
} from '../../../shared/utils/cvConfirm';
import {
  CV_NOT_RELEVANT_SECTIONS,
  CV_SCORE_MONTHLY_CAP,
  CV_SCORE_RETRY_COOLDOWN_MS,
  CV_SCORE_RULES_VERSION,
  cvScoreNextMonthStart,
  cvScoreUsageMonth,
  emptyCvScoreAnswers,
  fullCvScore,
  summarizeCvScore
} from '../../../shared/utils/cvScore';
import type {
  CvScoreAnswerRequest,
  CvScoreAnswers,
  CvScoreResult,
  CvScoreSkillsBasis,
  CvScoreStatus,
  CvScoreSummary
} from '../../../shared/utils/cvScore';
import type { CvScoringReadData, CvScoringSkill } from '../../../shared/utils/cvScoreRead';
import {
  calculateExperienceBand,
  EXPERIENCE_BANDS,
  type ExperienceBandResult
} from '../../../shared/utils/experienceBand';
import { isValidSocCode, placeCountryOf } from '../../../shared/utils/consumerAccount';
import type { ConsumerCountry } from '../../../shared/utils/consumerAccount';
import { MIN_TRANSFER } from '../../../shared/utils/skills';
import { redactCredentials } from '../../../shared/utils/sanitize';
import {
  CONSUMER_ACCOUNTS_COLLECTION,
  resolveJobGroup,
  scoreUsageOrNull
} from '../consumer/account';
import { useAdminFirestore } from '../firebase';
import { getTransferFactorForSocs } from '../skills';
import { cvError } from './errors';
import type { CvReadLock } from './readLock';
import { SAVED_CVS_COLLECTION } from './saved';
import { acquireCvScoreLock, releaseCvScoreLock } from './scoreLock';
import { applyScoreAnswer, recountScore, scoreProfile } from './scoreVersion';
import type { ScoringDeps, ScoringState } from './scoreVersion';
import { syncCvScoreReportQuietly } from '../reports/cvScoreReport';

export const CV_VERSIONS_COLLECTION = 'cv_versions';

type Store = { db?: Firestore };

/** The score lock, swapped in tests. */
export type ScoreLockDeps = {
  acquireLock?: (uid: string) => Promise<CvReadLock>;
  releaseLock?: (uid: string, lock: CvReadLock) => Promise<void>;
};

/** What the scoring flows take: the store, the clock, the lock and the scoring pipeline. */
export type ScoreOptions = Store & { now?: number; scoring?: ScoringDeps } & ScoreLockDeps;

export type SaveCvVersionOptions = ScoreOptions & {
  /** Swapped in tests; the real lookups otherwise. */
  resolveGroup?: (socCode: string) => Promise<string | null>;
  transferFactor?: (fromSoc: string, toSoc: string) => Promise<number>;
};

const accountRef = (db: Firestore, uid: string): DocumentReference =>
  db.collection(CONSUMER_ACCOUNTS_COLLECTION).doc(uid);

const versionsRef = (db: Firestore, uid: string): CollectionReference =>
  accountRef(db, uid).collection(CV_VERSIONS_COLLECTION);

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** The stored band, as the server wrote it; null when it's been damaged. */
const experienceOrNull = (value: unknown): ExperienceBandResult | null => {
  if (
    !isRecord(value) ||
    !(EXPERIENCE_BANDS as readonly unknown[]).includes(value.band) ||
    typeof value.effectiveYears !== 'number' ||
    !Array.isArray(value.roles)
  ) {
    return null;
  }
  return value as ExperienceBandResult;
};

/**
 * A stored profile read back: checked as strictly as on save, with each role's matched role (set by
 * the server from `uk_job_groups`) put back.
 */
const profileOrNull = (value: unknown): ConfirmedCvProfile | null => {
  const profile = normalizeConfirmedCvProfile(value);
  if (!profile || !isRecord(value) || !Array.isArray(value.roles)) {
    return null;
  }
  const stored = value.roles as unknown[];
  return {
    ...profile,
    roles: profile.roles.map((role, index) => {
      const matched = isRecord(stored[index]) ? stored[index].matchedRole : null;
      return {
        ...role,
        matchedRole: role.socCode && typeof matched === 'string' && matched ? matched : null
      };
    })
  };
};

const SCORE_STATUSES: readonly CvScoreStatus[] = [
  'scored',
  'cap_reached',
  'ai_unavailable',
  'consent_required'
];

const stringOrNull = (value: unknown): string | null => (typeof value === 'string' ? value : null);

/** A stored score: the full breakdown, only the number, or null when there's none or it's damaged. */
const scoreOrNull = (value: unknown): CvScoreResult | CvScoreSummary | null => {
  if (
    !isRecord(value) ||
    typeof value.total !== 'number' ||
    typeof value.rulesVersion !== 'number' ||
    typeof value.scoredAt !== 'string'
  ) {
    return null;
  }
  if (Array.isArray(value.areas)) {
    return value as CvScoreResult;
  }
  return { total: value.total, rulesVersion: value.rulesVersion, scoredAt: value.scoredAt };
};

const answersOf = (value: unknown): CvScoreAnswers => {
  const answers = emptyCvScoreAnswers();
  if (!isRecord(value)) {
    return answers;
  }
  const sections = Array.isArray(value.notRelevantSections) ? value.notRelevantSections : [];
  return {
    notRelevantSections: CV_NOT_RELEVANT_SECTIONS.filter((section) => sections.includes(section)),
    keepRoleOrder: value.keepRoleOrder === true,
    acceptedWords: Array.isArray(value.acceptedWords)
      ? value.acceptedWords.filter((word): word is string => typeof word === 'string')
      : answers.acceptedWords
  };
};

const readOrNull = (value: unknown, profile: ConfirmedCvProfile): CvScoringReadData | null =>
  isRecord(value) &&
  Array.isArray(value.skills) &&
  value.skills.length === profile.skills.length &&
  Array.isArray(value.unquantifiedOutcomes) &&
  Array.isArray(value.spellingGrammarFlags)
    ? (value as CvScoringReadData)
    : null;

const basisOrNull = (value: unknown): CvScoreSkillsBasis | null =>
  isRecord(value) &&
  (value.mode === 'soc_list' || value.mode === 'general') &&
  typeof value.targetCoreCount === 'number' &&
  isRecord(value.groups) &&
  Array.isArray(value.checklist)
    ? (value as CvScoreSkillsBasis)
    : null;

/** A version as stored: what the page sees, plus what only the server keeps. */
type StoredVersion = {
  version: CvVersion;
  scoringRead: CvScoringReadData | null;
  scoringBasis: CvScoreSkillsBasis | null;
  scoringHash: string | null;
  scoreAttemptAt: string | null;
};

/** A version document as stored, or null when it can't be read. */
const toStoredVersion = (data: unknown): StoredVersion | null => {
  if (!isRecord(data) || !Number.isInteger(data.version) || (data.version as number) < 1) {
    return null;
  }
  const profile = profileOrNull(data.profile);
  const experience = experienceOrNull(data.experience);
  if (!profile || !experience) {
    return null;
  }
  const source = (CV_VERSION_SOURCES as readonly unknown[]).includes(data.source)
    ? (data.source as CvVersionSource)
    : 'manual';
  const score = scoreOrNull(data.score);
  return {
    version: {
      version: data.version as number,
      source,
      sourceCvId: stringOrNull(data.sourceCvId),
      sourceCvName: stringOrNull(data.sourceCvName),
      profile,
      experience,
      skillsFallback: data.skillsFallback === true,
      createdAt: typeof data.createdAt === 'string' ? data.createdAt : '',
      score,
      // versions saved before 3b have no status: worked out for the latest in `presented`
      scoreStatus: (SCORE_STATUSES as readonly unknown[]).includes(data.scoreStatus)
        ? (data.scoreStatus as CvScoreStatus)
        : score
          ? 'scored'
          : null,
      scoreCapMonth: stringOrNull(data.scoreCapMonth),
      answers: answersOf(data.answers)
    },
    scoringRead: readOrNull(data.scoringRead, profile),
    scoringBasis: basisOrNull(data.scoringBasis),
    scoringHash: stringOrNull(data.scoringHash),
    scoreAttemptAt: stringOrNull(data.scoreAttemptAt)
  };
};

type Entry = { ref: DocumentReference; stored: StoredVersion | null; number: number };

const entriesOf = (docs: { id: string; ref: DocumentReference; data: () => unknown }[]): Entry[] =>
  docs
    .map((doc) => {
      const stored = toStoredVersion(doc.data());
      // a damaged doc still holds its number, so numbering and pruning stay right
      return { ref: doc.ref, stored, number: stored?.version.version ?? (Number(doc.id) || 0) };
    })
    .sort((a, b) => b.number - a.number);

type AccountState = {
  displayName: string | null;
  jobTitle: string | null;
  /** Where the account works: its roles are matched in this country's job groups. */
  country: ConsumerCountry;
  socCode: string | null;
  matchedRole: string | null;
  aiProfileConsentAt: string | null;
  scoreUsage: { month: string; count: number } | null;
};

const accountStateOf = (data: unknown): AccountState => {
  const value = isRecord(data) ? data : {};
  const country = placeCountryOf(stringOrNull(value.locationGss)) ?? 'uk';
  return {
    displayName: stringOrNull(value.displayName),
    jobTitle: stringOrNull(value.jobTitle),
    country,
    socCode: isValidSocCode(value.socCode, country) ? (value.socCode as string) : null,
    matchedRole: stringOrNull(value.matchedRole),
    aiProfileConsentAt: stringOrNull(value.aiProfileConsentAt),
    scoreUsage: scoreUsageOrNull(value.scoreUsage)
  };
};

/** Scored saves used this UTC month. */
const usedThisMonth = (account: AccountState, now: Date): number =>
  account.scoreUsage?.month === cvScoreUsageMonth(now) ? account.scoreUsage.count : 0;

/**
 * The versions as the page sees them, newest first. A latest version saved before 3b that was
 * never scored asks for consent (or is due a score once consent is given); older ones stay
 * "Not scored" and are never scored on their own.
 */
const presented = (entries: Entry[], account: AccountState): CvVersion[] =>
  entries
    .flatMap((entry) => (entry.stored ? [entry.stored.version] : []))
    .slice(0, CV_VERSION_MAX_KEEP)
    .map((version, index) =>
      index === 0 && version.scoreStatus === null
        ? {
            ...version,
            scoreStatus: account.aiProfileConsentAt ? 'ai_unavailable' : 'consent_required'
          }
        : version
    );

const latestOf = (entries: Entry[]): Entry | undefined => entries.find((entry) => entry.stored);

/**
 * Whether the page should score the latest version in the background: it was left unscored by
 * the cap in an earlier month, or by an AI outage more than 10 minutes ago, consent is given and
 * this month's cap isn't reached. Works this out only; calls nothing.
 */
const autoScoreDue = (entries: Entry[], account: AccountState, now: Date): boolean => {
  const latest = latestOf(entries)?.stored;
  if (
    !latest ||
    !account.aiProfileConsentAt ||
    usedThisMonth(account, now) >= CV_SCORE_MONTHLY_CAP
  ) {
    return false;
  }
  const status = presented([latestOf(entries)!], account)[0]!.scoreStatus;
  if (status === 'cap_reached') {
    return (latest.version.scoreCapMonth ?? '') < cvScoreUsageMonth(now);
  }
  if (status === 'ai_unavailable') {
    const attempted = latest.scoreAttemptAt ? Date.parse(latest.scoreAttemptAt) : Number.NaN;
    return !Number.isFinite(attempted) || now.getTime() - attempted >= CV_SCORE_RETRY_COOLDOWN_MS;
  }
  return false;
};

const metaOf = (
  entries: Entry[],
  account: AccountState,
  now: Date,
  rulesUpdated: boolean
): CvScoreMeta => {
  const state = scoringStateOf(latestOf(entries)?.stored ?? null);
  return {
    scoreUsage: {
      used: usedThisMonth(account, now),
      limit: CV_SCORE_MONTHLY_CAP,
      resetsAt: cvScoreNextMonthStart(now)
    },
    // offered only when the answer can be counted
    checklistCandidates: state && !state.checklistCompleted ? state.basis.checklist : [],
    rulesUpdated,
    autoScoreDue: autoScoreDue(entries, account, now),
    aiConsentGiven: account.aiProfileConsentAt !== null
  };
};

/** The scored latest version's state, or null when it can't be recounted. */
const scoringStateOf = (stored: StoredVersion | null): ScoringState | null => {
  const full = fullCvScore(stored?.version.score);
  if (
    !stored ||
    stored.version.scoreStatus !== 'scored' ||
    !full ||
    !stored.scoringRead ||
    !stored.scoringBasis
  ) {
    return null;
  }
  return {
    profile: stored.version.profile,
    experience: stored.version.experience,
    read: stored.scoringRead,
    basis: stored.scoringBasis,
    answers: stored.version.answers,
    checklistCompleted: full.checklistCompleted,
    scoredAt: full.scoredAt
  };
};

/**
 * The fields a recount writes back. An answer that changed the profile or the read (the checklist,
 * "Sort newest first") clears the hash: it described what the read was sent, and a later save
 * matching that must get a new read, not this changed one.
 */
const stateFields = (
  state: ScoringState,
  score: CvScoreResult,
  before: ScoringState = state
): Record<string, unknown> => ({
  profile: state.profile,
  experience: state.experience,
  scoringRead: state.read,
  answers: state.answers,
  score,
  ...(state.profile !== before.profile || state.read !== before.read ? { scoringHash: null } : {})
});

/** A score counted before 5c: its areas don't say what earned points (openspec report-framework). */
const lacksHighlights = (score: CvScoreResult): boolean =>
  score.areas.some((area) => area.highlights === undefined);

/**
 * Count the latest version again from its stored read: free, outside the monthly cap, no AI.
 * `rules` after a rules update (older versions keep their number and rules version); `highlights`
 * for a pre-5c score, which only gains its ✓ lines (same rules, so no "updated" banner). True when
 * it did.
 */
const recountLatest = async (
  db: Firestore,
  uid: string,
  now: Date,
  why: 'rules' | 'highlights'
): Promise<boolean> =>
  db.runTransaction(async (transaction) => {
    const entries = entriesOf((await transaction.get(versionsRef(db, uid))).docs);
    const latest = latestOf(entries);
    const state = scoringStateOf(latest?.stored ?? null);
    const full = fullCvScore(latest?.stored?.version.score);
    const due =
      full &&
      (why === 'rules'
        ? full.rulesVersion < CV_SCORE_RULES_VERSION
        : full.rulesVersion === CV_SCORE_RULES_VERSION && lacksHighlights(full));
    if (!latest || !state || !due) {
      return false;
    }
    transaction.update(latest.ref, { score: recountScore(state, now) });
    return true;
  });

/** The account's versions and scoring state as the page gets them. */
const responseOf = async (
  db: Firestore,
  uid: string,
  now: Date,
  rulesUpdated = false,
  // the versions already read, when nothing has written them since
  versionsRead?: QuerySnapshot
): Promise<CvVersionListResponse> => {
  const [account, snapshot] = await Promise.all([
    accountRef(db, uid).get(),
    versionsRead ?? versionsRef(db, uid).get()
  ]);
  const state = accountStateOf(account.data());
  const entries = entriesOf(snapshot.docs);
  return { versions: presented(entries, state), ...metaOf(entries, state, now, rulesUpdated) };
};

/**
 * The user's versions, newest first (at most the last 10), with the scoring state. Never calls the
 * AI or takes the lock; the only write is a free recount of the latest score after a rules update.
 */
export const listCvVersions = async (
  uid: string,
  { db = useAdminFirestore(), now = Date.now() }: Store & { now?: number } = {}
): Promise<CvVersionListResponse> => {
  const at = new Date(now);
  const snapshot = await versionsRef(db, uid).get();
  const latest = latestOf(entriesOf(snapshot.docs));
  const full = fullCvScore(latest?.stored?.version.score);
  const rulesUpdated =
    full !== null && full.rulesVersion < CV_SCORE_RULES_VERSION
      ? await recountLatest(db, uid, at, 'rules')
      : false;
  const highlighted =
    !rulesUpdated &&
    full !== null &&
    lacksHighlights(full) &&
    scoringStateOf(latest!.stored) !== null &&
    (await recountLatest(db, uid, at, 'highlights'));
  return responseOf(db, uid, at, rulesUpdated, rulesUpdated || highlighted ? undefined : snapshot);
};

/**
 * The latest full score and its version, read only (no recount, no write): what a signed-out
 * public report link shows (openspec report-framework). Null when no version holds one.
 */
export const readLatestCvScore = async (
  uid: string,
  { db = useAdminFirestore() }: Store = {}
): Promise<{ version: number; score: CvScoreResult } | null> => {
  const entries = entriesOf((await versionsRef(db, uid).get()).docs);
  for (const entry of entries) {
    const full = fullCvScore(entry.stored?.version.score);
    if (full) {
      return { version: entry.number, score: full };
    }
  }
  return null;
};

/**
 * The latest version's skills as the CV score's read matched them (openspec other-roles), or null
 * when the latest version isn't scored or its read is missing: no CV score to rank by.
 */
export const readLatestCvMatchedSkills = async (
  uid: string,
  { db = useAdminFirestore() }: Store = {}
): Promise<CvScoringSkill[] | null> => {
  const latest = latestOf(entriesOf((await versionsRef(db, uid).get()).docs))?.stored;
  if (latest?.version.scoreStatus !== 'scored' || !latest.scoringRead) {
    return null;
  }
  return latest.scoringRead.skills;
};

/**
 * The latest version's confirmed career profile, read only (no recount, no write, no AI), for the
 * path dive's plan (openspec paths-dive). Null when no version can be read. The caller checks the
 * account's `aiProfileConsentAt` before sending it to the AI.
 */
export const readLatestConfirmedProfile = async (
  uid: string,
  { db = useAdminFirestore() }: Store = {}
): Promise<ConfirmedCvProfile | null> =>
  latestOf(entriesOf((await versionsRef(db, uid).get()).docs))?.stored?.version.profile ?? null;

/**
 * Transfer factor from each other SOC code to the current one. A role in the current line of work
 * is counted at 1 by the band itself and never looked up. A failed read counts at the lowest
 * factor and says so, so the save still goes through.
 */
export const transferFactorsFor = async (
  currentSoc: string | null,
  socCodes: readonly string[],
  transferFactor: (fromSoc: string, toSoc: string) => Promise<number> = getTransferFactorForSocs
): Promise<{ factors: Record<string, number>; unavailable: boolean }> => {
  if (currentSoc === null) {
    return { factors: {}, unavailable: false };
  }
  const others = [...new Set(socCodes)].filter((soc) => soc !== currentSoc);
  let unavailable = false;
  const entries = await Promise.all(
    others.map(async (soc): Promise<[string, number]> => {
      try {
        return [soc, await transferFactor(soc, currentSoc)];
      } catch (error) {
        unavailable = true;
        // eslint-disable-next-line no-console -- the save still goes through; the log says why
        console.error(
          'Transfer factor lookup failed:',
          redactCredentials(error instanceof Error ? error.message : String(error))
        );
        return [soc, MIN_TRANSFER];
      }
    })
  );
  return { factors: Object.fromEntries(entries), unavailable };
};

/** The provisional fields a new version is written with, before its scoring read. */
const unscoredFields = (
  status: CvScoreStatus,
  now: Date
): Pick<CvVersion, 'score' | 'scoreStatus' | 'scoreCapMonth'> & Record<string, unknown> => ({
  score: null,
  scoreStatus: status,
  scoreCapMonth: status === 'cap_reached' ? cvScoreUsageMonth(now) : null,
  // a save that dies mid-read still gets scored later, once the cooldown has passed
  scoreAttemptAt: status === 'ai_unavailable' ? now.toISOString() : null,
  scoringRead: null,
  scoringBasis: null,
  scoringHash: null
});

/** Whether an error is one of ours (an h3 error with a status) rather than a raw failure. */
const isHttpError = (error: unknown): error is Error & { statusCode: number } =>
  error instanceof Error && typeof (error as { statusCode?: unknown }).statusCode === 'number';

const logScoringFailure = (error: unknown): void => {
  if (isHttpError(error)) {
    return;
  }
  // eslint-disable-next-line no-console -- the version still saves; the log says why it's unscored
  console.error(
    'CV scoring failed:',
    redactCredentials(error instanceof Error ? error.message : String(error))
  );
};

type ScoreOutcome = 'scored' | 'cap_reached' | 'missing';

/**
 * Write a score in one transaction: re-read the account's count and the versions; past the cap,
 * leave the version unscored (`cap_reached`) and count nothing; otherwise count one scored save,
 * write the score and trim every older version to its number. A version that's no longer the
 * latest keeps only its number.
 */
const commitScore = async (
  db: Firestore,
  uid: string,
  number: number,
  result: {
    score: CvScoreResult;
    read: CvScoringReadData;
    basis: CvScoreSkillsBasis;
    hash: string;
  },
  now: Date
): Promise<ScoreOutcome> =>
  db.runTransaction(async (transaction: Transaction) => {
    const account = await transaction.get(accountRef(db, uid));
    const entries = entriesOf((await transaction.get(versionsRef(db, uid))).docs);
    const target = entries.find((entry) => entry.number === number && entry.stored);
    if (!account.exists || !target) {
      return 'missing';
    }
    // another request scored it first (two instances, with the lock degraded to memory): keep its
    // score and count nothing more
    if (target.stored!.version.scoreStatus === 'scored') {
      return 'scored';
    }
    const month = cvScoreUsageMonth(now);
    const used = usedThisMonth(accountStateOf(account.data()), now);
    if (used >= CV_SCORE_MONTHLY_CAP) {
      transaction.update(target.ref, unscoredFields('cap_reached', now));
      return 'cap_reached';
    }
    transaction.update(accountRef(db, uid), { scoreUsage: { month, count: used + 1 } });
    const isLatest = latestOf(entries) === target;
    transaction.update(target.ref, {
      score: isLatest ? result.score : summarizeCvScore(result.score),
      scoreStatus: 'scored',
      scoreCapMonth: null,
      scoreAttemptAt: null,
      scoringRead: isLatest ? result.read : null,
      scoringBasis: isLatest ? result.basis : null,
      scoringHash: isLatest ? result.hash : null
    });
    for (const entry of entries) {
      if (
        entry.number < number &&
        entry.stored &&
        (fullCvScore(entry.stored.version.score) || entry.stored.scoringRead)
      ) {
        const score = entry.stored.version.score;
        transaction.update(entry.ref, {
          score: score ? summarizeCvScore(score) : null,
          scoringRead: null,
          scoringBasis: null,
          scoringHash: null
        });
      }
    }
    return 'scored';
  });

/** Mark a version's read as failed, unless another request has scored it meanwhile. */
const markUnavailable = async (
  db: Firestore,
  uid: string,
  number: number,
  now: Date
): Promise<void> =>
  db.runTransaction(async (transaction: Transaction) => {
    const ref = versionsRef(db, uid).doc(String(number));
    const snapshot = await transaction.get(ref);
    const stored = snapshot.exists ? toStoredVersion(snapshot.data()) : null;
    if (stored && stored.version.scoreStatus !== 'scored') {
      transaction.update(ref, unscoredFields('ai_unavailable', now));
    }
  });

/**
 * Run the scoring read for a version and write the result. A failed read (AI or skills data) marks
 * the version `ai_unavailable` with the attempt time and is returned, never thrown, so a save
 * still goes through.
 */
const scoreAndCommit = async (
  db: Firestore,
  uid: string,
  number: number,
  now: Date,
  scoring: ScoringDeps
): Promise<{ outcome: ScoreOutcome } | { error: unknown }> => {
  const [account, snapshot] = await Promise.all([
    accountRef(db, uid).get(),
    versionsRef(db, uid).get()
  ]);
  const state = accountStateOf(account.data());
  const entries = entriesOf(snapshot.docs);
  const target = entries.find((entry) => entry.number === number)?.stored;
  if (!target) {
    return { outcome: 'missing' };
  }
  // the last full score's read, reused when nothing it was sent has changed
  const previous = entries
    .map((entry) => entry.stored)
    .find((stored) => stored && stored.scoringRead && stored.scoringHash);
  let result;
  try {
    result = await scoreProfile(
      {
        profile: target.version.profile,
        experience: target.version.experience,
        account: state,
        displayName: state.displayName,
        answers: target.version.answers,
        previous: previous ? { hash: previous.scoringHash!, read: previous.scoringRead! } : null,
        now
      },
      scoring
    );
  } catch (error) {
    logScoringFailure(error);
    await markUnavailable(db, uid, number, now).catch(() => undefined);
    return { error };
  }
  return { outcome: await commitScore(db, uid, number, result, now) };
};

const withScoreLock = async <T>(
  uid: string,
  { acquireLock = acquireCvScoreLock, releaseLock = releaseCvScoreLock }: ScoreLockDeps,
  run: () => Promise<T>
): Promise<T> => {
  const lock = await acquireLock(uid);
  try {
    return await run();
  } finally {
    await releaseLock(uid, lock);
  }
};

const withVersion = (response: CvVersionListResponse, number: number): CvVersionSaveResponse => {
  const version = response.versions.find((item) => item.version === number);
  if (!version) {
    throw cvError('score-not-available');
  }
  return { version, ...response };
};

/**
 * Save a new version and score it. Everything is checked and worked out first: the account and any
 * source CV exist, every SOC code is a real group in the account's own country (`uk_job_groups` or `usa_job_groups`) (its title becomes the matched
 * role), the band is calculated from the server's own transfer factors, and a manual profile has
 * the career-profile AI consent. Then, under the user's score lock, one transaction numbers the
 * version, writes it unscored and deletes the oldest past the last 10, and the scoring read runs.
 * Past the monthly cap, or when the read fails, the version stays saved without a score.
 */
export const saveCvVersion = async (
  uid: string,
  request: CvVersionSaveRequest,
  {
    db = useAdminFirestore(),
    now = Date.now(),
    resolveGroup,
    transferFactor = getTransferFactorForSocs,
    scoring = {},
    ...lock
  }: SaveCvVersionOptions = {}
): Promise<CvVersionSaveResponse> => {
  const account = await accountRef(db, uid).get();
  if (!account.exists) {
    throw createError({ statusCode: 404, statusMessage: 'Account not found.' });
  }
  const accountState = accountStateOf(account.data());
  const fallbackSocCode = accountState.socCode;
  // an uploaded CV's read already had the AI consent; a manual profile asks for it once
  if (
    !accountState.aiProfileConsentAt &&
    request.source === 'manual' &&
    request.aiConsent !== true
  ) {
    throw cvError('ai-consent-required');
  }

  let sourceCvName: string | null = null;
  if (request.sourceCvId !== null) {
    const cv = await accountRef(db, uid)
      .collection(SAVED_CVS_COLLECTION)
      .doc(request.sourceCvId)
      .get();
    if (!cv.exists) {
      throw cvError('cv-not-found');
    }
    const name = cv.data()?.name;
    sourceCvName = typeof name === 'string' ? name : null;
  }

  const socCodes = [
    ...new Set(request.profile.roles.flatMap((role) => (role.socCode ? [role.socCode] : [])))
  ];
  // a US account's roles are US job groups, a UK account's UK ones (openspec us-accounts-profile)
  const resolve =
    resolveGroup ??
    ((socCode: string): Promise<string | null> =>
      resolveJobGroup(accountState.country, socCode, { db }));
  const groups = new Map(
    await Promise.all(socCodes.map(async (soc) => [soc, await resolve(soc)] as const))
  );
  if ([...groups.values()].some((group) => group === null)) {
    throw cvError('invalid-soc-code');
  }
  const profile: ConfirmedCvProfile = {
    ...request.profile,
    roles: request.profile.roles.map((role) => ({
      ...role,
      matchedRole: role.socCode ? (groups.get(role.socCode) ?? null) : null
    }))
  };

  const at = new Date(now);
  const bandInput = { roles: profile.roles, transferFactors: {}, fallbackSocCode };
  const { currentSoc } = calculateExperienceBand(bandInput, at);
  const { factors, unavailable } = await transferFactorsFor(currentSoc, socCodes, transferFactor);
  const experience = calculateExperienceBand({ ...bandInput, transferFactors: factors }, at);

  const draft = {
    source: request.source,
    sourceCvId: request.sourceCvId,
    sourceCvName,
    profile,
    experience,
    skillsFallback: unavailable,
    createdAt: at.toISOString()
  };
  if (
    cvVersionByteSize({
      version: Number.MAX_SAFE_INTEGER,
      ...draft,
      ...unscoredFields('scored', at)
    }) > CV_VERSION_MAX_DOC_BYTES
  ) {
    throw cvError('cv-profile-too-large');
  }

  return withScoreLock(uid, lock, async () => {
    const collection = versionsRef(db, uid);
    const saved = await db.runTransaction(async (transaction) => {
      // the account's own doc, read again here so a version is never written under an account
      // deleted since the checks above
      const fresh = await transaction.get(accountRef(db, uid));
      if (!fresh.exists) {
        throw createError({ statusCode: 404, statusMessage: 'Account not found.' });
      }
      const state = accountStateOf(fresh.data());
      const existing = entriesOf((await transaction.get(collection)).docs);
      const next = (existing[0]?.number ?? 0) + 1;
      const atCap = usedThisMonth(state, at) >= CV_SCORE_MONTHLY_CAP;
      transaction.create(collection.doc(String(next)), {
        version: next,
        ...draft,
        ...unscoredFields(atCap ? 'cap_reached' : 'ai_unavailable', at),
        // the user's answers carry on to the version they save next
        answers: latestOf(existing)?.stored?.version.answers ?? emptyCvScoreAnswers()
      });
      for (const entry of existing.slice(CV_VERSION_MAX_KEEP - 1)) {
        transaction.delete(entry.ref);
      }
      if (!state.aiProfileConsentAt) {
        transaction.update(accountRef(db, uid), { aiProfileConsentAt: at.toISOString() });
      }
      return { number: next, atCap };
    });
    if (!saved.atCap) {
      const result = await scoreAndCommit(db, uid, saved.number, at, scoring);
      if ('outcome' in result && result.outcome === 'scored') {
        await syncCvScoreReportQuietly(db, uid, saved.number, at);
      }
    }
    return withVersion(await responseOf(db, uid, at), saved.number);
  });
};

/**
 * Score the latest version now: "Try scoring again", the consent card on a version saved before
 * 3b, and the page's background scoring after a cap reset or an AI outage. Only the latest
 * version, and only one not already scored (that just answers with the current state). A failed
 * read answers its opaque 503 and uses no scored save; past the cap, a 429.
 */
export const scoreCvVersion = async (
  uid: string,
  number: number,
  { aiConsent = false }: { aiConsent?: boolean },
  { db = useAdminFirestore(), now = Date.now(), scoring = {}, ...lock }: ScoreOptions = {}
): Promise<CvVersionSaveResponse> => {
  const at = new Date(now);
  // everything is read under the lock: a second request that waited on the first then sees the
  // version already scored and the save already counted, so it never pays for a second read
  return withScoreLock(uid, lock, async () => {
    const [account, snapshot] = await Promise.all([
      accountRef(db, uid).get(),
      versionsRef(db, uid).get()
    ]);
    if (!account.exists) {
      throw createError({ statusCode: 404, statusMessage: 'Account not found.' });
    }
    const state = accountStateOf(account.data());
    const latest = latestOf(entriesOf(snapshot.docs));
    if (!latest || latest.number !== number) {
      throw cvError('score-not-available');
    }
    if (latest.stored!.version.scoreStatus === 'scored') {
      return withVersion(await responseOf(db, uid, at), number);
    }
    if (!state.aiProfileConsentAt && !aiConsent) {
      throw cvError('ai-consent-required');
    }
    if (!state.aiProfileConsentAt) {
      await accountRef(db, uid).update({ aiProfileConsentAt: at.toISOString() });
    }
    if (usedThisMonth(state, at) >= CV_SCORE_MONTHLY_CAP) {
      await latest.ref.update(unscoredFields('cap_reached', at));
      throw cvError('score-cap-reached');
    }
    const result = await scoreAndCommit(db, uid, number, at, scoring);
    if ('error' in result) {
      throw isHttpError(result.error) ? result.error : cvError('ai-unavailable');
    }
    if (result.outcome === 'cap_reached') {
      throw cvError('score-cap-reached');
    }
    if (result.outcome === 'scored') {
      await syncCvScoreReportQuietly(db, uid, number, at);
    }
    return withVersion(await responseOf(db, uid, at), number);
  });
};

/**
 * An in-place answer on the latest scored version ("No, not relevant", "Sort newest first", "Keep
 * my order", "This is correct", the skills checklist): applied and counted again by our rules in
 * one transaction. No AI call and no scored save. Anything but a scored latest version is a 409.
 */
export const answerCvScore = async (
  uid: string,
  number: number,
  answer: CvScoreAnswerRequest,
  { db = useAdminFirestore(), now = Date.now() }: Store & { now?: number } = {}
): Promise<CvVersionSaveResponse> => {
  const at = new Date(now);
  await db.runTransaction(async (transaction) => {
    const entries = entriesOf((await transaction.get(versionsRef(db, uid))).docs);
    const latest = latestOf(entries);
    const state = scoringStateOf(latest?.stored ?? null);
    if (!latest || latest.number !== number || !state) {
      throw cvError('score-not-available');
    }
    const next = applyScoreAnswer(state, answer, at);
    transaction.update(latest.ref, stateFields(next, recountScore(next, at), state));
  });
  await syncCvScoreReportQuietly(db, uid, number, at);
  return withVersion(await responseOf(db, uid, at), number);
};
