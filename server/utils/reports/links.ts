/**
 * Public report links (openspec report-framework): `public_report_links/{publicId}` maps a link
 * id to its owner and report, so a signed-out `/r/[id]` is one read with no collection-group
 * query. Server-only (`firestore.rules`).
 */
import type { Firestore } from 'firebase-admin/firestore';

export const PUBLIC_REPORT_LINKS_COLLECTION = 'public_report_links';
export const REPORTS_SUBCOLLECTION = 'reports';

export type PublicReportLink = { uid: string; reportId: string; createdAt: string };

/**
 * Delete every public link a user owns: those the link collection names them in, and any a
 * report still points at (in case one was left behind). Run before the account itself is
 * deleted, so a failure leaves the account in place to retry.
 */
export const deletePublicLinksOf = async (db: Firestore, uid: string): Promise<number> => {
  const [links, reports] = await Promise.all([
    db.collection(PUBLIC_REPORT_LINKS_COLLECTION).where('uid', '==', uid).get(),
    db.collection('consumer_accounts').doc(uid).collection(REPORTS_SUBCOLLECTION).get()
  ]);
  const ids = new Set<string>(links.docs.map((doc) => doc.id));
  for (const report of reports.docs) {
    const publicId = report.data()?.sharing?.publicId;
    if (typeof publicId === 'string' && publicId) {
      ids.add(publicId);
    }
  }
  if (ids.size === 0) {
    return 0;
  }
  const batch = db.batch();
  for (const id of ids) {
    batch.delete(db.collection(PUBLIC_REPORT_LINKS_COLLECTION).doc(id));
  }
  await batch.commit();
  return ids.size;
};
