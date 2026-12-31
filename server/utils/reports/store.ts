/**
 * The consumer report store (openspec report-framework, design 1 and 5):
 * `consumer_accounts/{uid}/reports/{reportId}` (and `versions/{n}` for paid reports), plus the
 * signed-out lookup through `public_report_links`. All server-only.
 *
 * The CV score report holds no score of its own: it points at the career profile version it
 * shows, and every read resolves the score from `cv_versions`, so the report always shows the
 * latest score (a public link shared at 77 shows 82 once they improve; Josh, 23 Dec 2026).
 *
 * A Define Your Path report (openspec paths-gaps-and-report) holds nothing of its own either: it
 * points at the tree's unlock (`path_unlocks/{socCode}`), and every read resolves the chosen and
 * kept paths from there (server/utils/consumer/paths.ts).
 *
 * Paid reports (Phases 6–8) are modelled and tested here, but no endpoint creates one in 5c.
 */
import { randomBytes } from 'node:crypto';
import type { DocumentReference, Firestore } from 'firebase-admin/firestore';
import {
  CV_SCORE_REPORT_ID,
  cvScoreHeadline,
  defaultReportSharing,
  PAID_REPORT_MAX_REGENERATIONS,
  pathsReportSocCode,
  PUBLIC_REPORT_ID_PATTERN,
  REPORT_ID_PATTERN,
  REPORT_TOOL_IDS,
  sharingShowsPay,
  toPublicPathView,
  toPublicReportView
} from '../../../shared/utils/reports';
import type {
  ConsumerReport,
  CvScoreReportDetail,
  DefineYourPathReportDetail,
  PaidReportDetail,
  PublicReportView,
  ReportDetailResponse,
  ReportHeadline,
  ReportListItem,
  ReportPastScore,
  ReportSharing,
  ReportSharingPatch,
  ReportToolId,
  ReportVersion
} from '../../../shared/utils/reports';
import { fullCvScore } from '../../../shared/utils/cvScore';
import type { AiDepth } from '../../../shared/utils/cvRead';
import { defaultCurrencyForCountry } from '../../../shared/utils/consumerAccount';
import { CONSUMER_ACCOUNTS_COLLECTION, toProfile } from '../consumer/account';
import { getConsumerPathsReport, getPublicPathData, readPathUnlock } from '../consumer/paths';
import { getSocSkills } from '../skills';
import { useAdminFirestore } from '../firebase';
import { listCvVersions, readLatestCvScore } from '../cv/versions';
import {
  CV_SCORE_REPORT_BACKFILLED_AT,
  CV_SCORE_REPORT_DELETED_AT,
  newCvScoreReport
} from './cvScoreReport';
import { PUBLIC_REPORT_LINKS_COLLECTION, REPORTS_SUBCOLLECTION } from './links';
import {
  backfillPathsReports,
  newPathsReport,
  PATH_REPORT_DELETED_AT,
  PATH_REPORTS_BACKFILLED_AT,
  PATH_UNLOCKS_SUBCOLLECTION,
  pathUnlockRef
} from './pathsReport';
import type { PublicReportLink } from './links';

type Store = { db?: Firestore; now?: number };

const VERSIONS_SUBCOLLECTION = 'versions';

const accountRef = (db: Firestore, uid: string): DocumentReference =>
  db.collection(CONSUMER_ACCOUNTS_COLLECTION).doc(uid);

const reportRef = (db: Firestore, uid: string, reportId: string): DocumentReference =>
  accountRef(db, uid).collection(REPORTS_SUBCOLLECTION).doc(reportId);

const linkRef = (db: Firestore, publicId: string): DocumentReference =>
  db.collection(PUBLIC_REPORT_LINKS_COLLECTION).doc(publicId);

const notFound = (): Error => createError({ statusCode: 404, statusMessage: 'Report not found.' });

const invalid = (reason: string): Error =>
  createError({ statusCode: 400, statusMessage: 'Invalid report change.', data: { reason } });

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const stringOrNull = (value: unknown): string | null => (typeof value === 'string' ? value : null);

const positiveInt = (value: unknown, fallback: number): number =>
  Number.isInteger(value) && (value as number) >= 1 ? (value as number) : fallback;

const sharingOf = (value: unknown): ReportSharing => {
  const base = defaultReportSharing();
  if (!isRecord(value)) {
    return base;
  }
  return {
    enabled: value.enabled === true,
    publicId: stringOrNull(value.publicId),
    showName: value.showName === true,
    enabledAt: stringOrNull(value.enabledAt),
    version: Number.isInteger(value.version) ? (value.version as number) : null,
    ...(typeof value.showPay === 'boolean' && { showPay: value.showPay })
  };
};

/** A stored report read back, or null when it's damaged. */
export const toConsumerReport = (id: string, data: unknown): ConsumerReport | null => {
  if (!isRecord(data) || !(REPORT_TOOL_IDS as readonly unknown[]).includes(data.toolId)) {
    return null;
  }
  const isPaid = data.isPaid === true;
  return {
    id,
    toolId: data.toolId as ReportToolId,
    title: typeof data.title === 'string' ? data.title : '',
    subtitle: stringOrNull(data.subtitle),
    isPaid,
    paidCredits: typeof data.paidCredits === 'number' ? data.paidCredits : 0,
    paidDepth: (stringOrNull(data.paidDepth) as AiDepth | null) ?? null,
    maxRegenerations: isPaid ? PAID_REPORT_MAX_REGENERATIONS : 0,
    versionCount: positiveInt(data.versionCount, 1),
    favouriteVersion: positiveInt(data.favouriteVersion, 1),
    cvVersionNumber: Number.isInteger(data.cvVersionNumber)
      ? (data.cvVersionNumber as number)
      : null,
    ...(data.toolId === 'define_your_path' && { pathSocCode: stringOrNull(data.pathSocCode) }),
    sharing: sharingOf(data.sharing),
    createdAt: typeof data.createdAt === 'string' ? data.createdAt : '',
    updatedAt: typeof data.updatedAt === 'string' ? data.updatedAt : ''
  };
};

const headlineOf = (value: unknown): ReportHeadline | null =>
  isRecord(value) && typeof value.total === 'number' && Array.isArray(value.areas)
    ? (value as ReportHeadline)
    : null;

const toReportVersion = (data: unknown): ReportVersion | null => {
  if (!isRecord(data) || !Number.isInteger(data.version)) {
    return null;
  }
  const headline = headlineOf(data.headline);
  if (!headline) {
    return null;
  }
  return {
    version: data.version as number,
    depth: (stringOrNull(data.depth) as AiDepth | null) ?? null,
    creditsSpent: typeof data.creditsSpent === 'number' ? data.creditsSpent : 0,
    tone:
      data.tone === 'softer' || data.tone === 'recommended' || data.tone === 'bolder'
        ? data.tone
        : null,
    headline,
    payload: isRecord(data.payload) ? data.payload : {},
    createdAt: typeof data.createdAt === 'string' ? data.createdAt : ''
  };
};

const listItemOf = (
  report: ConsumerReport,
  total: number | null,
  keptCount?: number
): ReportListItem => ({
  id: report.id,
  toolId: report.toolId,
  title: report.title,
  isPaid: report.isPaid,
  paidCredits: report.paidCredits,
  paidDepth: report.paidDepth,
  versionCount: report.versionCount,
  favouriteVersion: report.favouriteVersion,
  total,
  shared: report.sharing.enabled && report.sharing.publicId !== null,
  ...(keptCount !== undefined && { keptCount }),
  createdAt: report.createdAt,
  updatedAt: report.updatedAt
});

/** A Define Your Path report's tree: its pointer, else the id's job code. */
const pathSocCodeOf = (report: ConsumerReport): string | null =>
  report.pathSocCode ?? pathsReportSocCode(report.id);

/** The job group's name for a backfilled report, or its code when its doc can't be read. */
const pathsReportTitle = async (socCode: string): Promise<string> =>
  (await getSocSkills(socCode).catch(() => null))?.title ?? socCode;

const readVersions = async (
  db: Firestore,
  uid: string,
  reportId: string
): Promise<ReportVersion[]> => {
  const snapshot = await reportRef(db, uid, reportId).collection(VERSIONS_SUBCOLLECTION).get();
  return snapshot.docs
    .flatMap((doc) => toReportVersion(doc.data()) ?? [])
    .sort((a, b) => a.version - b.version);
};

const time = (iso: string): number => Date.parse(iso) || 0;

/**
 * Make the CV score report for an account scored before 5c, once (design 1): a transaction that
 * creates it only when it's still missing and neither the backfill nor a delete is recorded, so
 * two list reads at once make one report.
 */
const backfillCvScoreReport = async (
  db: Firestore,
  uid: string,
  cvVersionNumber: number,
  at: string
): Promise<void> => {
  const ref = reportRef(db, uid, CV_SCORE_REPORT_ID);
  await db.runTransaction(async (transaction) => {
    const [account, report] = await Promise.all([
      transaction.get(accountRef(db, uid)),
      transaction.get(ref)
    ]);
    const data = account.data() ?? {};
    if (
      !account.exists ||
      report.exists ||
      data[CV_SCORE_REPORT_BACKFILLED_AT] ||
      data[CV_SCORE_REPORT_DELETED_AT]
    ) {
      return;
    }
    transaction.create(ref, newCvScoreReport(cvVersionNumber, at));
    transaction.update(accountRef(db, uid), { [CV_SCORE_REPORT_BACKFILLED_AT]: at });
  });
};

/**
 * The user's reports, newest first. Makes the CV score report for a pre-5c score once, and points
 * an existing one at the latest score if it fell behind (a failed sync after scoring).
 */
export const listConsumerReports = async (
  uid: string,
  { db = useAdminFirestore(), now = Date.now() }: Store = {}
): Promise<ReportListItem[]> => {
  const at = new Date(now).toISOString();
  const [account, firstSnapshot, latest, unlocks] = await Promise.all([
    accountRef(db, uid).get(),
    accountRef(db, uid).collection(REPORTS_SUBCOLLECTION).get(),
    readLatestCvScore(uid, { db }),
    accountRef(db, uid).collection(PATH_UNLOCKS_SUBCOLLECTION).get()
  ]);
  if (!account.exists) {
    throw createError({ statusCode: 404, statusMessage: 'Account not found.' });
  }
  let snapshot = firstSnapshot;
  // trees unlocked before 6d-2b get their report once (openspec paths-gaps-and-report)
  if (!account.data()?.[PATH_REPORTS_BACKFILLED_AT] && !unlocks.empty) {
    await backfillPathsReports(db, uid, at, pathsReportTitle);
    snapshot = await accountRef(db, uid).collection(REPORTS_SUBCOLLECTION).get();
  }
  const keptCounts = new Map(
    unlocks.docs.map((doc) => {
      const kept: unknown = doc.data().keptPaths;
      return [doc.id, Array.isArray(kept) ? kept.length : 0] as const;
    })
  );
  const reports = snapshot.docs.flatMap((doc) => toConsumerReport(doc.id, doc.data()) ?? []);
  let cvReport = reports.find((report) => report.id === CV_SCORE_REPORT_ID) ?? null;
  const accountData = account.data() ?? {};
  if (
    !cvReport &&
    latest &&
    !accountData[CV_SCORE_REPORT_BACKFILLED_AT] &&
    !accountData[CV_SCORE_REPORT_DELETED_AT]
  ) {
    await backfillCvScoreReport(db, uid, latest.version, at);
    const made = await reportRef(db, uid, CV_SCORE_REPORT_ID).get();
    cvReport = made.exists ? toConsumerReport(made.id, made.data()) : null;
    if (cvReport) {
      reports.push(cvReport);
    }
  } else if (cvReport && latest && cvReport.cvVersionNumber !== latest.version) {
    // the date moves with it, to when that score was made, as the sync after scoring would set
    const updatedAt = latest.score.scoredAt || at;
    await reportRef(db, uid, CV_SCORE_REPORT_ID).update({
      cvVersionNumber: latest.version,
      updatedAt
    });
    cvReport.cvVersionNumber = latest.version;
    cvReport.updatedAt = updatedAt;
  }
  const items = await Promise.all(
    reports.map(async (report): Promise<ReportListItem> => {
      if (report.toolId === 'define_your_path') {
        return listItemOf(report, null, keptCounts.get(pathSocCodeOf(report) ?? '') ?? 0);
      }
      if (!report.isPaid) {
        return listItemOf(
          report,
          report.id === CV_SCORE_REPORT_ID ? (latest?.score.total ?? null) : null
        );
      }
      const favourite = await reportRef(db, uid, report.id)
        .collection(VERSIONS_SUBCOLLECTION)
        .doc(String(report.favouriteVersion))
        .get();
      return listItemOf(report, toReportVersion(favourite.data())?.headline.total ?? null);
    })
  );
  // a CV score report with nothing scored to show isn't listed
  return (
    items
      .filter((item) => item.id !== CV_SCORE_REPORT_ID || item.total !== null)
      // newest first by the date each row shows: when its content last changed
      .sort((a, b) => time(b.updatedAt) - time(a.updatedAt) || a.id.localeCompare(b.id))
  );
};

/**
 * One report in full. The CV score report resolves the latest score from the career profile
 * versions (recounting a pre-5c score's ✓ lines first) and is made if it's missing: opening it is
 * asking for it, even after a delete.
 */
export const getConsumerReport = async (
  uid: string,
  reportId: string,
  { db = useAdminFirestore(), now = Date.now() }: Store = {}
): Promise<ReportDetailResponse> => {
  if (!REPORT_ID_PATTERN.test(reportId)) {
    throw notFound();
  }
  const account = await accountRef(db, uid).get();
  if (!account.exists) {
    throw notFound();
  }
  if (reportId === CV_SCORE_REPORT_ID) {
    return cvScoreDetail(db, uid, account.data() ?? {}, now);
  }
  const pathSocCode = pathsReportSocCode(reportId);
  if (pathSocCode) {
    return pathsDetail(db, uid, account.data() ?? {}, pathSocCode, now);
  }
  const snapshot = await reportRef(db, uid, reportId).get();
  const report = snapshot.exists ? toConsumerReport(reportId, snapshot.data()) : null;
  if (!report || !report.isPaid) {
    throw notFound();
  }
  const versions = await readVersions(db, uid, reportId);
  const favourite = versions.find((entry) => entry.version === report.favouriteVersion);
  const detail: PaidReportDetail = {
    kind: 'paid',
    report: listItemOf(report, favourite?.headline.total ?? null),
    sharing: report.sharing,
    versions,
    regenerationsLeft: Math.max(0, 1 + report.maxRegenerations - versions.length)
  };
  return detail;
};

const cvScoreDetail = async (
  db: Firestore,
  uid: string,
  account: Record<string, unknown>,
  now: number
): Promise<CvScoreReportDetail> => {
  const { versions } = await listCvVersions(uid, { db, now });
  const current = versions.find((entry) => fullCvScore(entry.score));
  if (!current) {
    throw notFound();
  }
  const score = fullCvScore(current.score)!;
  const ref = reportRef(db, uid, CV_SCORE_REPORT_ID);
  const at = new Date(now).toISOString();
  let snapshot = await ref.get();
  if (
    !snapshot.exists ||
    toConsumerReport(snapshot.id, snapshot.data())?.cvVersionNumber !== current.version
  ) {
    await db.runTransaction(async (transaction) => {
      const [fresh, accountSnap] = await Promise.all([
        transaction.get(ref),
        transaction.get(accountRef(db, uid))
      ]);
      if (fresh.exists) {
        // the date moves to the score's, as the list's catch-up and the sync after scoring set it
        transaction.update(ref, {
          cvVersionNumber: current.version,
          updatedAt: score.scoredAt || at
        });
      } else {
        transaction.create(ref, newCvScoreReport(current.version, at));
      }
      if (accountSnap.data()?.[CV_SCORE_REPORT_DELETED_AT]) {
        transaction.update(accountRef(db, uid), { [CV_SCORE_REPORT_DELETED_AT]: null });
      }
    });
    snapshot = await ref.get();
  }
  const report = toConsumerReport(snapshot.id, snapshot.data())!;
  const pastScores: ReportPastScore[] = versions
    .flatMap((entry) =>
      entry.score
        ? [{ version: entry.version, total: entry.score.total, scoredAt: entry.score.scoredAt }]
        : []
    )
    .filter((entry) => entry.version <= current.version)
    .sort((a, b) => a.version - b.version);
  return {
    kind: 'cv_score',
    report: listItemOf(report, score.total),
    sharing: report.sharing,
    version: current.version,
    score,
    band: score.band,
    jobTitle: stringOrNull(account.jobTitle),
    pastScores
  };
};

/**
 * A Define Your Path report, read live from its tree's unlock. Opening it is asking for it, as with
 * the CV score report: a missing pointer is made (clearing a delete mark) when the tree is
 * unlocked. A tree that isn't unlocked, or whose job can't be read, is a 404.
 */
const pathsDetail = async (
  db: Firestore,
  uid: string,
  accountData: Record<string, unknown>,
  socCode: string,
  now: number
): Promise<DefineYourPathReportDetail> => {
  const data = await getConsumerPathsReport(toProfile(uid, accountData), socCode, { db });
  if (!data) {
    throw notFound();
  }
  const ref = reportRef(db, uid, `path_${socCode}`);
  let snapshot = await ref.get();
  if (!snapshot.exists) {
    const at = new Date(now).toISOString();
    await db.runTransaction(async (transaction) => {
      const [fresh, unlock] = await Promise.all([
        transaction.get(ref),
        transaction.get(pathUnlockRef(db, uid, socCode))
      ]);
      if (fresh.exists || !unlock.exists) {
        return;
      }
      transaction.create(ref, newPathsReport(socCode, data.jobGroupTitle, at));
      if (unlock.data()?.[PATH_REPORT_DELETED_AT]) {
        transaction.update(unlock.ref, { [PATH_REPORT_DELETED_AT]: null });
      }
    });
    snapshot = await ref.get();
  }
  const report = snapshot.exists ? toConsumerReport(snapshot.id, snapshot.data()) : null;
  if (!report) {
    throw notFound();
  }
  return {
    kind: 'define_your_path',
    report: listItemOf(report, null, data.keptPaths.length),
    sharing: report.sharing,
    ...data
  };
};

const newPublicId = (): string => randomBytes(16).toString('base64url');

/**
 * Change a report's sharing: the public link on or off, "Show my name", the favourite version,
 * and which version a paid report's link shows. Turning the link on always makes a new id, and
 * turning it off deletes the old one at once, so an old link never comes back.
 */
export const updateConsumerReportSharing = async (
  uid: string,
  reportId: string,
  patch: ReportSharingPatch,
  {
    db = useAdminFirestore(),
    now = Date.now(),
    mintId = newPublicId
  }: Store & {
    mintId?: () => string;
  } = {}
): Promise<ReportSharing & { favouriteVersion: number }> => {
  if (!REPORT_ID_PATTERN.test(reportId)) {
    throw notFound();
  }
  const ref = reportRef(db, uid, reportId);
  const at = new Date(now).toISOString();
  return db.runTransaction(async (transaction) => {
    const snapshot = await transaction.get(ref);
    const report = snapshot.exists ? toConsumerReport(reportId, snapshot.data()) : null;
    if (!report) {
      throw notFound();
    }
    const inRange = (version: number): boolean => version >= 1 && version <= report.versionCount;
    if (patch.favouriteVersion !== undefined || patch.sharedVersion !== undefined) {
      if (!report.isPaid) {
        throw invalid('no-versions');
      }
      for (const version of [patch.favouriteVersion, patch.sharedVersion]) {
        if (version !== undefined && !inRange(version)) {
          throw invalid('invalid-version');
        }
      }
    }
    if (patch.showPay !== undefined && report.toolId !== 'define_your_path') {
      throw invalid('no-pay');
    }
    const sharing = { ...report.sharing };
    const favouriteVersion = patch.favouriteVersion ?? report.favouriteVersion;
    if (patch.showPay !== undefined) {
      sharing.showPay = patch.showPay;
    }
    if (patch.showName !== undefined) {
      sharing.showName = patch.showName;
    }
    // a paid report's version is kept even while the link is off, so the share panel can pick
    // the version first and turn the link on after
    if (patch.sharedVersion !== undefined) {
      sharing.version = patch.sharedVersion;
    }
    if (patch.publicEnabled === true && !sharing.enabled) {
      if (sharing.publicId) {
        transaction.delete(linkRef(db, sharing.publicId));
      }
      const publicId = mintId();
      const link: PublicReportLink = { uid, reportId, createdAt: at };
      transaction.create(linkRef(db, publicId), link);
      sharing.enabled = true;
      sharing.publicId = publicId;
      sharing.enabledAt = at;
      sharing.version = report.isPaid ? (sharing.version ?? favouriteVersion) : null;
    } else if (patch.publicEnabled === false && sharing.publicId) {
      transaction.delete(linkRef(db, sharing.publicId));
      sharing.enabled = false;
      sharing.publicId = null;
      sharing.enabledAt = null;
      sharing.version = null;
    } else if (patch.publicEnabled === false) {
      sharing.enabled = false;
      sharing.version = null;
    }
    // sharing and the favourite aren't new content: the date the list shows and sorts by stays
    transaction.update(ref, { sharing, favouriteVersion });
    return { ...sharing, favouriteVersion };
  });
};

/**
 * Delete a report, every version of it and its public link. Deleting the CV score report records
 * it on the account, so a list read doesn't make it again; the career profile versions and their
 * scores are never touched. Credits spent on a paid report don't come back.
 */
export const deleteConsumerReport = async (
  uid: string,
  reportId: string,
  { db = useAdminFirestore(), now = Date.now() }: Store = {}
): Promise<void> => {
  if (!REPORT_ID_PATTERN.test(reportId)) {
    throw notFound();
  }
  const ref = reportRef(db, uid, reportId);
  const snapshot = await ref.get();
  const report = snapshot.exists ? toConsumerReport(reportId, snapshot.data()) : null;
  if (!report) {
    throw notFound();
  }
  // the link first: a failure after it leaves a report that's simply no longer shared
  if (report.sharing.publicId) {
    await linkRef(db, report.sharing.publicId).delete();
  }
  await db.recursiveDelete(ref);
  if (reportId === CV_SCORE_REPORT_ID) {
    await accountRef(db, uid).update({
      [CV_SCORE_REPORT_DELETED_AT]: new Date(now).toISOString()
    });
  }
  // a Define Your Path report goes, but its tree stays unlocked with its chosen and kept paths;
  // the mark stops the backfill making the report again
  const pathSocCode = report.toolId === 'define_your_path' ? pathSocCodeOf(report) : null;
  if (pathSocCode && (await readPathUnlock(db, uid, pathSocCode))) {
    await pathUnlockRef(db, uid, pathSocCode).update({
      [PATH_REPORT_DELETED_AT]: new Date(now).toISOString()
    });
  }
};

/**
 * What a signed-out `/r/[id]` shows, or null for any link that isn't live (unknown, malformed,
 * turned off, report deleted): the caller answers all of these with the same 404. Reads only.
 */
export const resolvePublicReport = async (
  publicId: string,
  { db = useAdminFirestore() }: Pick<Store, 'db'> = {}
): Promise<PublicReportView | null> => {
  if (!PUBLIC_REPORT_ID_PATTERN.test(publicId)) {
    return null;
  }
  const link = await linkRef(db, publicId).get();
  const data = link.data();
  if (
    !link.exists ||
    !isRecord(data) ||
    typeof data.uid !== 'string' ||
    typeof data.reportId !== 'string'
  ) {
    return null;
  }
  const { uid, reportId } = data as PublicReportLink;
  const snapshot = await reportRef(db, uid, reportId).get();
  const report = snapshot.exists ? toConsumerReport(reportId, snapshot.data()) : null;
  if (!report || !report.sharing.enabled || report.sharing.publicId !== publicId) {
    return null;
  }
  // the account is read for the display name only, and only when they chose to show it
  const displayNameOf = async (): Promise<string | null> =>
    report.sharing.showName
      ? stringOrNull((await accountRef(db, uid).get()).data()?.displayName)
      : null;
  if (report.toolId === 'define_your_path') {
    const socCode = pathSocCodeOf(report);
    const path = socCode ? await getPublicPathData(uid, socCode, { db }) : null;
    if (!path) {
      return null;
    }
    return toPublicPathView({
      scoredAt: report.updatedAt,
      showName: report.sharing.showName,
      displayName: await displayNameOf(),
      showPay: sharingShowsPay(report.sharing),
      country: path.country,
      currency: defaultCurrencyForCountry(path.country),
      start: path.start,
      path: path.path,
      endNationalPay: path.endNationalPay
    });
  }
  let headline: ReportHeadline;
  let scoredAt: string;
  if (report.id === CV_SCORE_REPORT_ID) {
    // the latest score, whatever version the link was turned on at
    const latest = await readLatestCvScore(uid, { db });
    if (!latest) {
      return null;
    }
    headline = cvScoreHeadline(latest.score);
    scoredAt = latest.score.scoredAt;
  } else {
    const version = await reportRef(db, uid, reportId)
      .collection(VERSIONS_SUBCOLLECTION)
      .doc(String(report.sharing.version ?? report.favouriteVersion))
      .get();
    const stored = toReportVersion(version.data());
    if (!stored) {
      return null;
    }
    headline = stored.headline;
    scoredAt = stored.createdAt;
  }
  return toPublicReportView({
    toolId: report.toolId,
    scoredAt,
    showName: report.sharing.showName,
    displayName: await displayNameOf(),
    total: headline.total,
    areas: headline.areas
  });
};

// ---- Paid reports (Phases 6–8): modelled and tested here; no endpoint creates one in 5c ----

export type NewPaidReport = {
  toolId: Exclude<ReportToolId, 'cv_score'>;
  title: string;
  subtitle: string | null;
  depth: AiDepth;
  creditsSpent: number;
  tone?: ReportVersion['tone'];
  headline: ReportHeadline;
  payload: Record<string, unknown>;
};

/** Store a new paid report and its first version. */
export const createPaidReport = async (
  uid: string,
  input: NewPaidReport,
  { db = useAdminFirestore(), now = Date.now() }: Store = {}
): Promise<string> => {
  const at = new Date(now).toISOString();
  const ref = accountRef(db, uid).collection(REPORTS_SUBCOLLECTION).doc();
  const report: ConsumerReport = {
    id: ref.id,
    toolId: input.toolId,
    title: input.title,
    subtitle: input.subtitle,
    isPaid: true,
    paidCredits: input.creditsSpent,
    paidDepth: input.depth,
    maxRegenerations: PAID_REPORT_MAX_REGENERATIONS,
    versionCount: 1,
    favouriteVersion: 1,
    cvVersionNumber: null,
    sharing: defaultReportSharing(),
    createdAt: at,
    updatedAt: at
  };
  const version: ReportVersion = {
    version: 1,
    depth: input.depth,
    creditsSpent: input.creditsSpent,
    tone: input.tone ?? null,
    headline: input.headline,
    payload: input.payload,
    createdAt: at
  };
  const batch = db.batch();
  batch.create(ref, report);
  batch.create(ref.collection(VERSIONS_SUBCOLLECTION).doc('1'), version);
  await batch.commit();
  return ref.id;
};

/**
 * Add a regenerated version: at most two after the first. 409 once none are left. The new
 * version becomes the favourite only if the user later picks it.
 */
export const addReportVersion = async (
  uid: string,
  reportId: string,
  input: Omit<NewPaidReport, 'toolId' | 'title' | 'subtitle'>,
  { db = useAdminFirestore(), now = Date.now() }: Store = {}
): Promise<number> => {
  const ref = reportRef(db, uid, reportId);
  const at = new Date(now).toISOString();
  return db.runTransaction(async (transaction) => {
    const snapshot = await transaction.get(ref);
    const report = snapshot.exists ? toConsumerReport(reportId, snapshot.data()) : null;
    if (!report || !report.isPaid) {
      throw notFound();
    }
    if (report.versionCount >= 1 + report.maxRegenerations) {
      throw createError({
        statusCode: 409,
        statusMessage: 'No regenerations left.',
        data: { reason: 'no-regenerations-left' }
      });
    }
    const next = report.versionCount + 1;
    const version: ReportVersion = {
      version: next,
      depth: input.depth,
      creditsSpent: input.creditsSpent,
      tone: input.tone ?? null,
      headline: input.headline,
      payload: input.payload,
      createdAt: at
    };
    transaction.create(ref.collection(VERSIONS_SUBCOLLECTION).doc(String(next)), version);
    transaction.update(ref, { versionCount: next, updatedAt: at });
    return next;
  });
};

/** Make a version the favourite: used by default for the list, the PDF and a new public link. */
export const setFavouriteVersion = async (
  uid: string,
  reportId: string,
  version: number,
  options: Store = {}
): Promise<number> =>
  (await updateConsumerReportSharing(uid, reportId, { favouriteVersion: version }, options))
    .favouriteVersion;
