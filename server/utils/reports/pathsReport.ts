/**
 * The Define Your Path report's pointer (openspec paths-gaps-and-report), beside the CV score's in
 * cvScoreReport.ts: one `reports/path_{socCode}` doc per unlocked tree, pointing at
 * `path_unlocks/{socCode}`. The chosen and kept paths stay on the unlock; nothing is copied here.
 *
 * Made at the unlock (6d-2b decisions). A deleted report is marked on its unlock
 * (`reportDeletedAt`) so the one-off backfill doesn't make it again; a new chosen path brings it
 * back, as a new CV score brings the CV score report back.
 */
import type {
  DocumentReference,
  DocumentSnapshot,
  Firestore,
  Transaction
} from 'firebase-admin/firestore';
import { defaultReportSharing, pathsReportId } from '../../../shared/utils/reports';
import type { ConsumerReport } from '../../../shared/utils/reports';
import { CONSUMER_ACCOUNTS_COLLECTION } from '../consumer/account';
import { REPORTS_SUBCOLLECTION } from './links';

/** On the account: when the one-off backfill for trees unlocked before 6d-2b ran. */
export const PATH_REPORTS_BACKFILLED_AT = 'pathReportsBackfilledAt';
/** On `path_unlocks/{socCode}`: when the user deleted the tree's report. */
export const PATH_REPORT_DELETED_AT = 'reportDeletedAt';
/** The unlocks' subcollection (`consumer/paths.ts` owns the docs). */
export const PATH_UNLOCKS_SUBCOLLECTION = 'path_unlocks';

export const pathsReportRef = (db: Firestore, uid: string, socCode: string): DocumentReference =>
  db
    .collection(CONSUMER_ACCOUNTS_COLLECTION)
    .doc(uid)
    .collection(REPORTS_SUBCOLLECTION)
    .doc(pathsReportId(socCode));

export const pathUnlockRef = (db: Firestore, uid: string, socCode: string): DocumentReference =>
  db
    .collection(CONSUMER_ACCOUNTS_COLLECTION)
    .doc(uid)
    .collection(PATH_UNLOCKS_SUBCOLLECTION)
    .doc(socCode);

/** A new tree's report: free, one version, titled with the job group. */
export const newPathsReport = (socCode: string, title: string, at: string): ConsumerReport => ({
  id: pathsReportId(socCode),
  toolId: 'define_your_path',
  title,
  subtitle: null,
  isPaid: false,
  paidCredits: 0,
  paidDepth: null,
  maxRegenerations: 0,
  versionCount: 1,
  favouriteVersion: 1,
  cvVersionNumber: null,
  pathSocCode: socCode,
  sharing: defaultReportSharing(),
  createdAt: at,
  updatedAt: at
});

/**
 * Inside a transaction whose reads are done (`report` is the report doc as read there): moves an
 * existing report's date to `at`, so it rises to the top of Reports, or makes it when `create` is
 * set (an unlock, or a new chosen path). Returns whether it made one, so the caller clears the
 * unlock's `reportDeletedAt` with its own write.
 */
export const syncPathsReportInTx = (
  transaction: Transaction,
  report: DocumentSnapshot,
  input: { socCode: string; title: string; at: string; create: boolean }
): boolean => {
  if (report.exists) {
    transaction.update(report.ref, { updatedAt: input.at });
    return false;
  }
  if (!input.create) {
    return false;
  }
  transaction.create(report.ref, newPathsReport(input.socCode, input.title, input.at));
  return true;
};

/**
 * Makes the report of every tree unlocked before 6d-2b, once (as the CV score's backfill): a
 * transaction that skips a tree whose report exists or was deleted, and records the backfill on
 * the account so two list reads at once make each report once. `titleOf` names a tree's report.
 */
export const backfillPathsReports = async (
  db: Firestore,
  uid: string,
  at: string,
  titleOf: (socCode: string) => Promise<string>
): Promise<void> => {
  const account = db.collection(CONSUMER_ACCOUNTS_COLLECTION).doc(uid);
  const unlocks = await account.collection(PATH_UNLOCKS_SUBCOLLECTION).get();
  const socCodes = unlocks.docs
    .filter((doc) => !doc.data()[PATH_REPORT_DELETED_AT])
    .map((doc) => doc.id);
  // titles are looked up first: a transaction must do no slow reads it might repeat
  const titles = new Map(
    await Promise.all(socCodes.map(async (soc) => [soc, await titleOf(soc)] as const))
  );
  await db.runTransaction(async (transaction) => {
    const accountSnap = await transaction.get(account);
    if (!accountSnap.exists || accountSnap.data()?.[PATH_REPORTS_BACKFILLED_AT]) {
      return;
    }
    const reports = socCodes.length
      ? await transaction.getAll(...socCodes.map((soc) => pathsReportRef(db, uid, soc)))
      : [];
    reports.forEach((report, index) => {
      const soc = socCodes[index]!;
      if (!report.exists) {
        transaction.create(report.ref, newPathsReport(soc, titles.get(soc) ?? soc, at));
      }
    });
    transaction.update(account, { [PATH_REPORTS_BACKFILLED_AT]: at });
  });
};
