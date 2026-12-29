/**
 * The 2c skills import (openspec skills-data-import): ESCO v1.2.1 skills joined to the 412 UK SOC
 * 2020 unit groups by job title matched by meaning (local bge-small embeddings, cosine >= 0.85,
 * within the title's own ISCO-08 group, ISCO-08 join as the fallback), written to
 * `esco_skills` and `uk_soc_skills`. The model runs here only: the site reads the result.
 * With `--usa` (openspec us-cv-skills) it gives the 1,111 US SOC 2018 job groups the same ESCO
 * skills through the ESCO–O*NET crosswalk instead (`scripts/career-map/onet.ts`), written to
 * `usa_soc_skills`. Both work out each job's neighbour skills and a summary doc with the median.
 *
 *   pnpm import:esco                         dry run: build, check and report; touches no Firestore
 *   pnpm import:esco:emulator --execute      write to the local emulators (starts them if needed;
 *                                            stop `pnpm dev` first, its emulators export on exit)
 *   pnpm import:esco:production              dry run with .env loaded
 *   pnpm import:esco:production --execute    write to production
 *   pnpm import:esco:usa[:emulator|:production] [--execute]   the same for the US job groups
 *
 * Relative imports only: it runs under plain tsx (CODE_STANDARDS §8).
 */
import { cert, getApps, initializeApp } from 'firebase-admin/app';
import { getFirestore } from 'firebase-admin/firestore';
import type { Firestore } from 'firebase-admin/firestore';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { pinToSingleYear } from '../shared/utils/benchmarkYear';
import { isValidSocCode } from '../shared/utils/consumerAccount';
import type { ConsumerCountry } from '../shared/utils/consumerAccount';
import {
  buildCareerPaths,
  CORE_WEIGHT,
  ESCO_SKILLS_COLLECTION,
  ESCO_VERSION,
  escoSkillDocId,
  essentialCountOf,
  extractEscoSkillId,
  isUsUmbrellaSoc,
  medianCoreSkillCountOf,
  rankOtherRoles,
  skillImportanceOf,
  socConnectionsFor,
  socSkillsCollectionFor,
  socSkillsDocId,
  socSkillsSummaryDocId,
  usLinkExcluded
} from '../shared/utils/skills';
import type {
  CrosswalkMatchTier,
  EscoSkillDoc,
  NationalPayInfo,
  SocSkillEntry,
  SocSkillJoinMethod,
  SocSkillsDoc,
  SocSkillsSummaryDoc,
  SocTitleGroup
} from '../shared/utils/skills';
import { embedTexts } from './career-map/embed';
import {
  buildIscoProfiles,
  buildSocProfiles,
  buildTitleGroups,
  buildTitleProfiles,
  semanticTitleMatcher,
  skillLevelOf,
  titleKey
} from './career-map/map';
import type {
  EscoOccupation,
  EscoRelation,
  SocProfile,
  TitleGroupProfile,
  TitleMatcher,
  Vector
} from './career-map/map';
import {
  buildCrosswalkSocProfiles,
  buildUsGroupProfiles,
  onetToSoc2018Map,
  parseOnetCrosswalkCsv,
  usTitleSources
} from './career-map/onet';
import type { BlsDirectMatchTitle, CrosswalkCounts, UsSkillsProfile } from './career-map/onet';
import {
  IGNORED_ESCO_LABELS,
  loadBlsDirectMatchTitles,
  loadEscoBase,
  loadOnetFiles,
  loadSkillsSources
} from './career-map/sources';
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
/** Jobs whose Other roles for you (no CV: by their own skills) a dry run prints (openspec other-roles). */
const ROLE_SAMPLE_UNITS = ['2134', '5434', '6131'];
/** US jobs whose five roles the dry run prints: software developers, restaurant cooks, nurses. */
const US_ROLE_SAMPLE_GROUPS = ['15-1252', '35-2014', '29-1141'];
const US_SAMPLE_GROUPS = ['15-1252', '19-1099', '15-1250', '11-0000'];
// Define Your Path's samples (openspec define-your-path): software developer, chef, nurse,
// book-keeper, care worker and a job with no links, in each country
const PATH_SAMPLE_UNITS = ['2134', '5434', '2237', '4122', '6135', '2463'];
const US_PATH_SAMPLE_GROUPS = [
  '15-1252',
  '35-1011',
  '35-2014',
  '29-1141',
  '43-3031',
  '31-1120',
  '27-2041'
];
/** The US job groups a dry run or emulator import reads when it doesn't read production. */
const US_JOB_GROUPS_SEED = join(process.cwd(), '.emulator-seed/usa_job_groups.ndjson');
const USA_JOB_GROUPS_COLLECTION = 'usa_job_groups';
/** The official national pay a dry run or emulator import reads when it doesn't read production. */
const SALARY_BENCHMARKS_SEED = join(process.cwd(), '.emulator-seed/salary_benchmarks.ndjson');
const SALARY_BENCHMARKS_COLLECTION = 'salary_benchmarks';
const BENCHMARK_COUNTRY: Record<ConsumerCountry, 'UK' | 'USA'> = { uk: 'UK', usa: 'USA' };

type Target = 'emulator' | 'production';
export type ImportFlags = { execute: boolean; target: Target | null; country: ConsumerCountry };

const TARGET_NAMES: Record<Target, string> = { emulator: 'the emulator', production: 'production' };

/** What a dry run says it would take to write: a target and `--execute`, or just `--execute`. */
export const dryRunNote = (flags: Pick<ImportFlags, 'execute' | 'target'>): string =>
  flags.target
    ? `Dry run: nothing written. Add --execute to write to ${TARGET_NAMES[flags.target]}.`
    : 'Dry run: nothing written. Add --emulator or --production with --execute to write.';

/**
 * `--execute` writes and needs exactly one of `--emulator` or `--production`. A bare `--` is
 * ignored: `pnpm import:esco -- --emulator` passes it through to the script.
 */
export const parseImportFlags = (rawArgv: string[]): ImportFlags => {
  const argv = rawArgv.filter((arg) => arg !== '--');
  const known = new Set(['--execute', '--emulator', '--production', '--usa']);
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
  return { execute, target, country: argv.includes('--usa') ? 'usa' : 'uk' };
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

/** Each unit's job titles grouped by the ESCO occupations they match, by the same matcher. */
export const titleGroupsOfUnits = (
  sources: Pick<SkillsSources, 'units' | 'index' | 'relations'>,
  occupations: EscoOccupation[],
  vectors: Map<string, Vector>
): Map<string, TitleGroupProfile[]> =>
  buildTitleGroups(
    sources.units,
    sources.index.entries,
    semanticTitleMatcher(occupations, vectors, SEMANTIC_THRESHOLD),
    sources.relations
  );

/**
 * Each US job group's titles grouped by the ESCO occupations they match (openspec other-roles),
 * by the UK's matcher and grouping: a title is matched only with the occupations the crosswalk
 * links to its own group. Umbrella groups get none: they stand for other groups' jobs.
 */
export const usTitleGroupsOf = (
  groups: readonly { soc: string; title: string }[],
  titles: readonly BlsDirectMatchTitle[],
  linked: ReadonlyMap<string, UsSkillsProfile>,
  esco: { occupations: EscoOccupation[]; relations: EscoRelation[] },
  vectors: Map<string, Vector>
): Map<string, TitleGroupProfile[]> => {
  const socs = new Set(groups.map((group) => group.soc));
  const sources = usTitleSources(
    groups.filter((group) => !isUsUmbrellaSoc(group.soc, socs)),
    titles,
    linked,
    esco.occupations
  );
  return buildTitleGroups(
    sources.units,
    sources.entries,
    semanticTitleMatcher(sources.occupations, vectors, SEMANTIC_THRESHOLD),
    esco.relations
  );
};

const round = (value: number): number => Math.round(value * DECIMALS) / DECIMALS;

const essentialCount = (doc: SocSkillsDoc): number => essentialCountOf(doc.skills);

type DocOf<T> = { id: string; data: T };

export type ScoringView = { socSkills: DocOf<SocSkillsDoc>[]; summary: DocOf<SocSkillsSummaryDoc> };

export type ImportPayload = ScoringView & { escoSkills: DocOf<EscoSkillDoc>[] };

type SkillsProfile = {
  skills: Map<string, number>;
  essential: Map<string, number>;
  matchedShare: number;
  occupations: string[];
};

/**
 * One job's doc, for either country: rounded weights and shares, checked against the invariants,
 * highest weight first. Throws, before anything is written, if one breaks an invariant.
 */
export const socSkillsDocOf = (
  job: {
    country: ConsumerCountry;
    soc: string;
    title: string;
    major: number;
    skillLevel: number;
    method: SocSkillJoinMethod;
    matchTiers?: CrosswalkMatchTier[];
  },
  profile: SkillsProfile,
  skillsByUri: ReadonlyMap<string, EscoSkillRecord>,
  importedAt: string
): DocOf<SocSkillsDoc> => {
  const skills: SocSkillEntry[] = [...profile.skills].map(([uri, rawWeight]) => {
    const skill = skillsByUri.get(uri);
    if (!skill) {
      throw new Error(`SOC ${job.soc} lists a skill ESCO's skills file doesn't have: ${uri}`);
    }
    const weight = round(rawWeight);
    const essentialShare = round(profile.essential.get(uri) ?? 0);
    if (!(weight > 0 && weight <= 1)) {
      throw new Error(`SOC ${job.soc}: weight ${String(weight)} for ${uri} is outside (0, 1]`);
    }
    if (!(essentialShare >= 0 && essentialShare <= weight + 1 / DECIMALS)) {
      throw new Error(
        `SOC ${job.soc}: essential share ${String(essentialShare)} for ${uri} is outside [0, weight]`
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
    country: job.country,
    escoVersion: ESCO_VERSION,
    soc: job.soc,
    title: job.title,
    major: job.major,
    skillLevel: job.skillLevel,
    method: job.method,
    ...(job.matchTiers ? { matchTiers: job.matchTiers } : {}),
    matchedShare: round(profile.matchedShare),
    // from the stored, rounded weights: six occupations listing a skill as optional add up to
    // 0.49999999999999994, which is stored as 0.5 and must count (agy review run 2)
    coreSkillCount: skills.filter((skill) => skill.weight >= CORE_WEIGHT).length,
    occupations: profile.occupations,
    skills,
    importedAt
  };
  return { id: socSkillsDocId(job.soc), data };
};

/**
 * A unit's title groups as stored (openspec other-roles): each group's skills by id, essential
 * where at least half its occupations list them as essential, the rest desirable, each list
 * sorted. A group that matched no occupation keeps its titles alone and takes the unit's skills.
 * Skills ESCO's skills file doesn't have are left out, as they are from the unit's own list.
 */
export const socTitleGroupsOf = (
  groups: readonly TitleGroupProfile[],
  skillsByUri: ReadonlyMap<string, unknown>
): SocTitleGroup[] =>
  groups.map((group) => {
    if (group.occupations.length === 0) {
      return { titles: group.titles };
    }
    const essentialSkillIds: string[] = [];
    const desirableSkillIds: string[] = [];
    for (const uri of group.skills.keys()) {
      if (!skillsByUri.has(uri)) {
        continue;
      }
      const share = round(group.essential.get(uri) ?? 0);
      (skillImportanceOf(share) === 'essential' ? essentialSkillIds : desirableSkillIds).push(
        extractEscoSkillId(uri)
      );
    }
    return {
      titles: group.titles,
      essentialSkillIds: essentialSkillIds.sort(),
      desirableSkillIds: desirableSkillIds.sort()
    };
  });

/** Puts each unit's title groups on its doc; a unit with none gets an empty list. */
const withTitleGroups = (
  docs: DocOf<SocSkillsDoc>[],
  titleGroups: ReadonlyMap<string, readonly TitleGroupProfile[]> | undefined,
  skillsByUri: ReadonlyMap<string, unknown>
): DocOf<SocSkillsDoc>[] =>
  titleGroups
    ? docs.map((doc) => ({
        id: doc.id,
        data: {
          ...doc.data,
          titleGroups: socTitleGroupsOf(titleGroups.get(doc.data.soc) ?? [], skillsByUri)
        }
      }))
    : docs;

/**
 * What a CV score needs from every job, worked out once here so a score reads two docs instead of
 * the whole collection (openspec us-cv-skills, CODE_STANDARDS §7): each job's neighbour skills,
 * within its own country, and the country's summary doc with the general rating's median. Checks
 * each finished doc against `MAX_DOC_BYTES`.
 */
export const withScoringView = (
  docs: DocOf<SocSkillsDoc>[],
  country: ConsumerCountry,
  importedAt: string,
  nationalPay: ReadonlyMap<string, NationalPayInfo> = new Map()
): ScoringView => {
  const socs = new Set(docs.map((doc) => doc.data.soc));
  // job links (openspec job-links) come from the same pass over every pair as neighbour skills
  const { neighbours, links } = socConnectionsFor(
    docs.map((doc) => doc.data),
    {
      nationalPay: new Map([...nationalPay].map(([soc, pay]) => [soc, pay.nationalPay])),
      ...(country === 'usa' ? { excludeLink: usLinkExcluded(socs) } : {})
    }
  );
  const linked = docs.map((doc) => {
    const pay = nationalPay.get(doc.data.soc);
    const data: SocSkillsDoc = {
      ...doc.data,
      nationalPay: pay?.nationalPay ?? null,
      payYear: pay?.payYear ?? null,
      ...(country === 'usa' && isUsUmbrellaSoc(doc.data.soc, socs) ? { isUmbrella: true } : {}),
      neighbourSkills: neighbours.get(doc.data.soc) ?? [],
      links: links.get(doc.data.soc) ?? []
    };
    return { id: doc.id, data };
  });
  // each job's routes, rated and cut to the free five (openspec define-your-path), from the links
  // and pay just worked out, so a request never walks the links itself
  const nodes = new Map(linked.map((doc) => [doc.data.soc, doc.data]));
  const displayTitles = new Map<string, string>();
  const socSkills = linked.map((doc) => {
    const data: SocSkillsDoc = {
      ...doc.data,
      paths: buildCareerPaths(doc.data.soc, nodes, displayTitles)
    };
    const bytes = Buffer.byteLength(JSON.stringify(data));
    if (bytes > MAX_DOC_BYTES) {
      throw new Error(`SOC ${data.soc}'s doc is ${String(bytes)} bytes, over the limit`);
    }
    return { id: doc.id, data };
  });
  return {
    socSkills,
    summary: {
      id: socSkillsSummaryDocId(country),
      data: {
        country,
        escoVersion: ESCO_VERSION,
        medianCoreSkillCount: medianCoreSkillCountOf(docs.map((doc) => doc.data)),
        unitCount: docs.length,
        importedAt
      }
    }
  };
};

/** The docs to write. Throws, before anything is written, if one breaks an invariant. */
export const buildImportPayload = (
  sources: Pick<SkillsSources, 'units' | 'skills'>,
  profiles: Map<string, SocProfile>,
  importedAt: string,
  nationalPay?: ReadonlyMap<string, NationalPayInfo>,
  titleGroups?: ReadonlyMap<string, readonly TitleGroupProfile[]>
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
  const docs = sources.units.map((unit) => {
    const profile = profiles.get(unit.soc);
    if (!profile) {
      throw new Error(`No skills profile for SOC ${unit.soc}`);
    }
    if (profile.method === 'isco') {
      throw new Error(`SOC ${unit.soc} came from the plain ISCO join, not the title join`);
    }
    return socSkillsDocOf(
      {
        country: 'uk',
        soc: unit.soc,
        title: unit.title,
        major: unit.major,
        skillLevel: skillLevelOf(unit.major),
        method: profile.method
      },
      profile,
      skillsByUri,
      importedAt
    );
  });
  return {
    escoSkills,
    ...withScoringView(
      withTitleGroups(docs, titleGroups, skillsByUri),
      'uk',
      importedAt,
      nationalPay
    )
  };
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

/** A US job group as `usa_job_groups` holds it: its code and BLS title. */
export type UsJobGroup = { soc: string; title: string };

/** `.emulator-seed/usa_job_groups.ndjson`: one `{ id, data: { group_name } }` per line. */
export const parseUsJobGroupsNdjson = (text: string): UsJobGroup[] =>
  text
    .split('\n')
    .filter((line) => line.trim() !== '')
    .map((line) => {
      const { id, data } = JSON.parse(line) as { id: string; data: { group_name?: string } };
      return { soc: id, title: String(data.group_name ?? '').trim() };
    });

/**
 * The US docs: every `usa_job_groups` code gets one, from its crosswalk profile or its wider
 * group's (`buildUsGroupProfiles`), plus the US summary doc. ESCO's skill docs are shared with the
 * UK import and aren't written again.
 */
export const buildUsImportPayload = (
  groups: UsJobGroup[],
  skills: EscoSkillRecord[],
  profiles: ReadonlyMap<string, UsSkillsProfile>,
  importedAt: string,
  nationalPay?: ReadonlyMap<string, NationalPayInfo>,
  titleGroups?: ReadonlyMap<string, readonly TitleGroupProfile[]>
): ScoringView => {
  const skillsByUri = new Map(skills.map((skill) => [skill.conceptUri, skill]));
  const socs = new Set(groups.map((group) => group.soc));
  if (socs.size !== groups.length) {
    throw new Error(
      `Expected distinct US job groups, got ${String(socs.size)} of ${String(groups.length)}`
    );
  }
  const docs = groups.map((group) => {
    const profile = profiles.get(group.soc);
    if (!profile) {
      throw new Error(`No skills profile for US job group ${group.soc}`);
    }
    return socSkillsDocOf(
      {
        country: 'usa',
        soc: group.soc,
        title: group.title,
        major: Number(group.soc.slice(0, 2)),
        // UK SOC skill levels don't apply; O*NET Job Zones are out of scope (openspec us-cv-skills)
        skillLevel: 0,
        method: profile.method,
        ...(profile.matchTiers ? { matchTiers: profile.matchTiers } : {})
      },
      profile,
      skillsByUri,
      importedAt
    );
  });
  return withScoringView(
    withTitleGroups(docs, titleGroups, skillsByUri),
    'usa',
    importedAt,
    nationalPay
  );
};

/** A `salary_benchmarks` record as the import reads it. */
export type BenchmarkRow = {
  id_code?: unknown;
  year?: number;
  salary?: unknown;
  country?: unknown;
};

/** `.emulator-seed/salary_benchmarks.ndjson`: one `{ id, data }` per line, this country's only. */
export const parseSalaryBenchmarksNdjson = (
  text: string,
  country: ConsumerCountry
): BenchmarkRow[] =>
  text
    .split('\n')
    .filter((line) => line.trim() !== '')
    .map((line) => (JSON.parse(line) as { data: BenchmarkRow }).data)
    .filter((row) => row.country === BENCHMARK_COUNTRY[country]);

/**
 * Each job's official national median: its newest year's record, as the site picks it
 * (`pickYear` in `server/utils/engine/baselines.ts`), kept only when that record has a salary.
 * ASHE for the UK, BLS for the US; never adverts (CODE_STANDARDS §9.9).
 */
export const nationalPayFromDocs = (
  rows: readonly BenchmarkRow[],
  country: ConsumerCountry
): Map<string, NationalPayInfo> => {
  const byCode = new Map<string, BenchmarkRow[]>();
  for (const row of rows) {
    if (row.country === BENCHMARK_COUNTRY[country] && isValidSocCode(row.id_code, country)) {
      byCode.set(row.id_code, [...(byCode.get(row.id_code) ?? []), row]);
    }
  }
  const pay = new Map<string, NationalPayInfo>();
  for (const [soc, records] of byCode) {
    const newest = pinToSingleYear(records)[0];
    if (newest && typeof newest.salary === 'number' && newest.salary > 0 && newest.year) {
      pay.set(soc, { nationalPay: newest.salary, payYear: newest.year });
    }
  }
  return pay;
};

const median = (values: number[]): number => {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted.length ? sorted[Math.floor((sorted.length - 1) / 2)]! : 0;
};

/** The pay and link lines both summaries print. */
export const linkSummaryLines = (docs: SocSkillsDoc[]): string[] => {
  const withPay = docs.filter((doc) => doc.nationalPay);
  const years =
    [...new Set(withPay.map((doc) => doc.payYear ?? 0))].sort((a, b) => a - b).join(', ') || 'none';
  const noLinks = docs.filter((doc) => !doc.links?.length).map((doc) => doc.soc);
  return [
    `  national pay: ${String(withPay.length)} with a figure (years ${years}), ${String(docs.length - withPay.length)} without`,
    `  job links: median ${String(median(docs.map((doc) => doc.links?.length ?? 0)))}, ${String(noLinks.length)} with none${noLinks.length ? `: ${noLinks.slice(0, 12).join(', ')}${noLinks.length > 12 ? ', …' : ''}` : ''}`,
    ...(docs.some((doc) => doc.isUmbrella)
      ? [
          `  umbrella groups (never a link target): ${String(docs.filter((doc) => doc.isUmbrella).length)}`
        ]
      : [])
  ];
};

/**
 * The paths' report (openspec define-your-path): how many routes each job has beyond its free five
 * and to how many jobs, the free fives' ratings, and each sample job's free five with its
 * ratings, for Josh to check before production.
 */
export const pathSummaryLines = (
  docs: readonly SocSkillsDoc[],
  samples: readonly string[]
): string[] => {
  const withPaths = docs.filter((doc) => (doc.paths?.free.length ?? 0) > 0);
  const free = withPaths.flatMap((doc) => doc.paths!.free);
  const labels = (label: string): number => free.filter((path) => path.label === label).length;
  const routes = withPaths.map((doc) => doc.paths!.free.length + doc.paths!.moreRoutes);
  const lines = [
    `  paths: ${String(withPaths.length)} jobs with paths, ${String(docs.length - withPaths.length)} without; routes median ${String(median(routes))}, max ${String(Math.max(0, ...routes))}; ${String(routes.filter((count) => count < 10).length)} jobs with under 10`,
    `  free paths: ${String(free.length)} (strong ${String(labels('strong'))}, good ${String(labels('good'))}, possible ${String(labels('possible'))})`
  ];
  const bySoc = new Map(docs.map((doc) => [doc.soc, doc]));
  for (const soc of samples) {
    const doc = bySoc.get(soc);
    if (!doc) {
      continue;
    }
    const paths = doc.paths ?? { free: [], moreRoutes: 0, moreEndJobs: 0 };
    lines.push(
      `  paths for ${soc} ${doc.title}: ${paths.free.length ? `${String(paths.moreRoutes)} more, to ${String(paths.moreEndJobs)} jobs` : 'none'}`,
      ...paths.free.map(
        (path) =>
          `    ${path.score.toFixed(2)} ${path.label.padEnd(8)} ${path.steps.map((step) => `${step.title} (${step.soc})`).join(' → ')}${path.nationalGainPct === null ? '' : `, pay ${path.nationalGainPct >= 0 ? '+' : ''}${String(Math.round(path.nationalGainPct * 100))}%`}`
      )
    );
  }
  return lines;
};

const linkSample = (doc: SocSkillsDoc): string =>
  `    links: ${
    (doc.links ?? [])
      .slice(0, 4)
      .map(
        (link) =>
          `${link.soc} ${link.title} (${link.overlap.toFixed(2)}${link.payChangePct === null ? '' : `, pay ${link.payChangePct >= 0 ? '+' : ''}${String(Math.round(link.payChangePct * 100))}%`})`
      )
      .join('; ') || 'none'
  }`;

const sizeOf = (docs: DocOf<object>[]): { total: number; largest: number } => {
  const sizes = docs.map((doc) => Buffer.byteLength(JSON.stringify(doc.data)));
  return { total: sizes.reduce((sum, size) => sum + size, 0), largest: Math.max(0, ...sizes) };
};

const megabytes = (bytes: number): string => `${(bytes / 1e6).toFixed(1)} MB`;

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
    `  median core skills: ${String(payload.summary.data.medianCoreSkillCount)}`,
    ...linkSummaryLines(docs),
    ...titleSummaryLines(docs, ROLE_SAMPLE_UNITS),
    ...pathSummaryLines(docs, PATH_SAMPLE_UNITS),
    `  size: ${megabytes(sizeOf(payload.socSkills).total)} in all, largest doc ${String(Math.round(sizeOf(payload.socSkills).largest / 1024))} KB`,
    '',
    'Samples:',
    ...docs
      .filter((doc) => SAMPLE_UNITS.includes(doc.soc))
      .map((doc) => `${sampleLine(doc)}\n${linkSample(doc)}`),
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

/**
 * The title groups' report (openspec other-roles): how many jobs have titles, how many groups and
 * titles in all, how many took their job's skills, and each sample job's five roles for a user
 * with no CV (by their own job's skills), so a long-listed fallback group visibly winning on
 * count is caught before production.
 */
export const titleSummaryLines = (
  docs: readonly SocSkillsDoc[],
  samples: readonly string[]
): string[] => {
  const groups = docs.flatMap((doc) => doc.titleGroups ?? []);
  const bySoc = new Map(docs.map((doc) => [doc.soc, doc]));
  const fallback = groups.filter((group) => !group.essentialSkillIds && !group.desirableSkillIds);
  const none = docs.filter((doc) => (doc.titleGroups ?? []).length === 0).map((doc) => doc.soc);
  const lines = [
    `  title groups: ${String(groups.length)} (${String(groups.reduce((sum, group) => sum + group.titles.length, 0))} titles) on ${String(docs.length - none.length)} jobs; ${String(fallback.length)} take their job's skills`,
    `  jobs with no titles: ${String(none.length)}${none.length > 0 && none.length <= 12 ? ` (${none.join(', ')})` : ''}`
  ];
  for (const soc of samples) {
    const doc = bySoc.get(soc);
    if (!doc) {
      continue;
    }
    const roles = rankOtherRoles({
      groups: (doc.links ?? []).flatMap((link) => {
        const linked = bySoc.get(link.soc);
        return linked
          ? [
              {
                soc: linked.soc,
                title: linked.title,
                linkOverlap: link.overlap,
                skills: linked.skills,
                titleGroups: linked.titleGroups ?? []
              }
            ]
          : [];
      }),
      userGroupSkills: doc.skills,
      cvSkills: null
    });
    lines.push(
      `  roles for ${soc} ${doc.title}: ${roles.map((role) => `${role.title} (${role.soc})`).join(', ') || 'none'}`
    );
  }
  return lines;
};

/** The US dry run's report: crosswalk counts, join methods, sizes and sample groups. */
export const renderUsSummary = (view: ScoringView, counts: CrosswalkCounts): string => {
  const docs = view.socSkills.map((doc) => doc.data);
  const by = (method: SocSkillJoinMethod): number =>
    docs.filter((doc) => doc.method === method).length;
  const size = sizeOf(view.socSkills);
  return [
    `ESCO–O*NET crosswalk: ${String(counts.links)} links (${String(counts.skippedExactIsco)} exactISCO and ${String(counts.skippedMissingUris)} not in ESCO ${ESCO_VERSION} skipped)`,
    `  linked 2018 SOC codes: ${String(counts.close + counts.broad)} (${String(counts.close)} close, ${String(counts.broad)} broad only)`,
    `US job groups: ${String(docs.length)}`,
    `  crosswalk-close  ${String(by('crosswalk-close')).padStart(5)}`,
    `  crosswalk-broad  ${String(by('crosswalk-broad')).padStart(5)}`,
    `  group-fallback   ${String(by('group-fallback')).padStart(5)}`,
    `  with 5+ essential ${String(docs.filter((doc) => essentialCount(doc) >= 5).length).padStart(4)}`,
    `  with no skills: ${
      docs
        .filter((doc) => doc.skills.length === 0)
        .map((doc) => doc.soc)
        .join(', ') || 'none'
    }`,
    `  median core skills: ${String(view.summary.data.medianCoreSkillCount)}`,
    ...linkSummaryLines(docs),
    ...(docs.some((doc) => doc.titleGroups) ? titleSummaryLines(docs, US_ROLE_SAMPLE_GROUPS) : []),
    ...pathSummaryLines(docs, US_PATH_SAMPLE_GROUPS),
    `  size: ${megabytes(size.total)} in all, largest doc ${String(Math.round(size.largest / 1024))} KB`,
    '',
    'Samples:',
    ...docs
      .filter((doc) => US_SAMPLE_GROUPS.includes(doc.soc))
      .map(
        (doc) =>
          `${sampleLine(doc)}\n    neighbour skills: ${String(doc.neighbourSkills?.length ?? 0)}\n${linkSample(doc)}`
      )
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

/** The US job groups: production's own when the target is production, else the seed file. */
const loadUsJobGroups = async (flags: ImportFlags): Promise<UsJobGroup[]> => {
  if (flags.target === 'production') {
    // read-only, with or without --execute, so the dry run previews exactly what --execute writes
    const snapshot = await initFirestore('production', process.env)
      .collection(USA_JOB_GROUPS_COLLECTION)
      .select('group_name')
      .get();
    return snapshot.docs.map((doc) => ({
      soc: doc.id,
      title: String(doc.get('group_name') ?? '').trim()
    }));
  }
  if (!existsSync(US_JOB_GROUPS_SEED)) {
    throw new Error(`${US_JOB_GROUPS_SEED} is missing: run \`pnpm seed:pull\` first.`);
  }
  return parseUsJobGroupsNdjson(readFileSync(US_JOB_GROUPS_SEED, 'utf8'));
};

/**
 * Official national pay for the job links: production's own `salary_benchmarks` when the target is
 * production (read-only, with or without --execute), else the seed file.
 */
const loadNationalPay = async (flags: ImportFlags): Promise<Map<string, NationalPayInfo>> => {
  if (flags.target === 'production') {
    const snapshot = await initFirestore('production', process.env)
      .collection(SALARY_BENCHMARKS_COLLECTION)
      .where('country', '==', BENCHMARK_COUNTRY[flags.country])
      .select('id_code', 'year', 'salary', 'country')
      .get();
    return nationalPayFromDocs(
      snapshot.docs.map((doc) => doc.data() as BenchmarkRow),
      flags.country
    );
  }
  if (!existsSync(SALARY_BENCHMARKS_SEED)) {
    throw new Error(`${SALARY_BENCHMARKS_SEED} is missing: run \`pnpm seed:pull\` first.`);
  }
  return nationalPayFromDocs(
    parseSalaryBenchmarksNdjson(readFileSync(SALARY_BENCHMARKS_SEED, 'utf8'), flags.country),
    flags.country
  );
};

/** The UK import: the title join by meaning (a minute of local embedding), then ESCO's skills. */
const ukPayload = async (
  flags: ImportFlags,
  log: (line: string) => void
): Promise<ImportPayload> => {
  const nationalPay = await loadNationalPay(flags);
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
  const payload = buildImportPayload(
    sources,
    joinUnits(sources, occupations, vectors),
    importedAt,
    nationalPay,
    titleGroupsOfUnits(sources, occupations, vectors)
  );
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
  return payload;
};

/** The US import: the crosswalk join and wider-group fallback over every US job group. */
const usPayload = async (flags: ImportFlags, log: (line: string) => void): Promise<ScoringView> => {
  const esco = loadEscoBase(IGNORED_ESCO_LABELS);
  const { crosswalkCsv, soc2019Rows } = loadOnetFiles();
  const { profiles, counts } = buildCrosswalkSocProfiles(
    parseOnetCrosswalkCsv(crosswalkCsv),
    onetToSoc2018Map(soc2019Rows),
    esco.occupations,
    esco.relations
  );
  const groups = await loadUsJobGroups(flags);
  // the job titles, matched by meaning as the UK's are (a minute of local embedding, cached)
  const titles = loadBlsDirectMatchTitles();
  const vectors = await embedTexts(
    [
      ...titles.map((title) => titleKey(title.title)).filter(Boolean),
      ...esco.occupations.flatMap((occupation) => occupation.labels)
    ],
    RESULTS_DIR
  );
  const view = buildUsImportPayload(
    groups,
    esco.skills,
    buildUsGroupProfiles(groups, profiles),
    new Date().toISOString(),
    await loadNationalPay(flags),
    usTitleGroupsOf(groups, titles, profiles, esco, vectors)
  );
  log(renderUsSummary(view, counts));
  return view;
};

const main = async (): Promise<void> => {
  const flags = parseImportFlags(process.argv.slice(2));
  const log = (line: string): void => console.log(line);

  if (flags.execute && flags.target === 'emulator' && !process.env.FIRESTORE_EMULATOR_HOST) {
    // like `pnpm seed:emulator`: run inside the emulators, which export to .emulator-data on exit
    process.exitCode = await runInEmulators('tsx', [
      'scripts/import-esco-skills.ts',
      '--emulator',
      '--execute',
      ...(flags.country === 'usa' ? ['--usa'] : [])
    ]);
    return;
  }
  // checked before the minute of embedding, and again before any write
  const problem = (): string | null =>
    flags.target === 'emulator'
      ? emulatorProblem(process.env)
      : flags.target === 'production'
        ? productionProblem(process.env)
        : null;
  // a production dry run reads production too (job groups, pay), so it needs the same checks
  if ((flags.execute || flags.target === 'production') && problem()) {
    throw new Error(problem()!);
  }

  // only the UK import writes ESCO's skill docs: the US one shares them
  const payload: ScoringView & Partial<Pick<ImportPayload, 'escoSkills'>> =
    flags.country === 'usa' ? await usPayload(flags, log) : await ukPayload(flags, log);

  if (!flags.execute || !flags.target) {
    log(`\n${dryRunNote(flags)}`);
    return;
  }
  if (problem()) {
    throw new Error(problem()!);
  }
  const db = initFirestore(flags.target, process.env);
  const collection = socSkillsCollectionFor(flags.country);
  log(`\nWriting to ${flags.target === 'emulator' ? 'the emulator' : 'PRODUCTION'}...`);
  if (payload.escoSkills) {
    await writeDocs(db, ESCO_SKILLS_COLLECTION, payload.escoSkills, log);
  }
  await writeDocs(db, collection, [...payload.socSkills, payload.summary], log);
  log('Done.');
};

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : String(error));
    process.exit(1);
  });
}
