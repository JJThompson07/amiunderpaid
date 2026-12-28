/**
 * Seed the local Firebase emulators (openspec local-dev-firestore-emulator, design D5).
 *
 *   pnpm seed:pull                           read-only copy of production reference data into
 *                                            .emulator-seed/ (loads the .env service account)
 *   pnpm seed:emulator                       loads that snapshot into the emulators and creates
 *                                            the local test accounts; the emulators export it to
 *                                            .emulator-data/ on exit, so `pnpm dev` starts with it
 *
 * `pull` only reads, and only the reference collections in SEED_COLLECTIONS: no user, session,
 * search-history, API-account or billing data leaves production. `load` refuses to write
 * anywhere but a Firestore emulator under a `demo-` project.
 */
import {
  createReadStream,
  createWriteStream,
  existsSync,
  mkdirSync,
  renameSync,
  rmSync
} from 'node:fs';
import type { WriteStream } from 'node:fs';
import { cert, getApps, initializeApp } from 'firebase-admin/app';
import { FieldPath, getFirestore, Timestamp } from 'firebase-admin/firestore';
import type { Auth } from 'firebase-admin/auth';
import type { Firestore } from 'firebase-admin/firestore';
import { createInterface } from 'node:readline';
import { getAuth } from 'firebase-admin/auth';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { runInEmulators } from './dev-emulated';

/** The reference collections the app reads, and nothing else. */
export const SEED_COLLECTIONS = [
  'salary_benchmarks',
  'regional_salary_benchmarks',
  'uk_job_groups',
  'usa_job_groups',
  'job_titles',
  // ESCO skills for the logged-in user section (openspec skills-data-import)
  'esco_skills',
  'uk_soc_skills',
  // US job skills through the ESCO–O*NET crosswalk (openspec us-cv-skills)
  'usa_soc_skills'
] as const;

export const SNAPSHOT_DIR = '.emulator-seed';
const PAGE_SIZE = 1000;
const BATCH_LIMIT = 500;

/** Password for the local test accounts. They exist only in the Auth emulator. */
export const LOCAL_PASSWORD = 'local-password';

export const LOCAL_ACCOUNTS = [
  { uid: 'local-user', email: 'user@local.test', admin: false },
  { uid: 'local-admin', email: 'admin@local.test', admin: true },
  { uid: 'local-developer', email: 'developer@local.test', admin: false }
] as const;

type Log = (line: string) => void;
type Data = Record<string, unknown>;

/** Why `load` must not write to this target, or null when it's a `demo-` emulator. */
export const emulatorTargetProblem = (env: NodeJS.ProcessEnv): string | null => {
  if (!env.FIRESTORE_EMULATOR_HOST) {
    return 'FIRESTORE_EMULATOR_HOST is not set: refusing to write anywhere but the emulator. Run `pnpm seed:emulator`.';
  }
  if (!env.FIREBASE_AUTH_EMULATOR_HOST) {
    return 'FIREBASE_AUTH_EMULATOR_HOST is not set: refusing to create accounts anywhere but the emulator. Run `pnpm seed:emulator`.';
  }
  const project = env.GCLOUD_PROJECT ?? '';
  if (!project.startsWith('demo-')) {
    return `The project "${project}" isn't a demo- project: refusing to write.`;
  }
  return null;
};

const isTimestamp = (value: unknown): value is Timestamp =>
  value instanceof Timestamp ||
  (typeof value === 'object' &&
    value !== null &&
    typeof (value as Timestamp).toMillis === 'function' &&
    'seconds' in value &&
    'nanoseconds' in value);

/** Makes a Firestore value JSON-safe: Timestamps become `{ "__ts": millis }`. */
export const encodeValue = (value: unknown): unknown => {
  if (isTimestamp(value)) {
    return { __ts: value.toMillis() };
  }
  if (Array.isArray(value)) {
    return value.map(encodeValue);
  }
  if (typeof value === 'object' && value !== null) {
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, encodeValue(v)]));
  }
  return value;
};

/** The reverse of encodeValue. */
export const decodeValue = (value: unknown): unknown => {
  if (Array.isArray(value)) {
    return value.map(decodeValue);
  }
  if (typeof value === 'object' && value !== null) {
    const keys = Object.keys(value);
    if (keys.length === 1 && typeof (value as { __ts?: unknown }).__ts === 'number') {
      return Timestamp.fromMillis((value as { __ts: number }).__ts);
    }
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, decodeValue(v)]));
  }
  return value;
};

const snapshotFile = (dir: string, collection: string): string => join(dir, `${collection}.ndjson`);

const closeStream = (out: WriteStream): Promise<void> =>
  new Promise((resolve, reject) => {
    out.once('error', reject);
    out.end(() => resolve());
  });

/** Writes one collection to `<file>.tmp`, then renames it over `file`, so a failed pull never
 * leaves a truncated snapshot behind. */
const pullCollection = async (db: Firestore, collection: string, file: string): Promise<number> => {
  const tmp = `${file}.tmp`;
  const out = createWriteStream(tmp);
  // a write error is reported by closeStream; this keeps it from being an unhandled 'error'
  let failed: Error | undefined;
  out.on('error', (error) => {
    failed = error;
  });
  try {
    let last: string | undefined;
    let count = 0;
    for (;;) {
      let page = db.collection(collection).orderBy(FieldPath.documentId()).limit(PAGE_SIZE);
      if (last) {
        page = page.startAfter(last);
      }
      if (failed) {
        throw failed; // the disk write failed: stop reading production
      }
      const snap = await page.get();
      for (const doc of snap.docs) {
        out.write(`${JSON.stringify({ id: doc.id, data: encodeValue(doc.data()) })}\n`);
      }
      count += snap.docs.length;
      if (snap.docs.length < PAGE_SIZE) {
        break;
      }
      last = snap.docs[snap.docs.length - 1]!.id;
    }
    await closeStream(out);
    if (failed) {
      throw failed;
    }
    renameSync(tmp, file);
    return count;
  } catch (error) {
    out.destroy();
    rmSync(tmp, { force: true });
    throw error;
  }
};

/** Copies each reference collection, page by page in document-id order. Reads only. */
export const pull = async (
  db: Firestore,
  dir: string,
  log: Log
): Promise<Record<string, number>> => {
  mkdirSync(dir, { recursive: true });
  const counts: Record<string, number> = {};
  for (const collection of SEED_COLLECTIONS) {
    counts[collection] = await pullCollection(db, collection, snapshotFile(dir, collection));
    log(`${collection}: ${counts[collection]}`);
  }
  return counts;
};

const writeLines = async (db: Firestore, collection: string, file: string): Promise<number> => {
  const lines = createInterface({ input: createReadStream(file), crlfDelay: Infinity });
  let batch = db.batch();
  let pending = 0;
  let count = 0;
  for await (const line of lines) {
    if (!line.trim()) {
      continue;
    }
    const { id, data } = JSON.parse(line) as { id: string; data: Data };
    batch.set(db.collection(collection).doc(id), decodeValue(data) as Data);
    pending++;
    count++;
    if (pending === BATCH_LIMIT) {
      await batch.commit();
      batch = db.batch();
      pending = 0;
    }
  }
  if (pending) {
    await batch.commit();
  }
  return count;
};

/** Creates the local accounts, or leaves them as they are when they already exist. */
export const seedAccounts = async (auth: Auth, db: Firestore, log: Log): Promise<void> => {
  for (const account of LOCAL_ACCOUNTS) {
    const exists = await auth.getUser(account.uid).then(
      () => true,
      () => false
    );
    if (!exists) {
      await auth.createUser({
        uid: account.uid,
        email: account.email,
        password: LOCAL_PASSWORD,
        emailVerified: true
      });
    }
    if (account.admin) {
      await auth.setCustomUserClaims(account.uid, { admin: true });
      await db.collection('users').doc(account.uid).set({ role: 'admin' }, { merge: true });
    }
    log(`account: ${account.email}${account.admin ? ' (admin)' : ''}`);
  }
};

/** Throws, naming each missing file, unless every collection's snapshot is in `dir`. */
export const assertSnapshotsExist = (dir: string): void => {
  const missing = SEED_COLLECTIONS.map((c) => snapshotFile(dir, c)).filter((f) => !existsSync(f));
  if (missing.length) {
    throw new Error(`${missing.join(', ')} missing. Run \`pnpm seed:pull\` first.`);
  }
};

/** Loads the snapshot into the emulator and creates the accounts. Refuses any other target. */
export const load = async (
  deps: { db: Firestore; auth: Auth; env: NodeJS.ProcessEnv },
  dir: string,
  log: Log
): Promise<Record<string, number>> => {
  const problem = emulatorTargetProblem(deps.env);
  if (problem) {
    throw new Error(problem);
  }
  // every file is checked before the first write, so a missing one never leaves a partial seed
  assertSnapshotsExist(dir);
  const counts: Record<string, number> = {};
  for (const collection of SEED_COLLECTIONS) {
    counts[collection] = await writeLines(deps.db, collection, snapshotFile(dir, collection));
    log(`${collection}: ${counts[collection]}`);
  }
  await seedAccounts(deps.auth, deps.db, log);
  return counts;
};

const main = async (): Promise<void> => {
  const command = process.argv[2];
  const log: Log = (line) => console.log(line);

  if (command === 'pull') {
    const serviceAccount = process.env.FIREBASE_SERVICE_ACCOUNT_BASE64;
    if (!serviceAccount || process.env.FIRESTORE_EMULATOR_HOST) {
      throw new Error(
        'pull reads production: run it as `pnpm seed:pull`, which loads FIREBASE_SERVICE_ACCOUNT_BASE64 from .env, with no FIRESTORE_EMULATOR_HOST set.'
      );
    }
    initializeApp({
      credential: cert(JSON.parse(Buffer.from(serviceAccount, 'base64').toString('utf8')))
    });
    log('Reading production reference data (read-only)...');
    await pull(getFirestore(), SNAPSHOT_DIR, log);
    return;
  }

  if (command === 'load') {
    // checked before any Firebase app exists, so nothing can reach production
    const problem = emulatorTargetProblem(process.env);
    if (problem) {
      throw new Error(problem);
    }
    if (getApps().length === 0) {
      initializeApp({ projectId: process.env.GCLOUD_PROJECT });
    }
    await load({ db: getFirestore(), auth: getAuth(), env: process.env }, SNAPSHOT_DIR, log);
    log(`Done. Sign in with any account above and the password "${LOCAL_PASSWORD}".`);
    return;
  }

  if (command === 'seed') {
    // `pnpm seed:emulator`: run `load` inside the emulators, which export on exit
    // checked here too, so a missing snapshot fails before the emulators spend a minute starting
    assertSnapshotsExist(SNAPSHOT_DIR);
    process.exitCode = await runInEmulators('tsx', ['scripts/emulator-seed.ts', 'load']);
    return;
  }

  throw new Error('Usage: tsx scripts/emulator-seed.ts <pull|seed|load>');
};

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : String(error));
    process.exit(1);
  });
}
