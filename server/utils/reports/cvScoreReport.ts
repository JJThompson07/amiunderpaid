/**
 * The CV score report's pointer (openspec report-framework, design 1): one `reports/cv_score`
 * doc per account, pointing at the career profile version it shows. The score itself stays on
 * that version; nothing is copied here.
 */
import type { Firestore } from 'firebase-admin/firestore';
import { CV_SCORE_REPORT_ID, defaultReportSharing } from '../../../shared/utils/reports';
import type { ConsumerReport } from '../../../shared/utils/reports';
import { redactCredentials } from '../../../shared/utils/sanitize';
import { REPORTS_SUBCOLLECTION } from './links';

/** On the account: when the one-off backfill for a pre-5c score ran, and when the user deleted it. */
export const CV_SCORE_REPORT_BACKFILLED_AT = 'cvScoreReportBackfilledAt';
export const CV_SCORE_REPORT_DELETED_AT = 'cvScoreReportDeletedAt';

export const newCvScoreReport = (cvVersionNumber: number, at: string): ConsumerReport => ({
  id: CV_SCORE_REPORT_ID,
  toolId: 'cv_score',
  title: '',
  subtitle: null,
  isPaid: false,
  paidCredits: 0,
  paidDepth: null,
  maxRegenerations: 0,
  versionCount: 1,
  favouriteVersion: 1,
  cvVersionNumber,
  sharing: defaultReportSharing(),
  createdAt: at,
  updatedAt: at
});

/**
 * Point the CV score report at a newly scored version: made if it isn't there, and a deleted one
 * comes back (a new score is a new report to see). Clears the deleted marker. Never touches the
 * version or its score.
 */
export const syncCvScoreReport = async (
  db: Firestore,
  uid: string,
  cvVersionNumber: number,
  now: Date
): Promise<void> => {
  const account = db.collection('consumer_accounts').doc(uid);
  const ref = account.collection(REPORTS_SUBCOLLECTION).doc(CV_SCORE_REPORT_ID);
  const at = now.toISOString();
  await db.runTransaction(async (transaction) => {
    const [accountSnap, report] = await Promise.all([
      transaction.get(account),
      transaction.get(ref)
    ]);
    if (!accountSnap.exists) {
      return;
    }
    if (report.exists) {
      transaction.update(ref, { cvVersionNumber, updatedAt: at });
    } else {
      transaction.create(ref, newCvScoreReport(cvVersionNumber, at));
    }
    if (accountSnap.data()?.[CV_SCORE_REPORT_DELETED_AT]) {
      transaction.update(account, { [CV_SCORE_REPORT_DELETED_AT]: null });
    }
  });
};

/**
 * The sync after a score is written. A failure is logged, never thrown: the score is saved, and
 * listing reports points the report at the latest score again.
 */
export const syncCvScoreReportQuietly = async (
  db: Firestore,
  uid: string,
  cvVersionNumber: number,
  now: Date
): Promise<void> => {
  try {
    await syncCvScoreReport(db, uid, cvVersionNumber, now);
  } catch (error) {
    // eslint-disable-next-line no-console -- the score is saved; listing reports repairs the pointer
    console.error(
      'CV score report sync failed:',
      redactCredentials(error instanceof Error ? error.message : String(error))
    );
  }
};
