import { MARKET_DISTRIBUTION_CACHE, MARKET_JOBS_CACHE } from './marketCachePolicy';
import type { Firestore, Query } from 'firebase-admin/firestore';

export type PurgeOptions = {
  now?: Date;
};

export type PurgeSummary = {
  deletedJobs: number;
  deletedDistributions: number;
};

const MS_PER_DAY = 24 * 60 * 60 * 1000;

// Legacy cache docs without an expiresAt field (from the old cache format). Their longest possible TTL (primary-provider cacheDays)
// was 120 days, so timestamp < now-120d safely captures every legacy entry
// without needing a compound query.
const LEGACY_CACHE_TTL_DAYS = 120;

const BATCH_LIMIT = 500;

// An expired doc stays this long: while the Reed quota is exhausted, a search is served its newest
// cached result even if it has expired (live-market-cascade spec), which needs the doc to exist
export const STALE_GRACE_DAYS = 30;

const daysAgo = (now: Date, days: number): Date => new Date(now.getTime() - days * MS_PER_DAY);

// Deletes every document matched by `query`, BATCH_LIMIT docs at a time,
// looping until the query returns no more results. There's no cursor to
// advance here -- re-running the same query after each commit is what
// naturally advances through the matching set, since each commit removes
// the docs the next `.get()` would otherwise return again.
const deleteAllMatching = async (db: Firestore, query: Query): Promise<number> => {
  let deletedCount = 0;
  let snapshot = await query.limit(BATCH_LIMIT).get();

  while (!snapshot.empty) {
    const batch = db.batch();
    snapshot.docs.forEach((doc) => batch.delete(doc.ref));
    await batch.commit();
    deletedCount += snapshot.size;

    snapshot = await query.limit(BATCH_LIMIT).get();
  }

  return deletedCount;
};

// Purges expired/legacy entries from one market-data cache collection.
// Two sequential queries rather than one compound OR: modern docs are caught
// by `expiresAt` older than the stale grace period, and since those are deleted first, the legacy
// `timestamp < now-120d` pass can never re-match (and thus never
// double-count) a doc the first pass already removed.
const purgeCacheCollection = async (
  db: Firestore,
  collectionName: string,
  now: Date
): Promise<number> => {
  const collectionRef = db.collection(collectionName);

  const expiredCount = await deleteAllMatching(
    db,
    collectionRef.where('expiresAt', '<', daysAgo(now, STALE_GRACE_DAYS))
  );

  const legacyCount = await deleteAllMatching(
    db,
    collectionRef.where('timestamp', '<', daysAgo(now, LEGACY_CACHE_TTL_DAYS))
  );

  return expiredCount + legacyCount;
};

export const purgeExpiredCache = async (
  db: Firestore = useAdminFirestore(),
  options: PurgeOptions = {}
): Promise<PurgeSummary> => {
  const now = options.now ?? new Date();

  const deletedJobs = await purgeCacheCollection(db, MARKET_JOBS_CACHE, now);
  const deletedDistributions = await purgeCacheCollection(db, MARKET_DISTRIBUTION_CACHE, now);

  return {
    deletedJobs,
    deletedDistributions
  };
};
