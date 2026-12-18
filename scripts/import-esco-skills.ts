/**
 * The 2c skills import (openspec skills-data-import): ESCO v1.2.1 skills joined to the 412 UK SOC
 * 2020 unit groups by job title matched by meaning (local bge-small embeddings, cosine >= 0.85,
 * within the title's own ISCO-08 group, ISCO-08 join as the fallback), written to
 * `esco_skills` and `uk_soc_skills`. The model runs here only: the site reads the result.
 *
 *   pnpm import:esco                         dry run: build, check and report; touches no Firestore
 *   pnpm import:esco:emulator --execute      write to the local emulators (starts them if needed;
 *                                            stop `pnpm dev` first, its emulators export on exit)
 *   pnpm import:esco:production              dry run with .env loaded
 *   pnpm import:esco:production --execute    write to production
 *
 * Relative imports only: it runs under plain tsx (CODE_STANDARDS §8).
 */
import { cert, getApps, initializeApp } from 'firebase-admin/app';
import { getFirestore } from 'firebase-admin/firestore';
import type { Firestore } from 'firebase-admin/firestore';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import {
  CORE_WEIGHT,
  ESCO_SKILLS_COLLECTION,
  ESCO_VERSION,
  escoSkillDocId,
  extractEscoSkillId,
  skillImportanceOf,
  UK_SOC_SKILLS_COLLECTION,
  ukSocSkillsDocId
} from '../shared/utils/skills';
import type { EscoSkillDoc, SocSkillEntry, SocSkillsDoc } from '../shared/utils/skills';
import { embedTexts } from './career-map/embed';
import {
  buildIscoProfiles,
  buildSocProfiles,
  buildTitleProfiles,
  semanticTitleMatcher,
  skillLevelOf,
  titleKey
} from './career-map/map';
import type { EscoOccupation, SocProfile, TitleMatcher, Vector } from './career-map/map';
import { IGNORED_ESCO_LABELS, loadSkillsSources } from './career-map/sources';
import type { EscoSkillRecord, SkillsSources } from './career-map/sources';
import { runInEmulators } from './dev-emulated';

/** Cosine similarity a title needs to take an ESCO occupation (career map test, 18 Dec 2026). */
export const SEMANTIC_THRESHOLD = 0.85;
export const UNIT_COUNT = 412;
export const BATCH_LIMIT = 500;
/**
 * A batch also stays under 8 MB of JSON: Firestore refuses a commit over about 10 MiB with
 * "Transaction too big", and the 412 unit docs come to about 11 MB (the first production import,
 * 18 Dec 2026). The emulator doesn't enforce the limit.
 */
export const BATCH_BYTES = 8 * 1024 * 1024;
/** Weights and shares keep 6 decimals: an ISCO-fallback unit's long tail sits around 1e-5. */
const DECIMALS = 1e6;
/** Firestore refuses a document over 1 MiB; stay well under it. */
export const MAX_DOC_BYTES = 900 * 1024;
const RESULTS_DIR = join(process.cwd(), 'scripts/career-map/results');
const SAMPLE_UNITS = ['2134', '8214', '9252'];

type Target = 'emulator' | 'production';
export type ImportFlags = { execute: boolean; target: Target | null };

const TARGET_NAMES: Record<Target, string> = { emulator: 'the emulator', production: 'production' };

/** What a dry run says it would take to write: a target and `--execute`, or just `--execute`. */
export const dryRunNote = (flags: ImportFlags): string =>
  flags.target
    ? `Dry run: nothing written. Add --execute to write to ${TARGET_NAMES[flags.target]}.`
    : 'Dry run: nothing written. Add --emulator or --production with --execute to write.';

/**
 * `--execute` writes and needs exactly one of `--emulator` or `--production`. A bare `--` is
 * ignored: `pnpm import:esco -- --emulator` passes it through to the script.
 */
export const parseImportFlags = (rawArgv: string[]): ImportFlags => {
  const argv = rawArgv.filter((arg) => arg !== '--');
  const known = new Set(['--execute', '--emulator', '--production']);
  const unknown = argv.filter((arg) => !known.has(arg));
  if (unknown.length > 0) {
    throw new Error(`Unknown argument: ${unknown.join(' ')}`);
  }
  const emulator = argv.includes('--emulator');
  const production = argv.includes('--production');
  if (emulator && production) {
    throw new Error('Pass --emulator or --production, not both.');
  }
  const execute = argv.includes('--execute');
  const target: Target | null = emulator ? 'emulator' : production ? 'production' : null;
  if (execute && !target) {
    throw new Error('--execute needs a target: --emulator or --production.');
  }
  return { execute, target };
};

/** Why an emulator write must not go ahead, or null for a `demo-` Firestore emulator. */
export const emulatorProblem = (env: NodeJS.ProcessEnv): string | null => {
  if (!env.FIRESTORE_EMULATOR_HOST) {
    return 'FIRESTORE_EMULATOR_HOST is not set: refusing to write anywhere but the emulator.';
  }
  const project = env.GCLOUD_PROJECT || env.FIREBASE_PROJECT_ID || '';
  if (!project.startsWith('demo-')) {
    return `The project "${project}" isn't a demo- project: refusing to write.`;
  }
  return null;
};

/** Why a production write must not go ahead, or null when it can. */
export const productionProblem = (env: NodeJS.ProcessEnv): string | null => {
  if (env.FIRESTORE_EMULATOR_HOST) {
    return 'FIRESTORE_EMULATOR_HOST is set: refusing a production write that would go to an emulator. Unset it.';
  }
  if (!env.FIREBASE_SERVICE_ACCOUNT_BASE64) {
    return 'FIREBASE_SERVICE_ACCOUNT_BASE64 is missing: run `pnpm import:esco:production`, which loads .env.';
  }
  return null;
};

/** The occupations with the ignored labels taken out (they're already lower case). */
export const withoutLabels = (
  occupations: EscoOccupation[],
  ignored: ReadonlySet<string>
): EscoOccupation[] =>
  occupations.map((occupation) => ({
    ...occupation,
    labels: occupation.labels.filter((label) => !ignored.has(label))
  }));

/** The title join by meaning, with the ISCO join as the fallback. */
export const joinUnits = (
  sources: Pick<SkillsSources, 'units' | 'index' | 'relations'>,
  occupations: EscoOccupation[],
  vectors: Map<string, Vector>
): Map<string, SocProfile> => {
  const isco = buildSocProfiles(
    sources.units,
    sources.index.iscoCounts,
    buildIscoProfiles(occupations, sources.relations)
  );
  return buildTitleProfiles(
    sources.units,
    sources.index.entries,
    semanticTitleMatcher(occupations, vectors, SEMANTIC_THRESHOLD),
    sources.relations,
    isco
  );
};

const round = (value: number): number => Math.round(value * DECIMALS) / DECIMALS;

const essentialCount = (doc: SocSkillsDoc): number =>
  doc.skills.filter((skill) => skill.importance === 'essential').length;

export type ImportPayload = {
  escoSkills: { id: string; data: EscoSkillDoc }[];
  socSkills: { id: string; data: SocSkillsDoc }[];
};

/** The docs to write. Throws, before anything is written, if one breaks an invariant. */
export const buildImportPayload = (
  sources: Pick<SkillsSources, 'units' | 'skills'>,
  profiles: Map<string, SocProfile>,
  importedAt: string
): ImportPayload => {
  const skillsByUri = new Map<string, EscoSkillRecord>(
    sources.skills.map((skill) => [skill.conceptUri, skill])
  );
  const escoSkills = sources.skills.map((skill) => ({
    id: escoSkillDocId(skill.skillId),
    data: {
      escoVersion: ESCO_VERSION,
      skillId: skill.skillId,
      conceptUri: skill.conceptUri,
      preferredLabel: skill.preferredLabel,
      altLabels: skill.altLabels,
      skillType: skill.skillType,
      reuseLevel: skill.reuseLevel,
      description: skill.description,
      importedAt
    }
  }));

  const socs = new Set(sources.units.map((unit) => unit.soc));
  if (sources.units.length !== UNIT_COUNT || socs.size !== UNIT_COUNT) {
    throw new Error(
      `Expected ${String(UNIT_COUNT)} distinct SOC units, got ${String(socs.size)} of ${String(sources.units.length)}`
    );
  }
  const socSkills = sources.units.map((unit) => {
    const profile = profiles.get(unit.soc);
    if (!profile) {
      throw new Error(`No skills profile for SOC ${unit.soc}`);
    }
    if (profile.method === 'isco') {
      throw new Error(`SOC ${unit.soc} came from the plain ISCO join, not the title join`);
    }
    const skills: SocSkillEntry[] = [...profile.skills].map(([uri, rawWeight]) => {
      const skill = skillsByUri.get(uri);
      if (!skill) {
        throw new Error(`SOC ${unit.soc} lists a skill ESCO's skills file doesn't have: ${uri}`);
      }
      const weight = round(rawWeight);
      const essentialShare = round(profile.essential.get(uri) ?? 0);
      if (!(weight > 0 && weight <= 1)) {
        throw new Error(`SOC ${unit.soc}: weight ${String(weight)} for ${uri} is outside (0, 1]`);
      }
      if (!(essentialShare >= 0 && essentialShare <= weight + 1 / DECIMALS)) {
        throw new Error(
          `SOC ${unit.soc}: essential share ${String(essentialShare)} for ${uri} is outside [0, weight]`
        );
      }
      return {
        skillId: extractEscoSkillId(uri),
        label: skill.preferredLabel,
        weight,
        essentialShare,
        importance: skillImportanceOf(essentialShare)
      };
    });
    skills.sort((a, b) => b.weight - a.weight || a.skillId.localeCompare(b.skillId));
    const data: SocSkillsDoc = {
      country: 'uk',
      escoVersion: ESCO_VERSION,
      soc: unit.soc,
      title: unit.title,
      major: unit.major,
      skillLevel: skillLevelOf(unit.major),
      method: profile.method,
      matchedShare: round(profile.matchedShare),
      // from the stored, rounded weights: six occupations listing a skill as optional add up to
      // 0.49999999999999994, which is stored as 0.5 and must count (agy review run 2)
      coreSkillCount: skills.filter((skill) => skill.weight >= CORE_WEIGHT).length,
      occupations: profile.occupations,
      skills,
      importedAt
    };
    const bytes = Buffer.byteLength(JSON.stringify(data));
    if (bytes > MAX_DOC_BYTES) {
      throw new Error(`SOC ${unit.soc}'s doc is ${String(bytes)} bytes, over the limit`);
    }
    return { id: ukSocSkillsDocId(unit.soc), data };
  });
  return { escoSkills, socSkills };
};

export type JoinCounts = {
  titleJoined: number;
  iscoFallback: number;
  withSkills: number;
  withFiveEssential: number;
};

export const joinCounts = (docs: SocSkillsDoc[]): JoinCounts => ({
  titleJoined: docs.filter((doc) => doc.method === 'title').length,
  iscoFallback: docs.filter((doc) => doc.method === 'isco-fallback').length,
  withSkills: docs.filter((doc) => doc.skills.length > 0).length,
  withFiveEssential: docs.filter((doc) => essentialCount(doc) >= 5).length
});

export type LabelChange = { soc: string; title: string; before: string[]; after: string[] };
export type LabelReport = { label: string; occupations: string[]; titles: LabelChange[] }[];

/**
 * For each ignored label: the occupations it's taken from, and the index titles whose match it
 * decided (they matched an occupation carrying it before, and match something else, or nothing,
 * without it).
 */
export const labelReport = (
  entries: SkillsSources['index']['entries'],
  allOccupations: EscoOccupation[],
  ignored: ReadonlySet<string>,
  before: TitleMatcher,
  after: TitleMatcher
): LabelReport => {
  const seen = new Set<string>();
  const changes: (LabelChange & { labels: string[] })[] = [];
  for (const entry of entries) {
    const key = `${entry.soc}|${entry.isco}|${titleKey(entry.title)}`;
    if (titleKey(entry.title) === '' || seen.has(key)) {
      continue;
    }
    seen.add(key);
    const was = before(entry).occupations;
    const now = after(entry).occupations;
    // compared by URI: the filtered occupations are copies
    const nowUris = new Set(now.map((occupation) => occupation.uri));
    const same =
      was.length === now.length && was.every((occupation) => nowUris.has(occupation.uri));
    if (same) {
      continue;
    }
    changes.push({
      soc: entry.soc,
      title: entry.title.trim(),
      before: was.map((occupation) => occupation.label).sort(),
      after: now.map((occupation) => occupation.label).sort(),
      labels: was.flatMap((occupation) => occupation.labels.filter((label) => ignored.has(label)))
    });
  }
  return [...ignored].sort().map((label) => ({
    label,
    occupations: allOccupations
      .filter((occupation) => occupation.labels.includes(label))
      .map((occupation) => occupation.label)
      .sort(),
    titles: changes
      .filter((change) => change.labels.includes(label))
      .map((change) => ({
        soc: change.soc,
        title: change.title,
        before: change.before,
        after: change.after
      }))
  }));
};

type DocToWrite = { id: string; data: object };

/** Splits docs into batches of at most `BATCH_LIMIT` docs and `BATCH_BYTES` of JSON. */
export const batchDocs = (docs: DocToWrite[]): DocToWrite[][] => {
  const batches: DocToWrite[][] = [];
  let current: DocToWrite[] = [];
  let bytes = 0;
  for (const doc of docs) {
    const size = Buffer.byteLength(JSON.stringify(doc.data));
    if (current.length > 0 && (current.length >= BATCH_LIMIT || bytes + size > BATCH_BYTES)) {
      batches.push(current);
      current = [];
      bytes = 0;
    }
    current.push(doc);
    bytes += size;
  }
  if (current.length > 0) {
    batches.push(current);
  }
  return batches;
};

/** Writes docs batch by batch (`batchDocs`), returning how many were written. */
export const writeDocs = async (
  db: Firestore,
  collection: string,
  docs: DocToWrite[],
  log: (line: string) => void
): Promise<number> => {
  let written = 0;
  for (const docsInBatch of batchDocs(docs)) {
    const batch = db.batch();
    for (const doc of docsInBatch) {
      batch.set(db.collection(collection).doc(doc.id), doc.data);
    }
    await batch.commit();
    written += docsInBatch.length;
    log(`${collection}: ${String(written)} of ${String(docs.length)}`);
  }
  return written;
};

const sampleLine = (doc: SocSkillsDoc): string => {
  const essential = doc.skills.filter((skill) => skill.importance === 'essential');
  return [
    `  ${doc.soc} ${doc.title} [${doc.method}]`,
    `    occupations: ${doc.occupations.slice(0, 6).join(', ')}${doc.occupations.length > 6 ? ', …' : ''}`,
    `    ${String(essential.length)} essential, ${String(doc.skills.length - essential.length)} desirable`,
    `    top essential: ${essential
      .slice(0, 5)
      .map((skill) => skill.label)
      .join('; ')}`
  ].join('\n');
};

/** The dry run's report: counts with and without the ignore list, samples and the label report. */
export const renderSummary = (
  payload: ImportPayload,
  unfiltered: JoinCounts,
  report: LabelReport
): string => {
  const docs = payload.socSkills.map((doc) => doc.data);
  const counts = joinCounts(docs);
  const row = (name: keyof JoinCounts): string =>
    `  ${name.padEnd(18)} ${String(counts[name]).padStart(4)}   (without the ignore list: ${String(unfiltered[name])})`;
  const empty = docs.filter((doc) => doc.skills.length === 0).map((doc) => doc.soc);
  return [
    `ESCO ${ESCO_VERSION}: ${String(payload.escoSkills.length)} skills, ${String(docs.length)} SOC units`,
    row('titleJoined'),
    row('iscoFallback'),
    row('withSkills'),
    row('withFiveEssential'),
    `  units with no skills: ${empty.join(', ') || 'none'}`,
    '',
    'Samples:',
    ...docs.filter((doc) => SAMPLE_UNITS.includes(doc.soc)).map(sampleLine),
    '',
    'Ignored labels:',
    ...report.flatMap((entry) => [
      `  "${entry.label}": taken from ${String(entry.occupations.length)} occupation(s): ${entry.occupations.join(', ')}`,
      `    ${String(entry.titles.length)} index title(s) it decided:`,
      ...entry.titles.map(
        (change) =>
          `      ${change.soc} "${change.title}": ${change.before.join(', ')} → ${change.after.join(', ') || 'no match'}`
      )
    ])
  ].join('\n');
};

const initFirestore = (target: Target, env: NodeJS.ProcessEnv): Firestore => {
  if (getApps().length === 0) {
    if (target === 'emulator') {
      initializeApp({ projectId: env.GCLOUD_PROJECT || env.FIREBASE_PROJECT_ID });
    } else {
      const serviceAccount = Buffer.from(env.FIREBASE_SERVICE_ACCOUNT_BASE64!, 'base64');
      initializeApp({ credential: cert(JSON.parse(serviceAccount.toString('utf8'))) });
    }
  }
  return getFirestore();
};

const main = async (): Promise<void> => {
  const flags = parseImportFlags(process.argv.slice(2));
  const log = (line: string): void => console.log(line);

  if (flags.execute && flags.target === 'emulator' && !process.env.FIRESTORE_EMULATOR_HOST) {
    // like `pnpm seed:emulator`: run inside the emulators, which export to .emulator-data on exit
    process.exitCode = await runInEmulators('tsx', [
      'scripts/import-esco-skills.ts',
      '--emulator',
      '--execute'
    ]);
    return;
  }
  // checked before the minute of embedding, and again before any Firebase app exists
  const problem = (): string | null =>
    flags.target === 'emulator'
      ? emulatorProblem(process.env)
      : flags.target === 'production'
        ? productionProblem(process.env)
        : null;
  if (flags.execute && problem()) {
    throw new Error(problem()!);
  }

  const sources = loadSkillsSources(new Set());
  const occupations = withoutLabels(sources.occupations, IGNORED_ESCO_LABELS);
  const vectors = await embedTexts(
    [
      ...sources.index.entries.map((entry) => titleKey(entry.title)).filter(Boolean),
      ...sources.occupations.flatMap((occupation) => occupation.labels)
    ],
    RESULTS_DIR
  );
  const importedAt = new Date().toISOString();
  const payload = buildImportPayload(sources, joinUnits(sources, occupations, vectors), importedAt);
  const unfiltered = buildImportPayload(
    sources,
    joinUnits(sources, sources.occupations, vectors),
    importedAt
  );
  const report = labelReport(
    sources.index.entries,
    sources.occupations,
    IGNORED_ESCO_LABELS,
    semanticTitleMatcher(sources.occupations, vectors, SEMANTIC_THRESHOLD),
    semanticTitleMatcher(occupations, vectors, SEMANTIC_THRESHOLD)
  );
  log(renderSummary(payload, joinCounts(unfiltered.socSkills.map((doc) => doc.data)), report));

  if (!flags.execute || !flags.target) {
    log(`\n${dryRunNote(flags)}`);
    return;
  }
  if (problem()) {
    throw new Error(problem()!);
  }
  const db = initFirestore(flags.target, process.env);
  log(`\nWriting to ${flags.target === 'emulator' ? 'the emulator' : 'PRODUCTION'}...`);
  await writeDocs(db, ESCO_SKILLS_COLLECTION, payload.escoSkills, log);
  await writeDocs(db, UK_SOC_SKILLS_COLLECTION, payload.socSkills, log);
  log('Done.');
};

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : String(error));
    process.exit(1);
  });
}
