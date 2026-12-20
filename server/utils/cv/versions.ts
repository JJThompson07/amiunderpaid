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
 */
import type { CollectionReference, DocumentReference, Firestore } from 'firebase-admin/firestore';
import {
  CV_VERSION_MAX_DOC_BYTES,
  CV_VERSION_MAX_KEEP,
  CV_VERSION_SOURCES,
  cvVersionByteSize,
  normalizeConfirmedCvProfile
} from '../../../shared/utils/cvConfirm';
import type {
  ConfirmedCvProfile,
  CvVersion,
  CvVersionSaveRequest,
  CvVersionSaveResponse,
  CvVersionSource
} from '../../../shared/utils/cvConfirm';
import {
  calculateExperienceBand,
  EXPERIENCE_BANDS,
  type ExperienceBandResult
} from '../../../shared/utils/experienceBand';
import { isValidSocCode } from '../../../shared/utils/consumerAccount';
import { MIN_TRANSFER } from '../../../shared/utils/skills';
import { redactCredentials } from '../../../shared/utils/sanitize';
import { CONSUMER_ACCOUNTS_COLLECTION, resolveUkJobGroup } from '../consumer/account';
import { useAdminFirestore } from '../firebase';
import { getTransferFactorForSocs } from '../skills';
import { cvError } from './errors';
import { SAVED_CVS_COLLECTION } from './saved';

export const CV_VERSIONS_COLLECTION = 'cv_versions';

type Store = { db?: Firestore };

export type SaveCvVersionOptions = Store & {
  now?: number;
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

/** A version document as the page sees it, or null when it can't be read. */
const toCvVersion = (data: unknown): CvVersion | null => {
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
  return {
    version: data.version as number,
    source,
    sourceCvId: typeof data.sourceCvId === 'string' ? data.sourceCvId : null,
    sourceCvName: typeof data.sourceCvName === 'string' ? data.sourceCvName : null,
    profile,
    experience,
    skillsFallback: data.skillsFallback === true,
    createdAt: typeof data.createdAt === 'string' ? data.createdAt : ''
  };
};

type Entry = { ref: DocumentReference; version: CvVersion | null; number: number };

const entriesOf = (docs: { id: string; ref: DocumentReference; data: () => unknown }[]): Entry[] =>
  docs
    .map((doc) => {
      const version = toCvVersion(doc.data());
      // a damaged doc still holds its number, so numbering and pruning stay right
      return { ref: doc.ref, version, number: version?.version ?? (Number(doc.id) || 0) };
    })
    .sort((a, b) => b.number - a.number);

/** The user's versions, newest first, at most the last 10. */
export const listCvVersions = async (
  uid: string,
  { db = useAdminFirestore() }: Store = {}
): Promise<CvVersion[]> => {
  const snapshot = await versionsRef(db, uid).get();
  return entriesOf(snapshot.docs)
    .flatMap((entry) => (entry.version ? [entry.version] : []))
    .slice(0, CV_VERSION_MAX_KEEP);
};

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

/**
 * Save a new version. Everything is checked and worked out first: the account and any source CV
 * exist, every SOC code is a real `uk_job_groups` group (its title becomes the matched role), and
 * the band is calculated from the server's own transfer factors. Then one transaction numbers the
 * version, writes it and deletes the oldest past the last 10.
 */
export const saveCvVersion = async (
  uid: string,
  request: CvVersionSaveRequest,
  {
    db = useAdminFirestore(),
    now = Date.now(),
    resolveGroup = (socCode: string): Promise<string | null> => resolveUkJobGroup(socCode, { db }),
    transferFactor = getTransferFactorForSocs
  }: SaveCvVersionOptions = {}
): Promise<CvVersionSaveResponse> => {
  const account = await accountRef(db, uid).get();
  if (!account.exists) {
    throw createError({ statusCode: 404, statusMessage: 'Account not found.' });
  }
  const profileSoc = account.data()?.socCode;
  const fallbackSocCode = isValidSocCode(profileSoc) ? profileSoc : null;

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
  const groups = new Map(
    await Promise.all(socCodes.map(async (soc) => [soc, await resolveGroup(soc)] as const))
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

  const draft: Omit<CvVersion, 'version'> = {
    source: request.source,
    sourceCvId: request.sourceCvId,
    sourceCvName,
    profile,
    experience,
    skillsFallback: unavailable,
    createdAt: at.toISOString()
  };
  if (
    cvVersionByteSize({ version: Number.MAX_SAFE_INTEGER, ...draft }) > CV_VERSION_MAX_DOC_BYTES
  ) {
    throw cvError('cv-profile-too-large');
  }

  const collection = versionsRef(db, uid);
  return db.runTransaction(async (transaction) => {
    // the account's own doc, read again here so a version is never written under an account
    // deleted since the checks above
    if (!(await transaction.get(accountRef(db, uid))).exists) {
      throw createError({ statusCode: 404, statusMessage: 'Account not found.' });
    }
    const existing = entriesOf((await transaction.get(collection)).docs);
    const next = (existing[0]?.number ?? 0) + 1;
    const version: CvVersion = { version: next, ...draft };
    transaction.create(collection.doc(String(next)), version);
    const kept = existing.slice(0, CV_VERSION_MAX_KEEP - 1);
    for (const entry of existing.slice(CV_VERSION_MAX_KEEP - 1)) {
      transaction.delete(entry.ref);
    }
    return {
      version,
      versions: [version, ...kept.flatMap((entry) => (entry.version ? [entry.version] : []))]
    };
  });
};
