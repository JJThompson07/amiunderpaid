// Adzuna cutover and data purge (openspec remove-adzuna-official-industry-trends, design D5).
// Adzuna's terms require deleting Adzuna-sourced data when we stop using it. The reversible steps
// (copy, deploy, sync) come before the destructive one, and each mode prints counts only, never
// document contents.
//
//   pnpm tsx scripts/purge-adzuna-data.ts              --dry-run (default): counts, nothing written
//   pnpm tsx scripts/purge-adzuna-data.ts --copy       before deploy: warm market_jobs_cache
//   pnpm tsx scripts/purge-adzuna-data.ts --execute    after deploy + a forced trends sync: copy
//                                                      again, then delete all four adzuna_* collections
//
// --copy copies unexpired Reed/Jooble docs from adzuna_jobs_cache into market_jobs_cache under the
// same id (the cache key format is unchanged), skipping any id market_jobs_cache already holds, and
// clamps expiresAt to at most liveCachePrimaryTtlDays (7) from now. It never copies
// adzuna_distribution_cache: those docs lack the mean/count the benchmark needs, and salary.ts
// refills market_distribution_cache from the copied jobs cache. An admin-verified title → SOC match
// on an Adzuna doc is kept as a stub { gov_id_code, is_admin_verified: true } with no listings.
//
// --execute refuses unless industry_trends holds all 19 UK and 16 US industries. It deletes in
// 500-doc batches; a failed batch stops the run and prints what remains, so re-running resumes.
import { cert, getApps, initializeApp } from 'firebase-admin/app';
import { getFirestore } from 'firebase-admin/firestore';
import type { DocumentData, Firestore, QueryDocumentSnapshot } from 'firebase-admin/firestore';
import * as dotenv from 'dotenv';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { getIndustriesForCountry } from '../shared/utils/industries';
import { isServableMarketCacheDoc } from '../server/utils/marketCachePolicy';
import type { MarketCacheDoc } from '../server/utils/marketCachePolicy';

export const ADZUNA_COLLECTIONS = [
  'adzuna_categories',
  'adzuna_industry_trends',
  'adzuna_jobs_cache',
  'adzuna_distribution_cache'
] as const;
const SOURCE = 'adzuna_jobs_cache';
const TARGET = 'market_jobs_cache';
const BATCH_SIZE = 500;
const PRIMARY_TTL_MS = 7 * 24 * 60 * 60 * 1000;

type Log = (line: string) => void;

type CacheDoc = MarketCacheDoc & {
  gov_id_code?: string | null;
  is_admin_verified?: boolean;
  searchParams?: { country?: string; title?: string };
};

const providerOf = (doc: DocumentData): string => String(doc.data?.provider ?? 'missing');
const countryOf = (doc: CacheDoc): string => String(doc.searchParams?.country ?? '').toLowerCase();
const isVerifiedMatch = (doc: CacheDoc): boolean =>
  doc.is_admin_verified === true && doc.gov_id_code !== null && doc.gov_id_code !== undefined;

const tally = (docs: QueryDocumentSnapshot[]): Record<string, number> =>
  docs.reduce<Record<string, number>>((counts, doc) => {
    const provider = providerOf(doc.data());
    counts[provider] = (counts[provider] ?? 0) + 1;
    return counts;
  }, {});

export const dryRun = async (db: Firestore, log: Log): Promise<void> => {
  for (const name of ADZUNA_COLLECTIONS) {
    const snap = await db.collection(name).get();
    log(`${name}: ${snap.size} docs`);
    if (name === SOURCE || name === 'adzuna_distribution_cache') {
      log(`  by provider: ${JSON.stringify(tally(snap.docs))}`);
    }
    if (name === SOURCE) {
      for (const doc of snap.docs.filter((d) => isVerifiedMatch(d.data() as CacheDoc))) {
        const data = doc.data() as CacheDoc;
        const groups = countryOf(data) === 'us' ? 'usa_job_groups' : 'uk_job_groups';
        const group = await db.collection(groups).doc(String(data.gov_id_code)).get();
        const title = String(data.searchParams?.title ?? '')
          .toLowerCase()
          .trim();
        const known = (group.data()?.titles as string[] | undefined)?.includes(title) ?? false;
        log(`  admin-verified ${doc.id} → ${data.gov_id_code} (in ${groups}: ${known})`);
      }
    }
  }
  for (const country of ['gb', 'us']) {
    const snap = await db.collection('industry_trends').where('country', '==', country).get();
    log(`industry_trends ${country}: ${snap.size} docs`);
  }
};

export type CopySummary = { copied: number; stubs: number; skipped: number };

export const copyJobsCache = async (
  db: Firestore,
  log: Log,
  now: number = Date.now()
): Promise<CopySummary> => {
  const [source, target] = await Promise.all([
    db.collection(SOURCE).get(),
    db.collection(TARGET).select().get()
  ]);
  const existing = new Set(target.docs.map((doc) => doc.id));
  const summary: CopySummary = { copied: 0, stubs: 0, skipped: 0 };
  const writes: { id: string; data: DocumentData }[] = [];

  for (const doc of source.docs) {
    const data = doc.data() as CacheDoc;
    if (existing.has(doc.id)) {
      summary.skipped++;
    } else if (isServableMarketCacheDoc(data, countryOf(data), { now })) {
      const expiresAt = Math.min(data.expiresAt!.toMillis(), now + PRIMARY_TTL_MS);
      writes.push({ id: doc.id, data: { ...data, expiresAt: new Date(expiresAt) } });
      summary.copied++;
    } else if (isVerifiedMatch(data)) {
      writes.push({ id: doc.id, data: { gov_id_code: data.gov_id_code, is_admin_verified: true } });
      summary.stubs++;
    } else {
      summary.skipped++;
    }
  }

  for (let i = 0; i < writes.length; i += BATCH_SIZE) {
    const batch = db.batch();
    for (const { id, data } of writes.slice(i, i + BATCH_SIZE)) {
      batch.set(db.collection(TARGET).doc(id), data);
    }
    await batch.commit();
  }
  log(
    `${TARGET}: copied ${summary.copied}, admin-verified stubs ${summary.stubs}, skipped ${summary.skipped}`
  );
  return summary;
};

// Every industry the taxonomy has for the country must have a synced doc before Adzuna's go
export const trendsComplete = async (db: Firestore, log: Log): Promise<boolean> => {
  let complete = true;
  for (const country of ['gb', 'us'] as const) {
    const expected = getIndustriesForCountry(country).length;
    const snap = await db.collection('industry_trends').where('country', '==', country).get();
    log(`industry_trends ${country}: ${snap.size} of ${expected}`);
    complete &&= snap.size >= expected;
  }
  return complete;
};

const deleteCollection = async (db: Firestore, name: string): Promise<number> => {
  let deleted = 0;
  for (;;) {
    const snap = await db.collection(name).limit(BATCH_SIZE).get();
    if (snap.empty) {
      return deleted;
    }
    const batch = db.batch();
    for (const doc of snap.docs) {
      batch.delete(doc.ref);
    }
    await batch.commit();
    deleted += snap.size;
  }
};

export const execute = async (
  db: Firestore,
  log: Log,
  now: number = Date.now()
): Promise<boolean> => {
  if (!(await trendsComplete(db, log))) {
    log('Refusing to delete: run a forced trends sync first and check both countries synced.');
    return false;
  }
  await copyJobsCache(db, log, now);

  for (const name of ADZUNA_COLLECTIONS) {
    try {
      log(`${name}: deleted ${await deleteCollection(db, name)}`);
    } catch (error) {
      log(`${name}: delete failed (${error instanceof Error ? error.message : String(error)}).`);
      for (const remaining of ADZUNA_COLLECTIONS) {
        const count = (await db.collection(remaining).count().get()).data().count;
        log(`  ${remaining}: ${count} docs remain`);
      }
      log('Re-run --execute to resume.');
      return false;
    }
  }
  for (const name of ADZUNA_COLLECTIONS) {
    log(`${name}: ${(await db.collection(name).count().get()).data().count} docs`);
  }
  return true;
};

const main = async (): Promise<void> => {
  dotenv.config({ path: resolve(process.cwd(), '.env') });
  const serviceAccountBase64 = process.env.FIREBASE_SERVICE_ACCOUNT_BASE64;
  if (!serviceAccountBase64) {
    console.error('Missing FIREBASE_SERVICE_ACCOUNT_BASE64 in .env');
    process.exit(1);
  }
  if (getApps().length === 0) {
    initializeApp({
      credential: cert(JSON.parse(Buffer.from(serviceAccountBase64, 'base64').toString('utf8')))
    });
  }
  const db = getFirestore();
  const log: Log = (line) => console.log(line);

  if (process.argv.includes('--execute')) {
    process.exitCode = (await execute(db, log)) ? 0 : 1;
  } else if (process.argv.includes('--copy')) {
    await copyJobsCache(db, log);
  } else {
    log('Dry run: nothing is written. Use --copy before deploy, --execute after.');
    await dryRun(db, log);
  }
};

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : String(error));
    process.exit(1);
  });
}
