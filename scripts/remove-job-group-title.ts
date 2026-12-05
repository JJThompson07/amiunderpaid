// Removes one stray synonym from an occupation group's `titles` (openspec
// rank-synonym-ties-by-employment, design D4), e.g. "software engineer" from UK SOC 1137.
//
//   pnpm tsx scripts/remove-job-group-title.ts --country UK --code 1137 --title "software engineer"
//       dry run (default): reads the group and every other group listing the title, writes nothing
//   ... --execute
//       one FieldValue.arrayRemove on that group, then re-reads it to confirm
//
// It refuses when the group doesn't list the title, or when no other group of that country does,
// so a title is never left unresolvable. Undo with FieldValue.arrayUnion on the same document.
import { cert, getApps, initializeApp } from 'firebase-admin/app';
import { FieldValue, getFirestore } from 'firebase-admin/firestore';
import type { Firestore } from 'firebase-admin/firestore';
import * as dotenv from 'dotenv';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

export type RemovalArgs = {
  collection: 'uk_job_groups' | 'usa_job_groups';
  code: string;
  title: string;
  execute: boolean;
};

const USAGE =
  'Usage: pnpm tsx scripts/remove-job-group-title.ts --country UK|USA --code <SOC> --title "<title>" [--execute]';
const VALUE_FLAGS = new Set(['--country', '--code', '--title']);

/**
 * Reads the command line. Throws with the usage line on a missing value, a flag given without a
 * value, or an unknown argument, so a typo such as `--exectue` can't quietly run a dry run instead.
 */
export const parseArgs = (argv: string[]): RemovalArgs => {
  const values = new Map<string, string>();
  let execute = false;
  for (let index = 0; index < argv.length; index++) {
    const arg = argv[index]!;
    const value = argv[index + 1];
    if (arg === '--execute') {
      execute = true;
    } else if (VALUE_FLAGS.has(arg) && value !== undefined && !value.startsWith('--')) {
      values.set(arg, value);
      index++;
    } else {
      throw new Error(USAGE);
    }
  }
  const country = values.get('--country')?.toUpperCase();
  const code = values.get('--code')?.trim();
  const title = values.get('--title')?.toLowerCase().trim();
  if ((country !== 'UK' && country !== 'USA') || !code || !title) {
    throw new Error(USAGE);
  }
  return {
    collection: country === 'UK' ? 'uk_job_groups' : 'usa_job_groups',
    code,
    title,
    execute
  };
};

/** Why the removal must not go ahead, or null when it's safe. */
export const refusal = (
  groupTitles: string[] | null,
  title: string,
  otherOwners: string[]
): string | null => {
  if (groupTitles === null) {
    return 'The group does not exist.';
  }
  if (!groupTitles.includes(title)) {
    return `The group does not list "${title}".`;
  }
  if (otherOwners.length === 0) {
    return `No other group lists "${title}", so removing it would leave the title unresolvable.`;
  }
  return null;
};

type Log = (line: string) => void;

/** Dry run or removal. Resolves false when it refused or the confirmation read disagrees. */
export const run = async (db: Firestore, args: RemovalArgs, log: Log): Promise<boolean> => {
  const ref = db.collection(args.collection).doc(args.code);
  const [group, owners] = await Promise.all([
    ref.get(),
    db.collection(args.collection).where('titles', 'array-contains', args.title).get()
  ]);
  const titles = group.exists ? ((group.data()?.titles ?? []) as string[]) : null;
  const others = owners.docs.map((doc) => doc.id).filter((id) => id !== args.code);
  log(
    `${args.collection}/${args.code}: ${titles === null ? 'missing' : `${titles.length} titles`}`
  );
  log(`Other groups listing "${args.title}": ${others.join(', ') || 'none'}`);

  const reason = refusal(titles, args.title, others);
  if (reason) {
    log(`Refusing: ${reason}`);
    return false;
  }
  if (!args.execute) {
    log(
      `Dry run: would remove "${args.title}" from ${args.collection}/${args.code}. Nothing written.`
    );
    return true;
  }

  await ref.update({ titles: FieldValue.arrayRemove(args.title) });
  const after = ((await ref.get()).data()?.titles ?? []) as string[];
  const removed = !after.includes(args.title);
  log(
    removed
      ? `Removed. ${args.collection}/${args.code} now has ${after.length} titles.`
      : 'The title is still listed after the update.'
  );
  return removed;
};

const main = async (): Promise<void> => {
  const args = parseArgs(process.argv.slice(2));
  dotenv.config({ path: resolve(process.cwd(), '.env') });
  const serviceAccountBase64 = process.env.FIREBASE_SERVICE_ACCOUNT_BASE64;
  if (!serviceAccountBase64) {
    throw new Error('Missing FIREBASE_SERVICE_ACCOUNT_BASE64 in .env');
  }
  if (getApps().length === 0) {
    initializeApp({
      credential: cert(JSON.parse(Buffer.from(serviceAccountBase64, 'base64').toString('utf8')))
    });
  }
  process.exitCode = (await run(getFirestore(), args, (line) => console.log(line))) ? 0 : 1;
};

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : String(error));
    process.exit(1);
  });
}
