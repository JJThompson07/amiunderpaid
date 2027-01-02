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
 *   pnpm import:esco -- --fetch-rpr          save the UK Regulated Professions Register's pages
 *                                            to ~/amiunderpaid-data (the only network step)
 *
 * Each job's doc also carries its whole tree of routes and whether it can't be done without a
 * licence or required qualification (openspec paths-whole-tree-data): the US from the Department
 * of Labor's licence data, the UK from the register (also written to `uk_regulated_professions`).
 *
 * Relative imports only: it runs under plain tsx (CODE_STANDARDS §8).
 */
import { cert, getApps, initializeApp } from 'firebase-admin/app';
import { getFirestore } from 'firebase-admin/firestore';
import type { Firestore } from 'firebase-admin/firestore';
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { pinToSingleYear } from '../shared/utils/benchmarkYear';
import { isValidSocCode } from '../shared/utils/consumerAccount';
import type { ConsumerCountry } from '../shared/utils/consumerAccount';
import { minorGroupCodeOf, PATH_FAMILY_COLOURS } from '../shared/utils/pathGroups';
import {
  buildCareerPaths,
  CORE_WEIGHT,
  ESCO_SKILLS_COLLECTION,
  ESCO_VERSION,
  escoSkillDocId,
  essentialCountOf,
  evaluateTreeRoute,
  extractEscoSkillId,
  isUsUmbrellaSoc,
  medianCoreSkillCountOf,
  rankOtherRoles,
  skillImportanceOf,
  socConnectionsFor,
  socSkillsCollectionFor,
  socSkillsDocId,
  socSkillsFamiliesDocId,
  socSkillsSummaryDocId,
  splitEssentialSkillsParts,
  UK_REGULATED_PROFESSIONS_COLLECTION,
  usLinkExcluded
} from '../shared/utils/skills';
import type {
  CrosswalkMatchTier,
  EscoSkillDoc,
  NationalPayInfo,
  SocEssentialSkillsPartDoc,
  SocJobFamiliesDoc,
  SocSkillEntry,
  SocSkillJoinMethod,
  SocSkillsDoc,
  SocSkillsSummaryDoc,
  SocTitleGroup,
  TreeRequirementReason,
  TreeRouteFacts,
  UkRegulatedProfessionDoc
} from '../shared/utils/skills';
import { embedTexts } from './career-map/embed';
import {
  parseRprSearchHtml,
  RPR_REGULATION_TYPES,
  rprSearchUrl,
  ukHardRequirements,
  usHardRequirements
} from './career-map/hardRequirements';
import type {
  ChangedExample,
  UkRequirementReport,
  UsRequirementReport
} from './career-map/hardRequirements';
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
  loadRegulatedProfessionsHtml,
  loadSkillsSources,
  loadUkMinorGroups,
  loadUsLicenceTables,
  loadUsMinorGroups,
  RPR_SOURCE_DIR,
  rprSnapshotPath
} from './career-map/sources';
import type { EscoSkillRecord, SkillsSources } from './career-map/sources';
import { runInEmulators } from './dev-emulated';

/** Cosine similarity a title needs to take an ESCO occupation (career map test, 18 Dec 2026). */
export const SEMANTIC_THRESHOLD = 0.85;
export const UNIT_COUNT = 412;
export const BATCH_LIMIT = 500;
/**
 * A batch also stays under 4 MB of JSON: Firestore refuses a commit over about 10 MiB with
 * "Transaction too big", and the 412 unit docs come to about 11 MB (the first production import,
 * 18 Dec 2026). Firestore counts a doc bigger than its JSON (8 bytes a number, field names and
 * overheads on every small field), so 8 MB of tree-heavy US docs failed (paths-whole-tree-data,
 * 30 Dec 2026): keep the margin wide. The emulator doesn't enforce the limit.
 */
export const BATCH_BYTES = 4 * 1024 * 1024;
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
export type ImportFlags = {
  execute: boolean;
  target: Target | null;
  country: ConsumerCountry;
  /** Save the UK register's pages to ~/amiunderpaid-data, and do nothing else. */
  fetchRpr: boolean;
};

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
  const known = new Set(['--execute', '--emulator', '--production', '--usa', '--fetch-rpr']);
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
  const fetchRpr = argv.includes('--fetch-rpr');
  if (fetchRpr && argv.length > 1) {
    throw new Error('--fetch-rpr runs on its own.');
  }
  return { execute, target, country: argv.includes('--usa') ? 'usa' : 'uk', fetchRpr };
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

export type ScoringView = {
  socSkills: DocOf<SocSkillsDoc>[];
  summary: DocOf<SocSkillsSummaryDoc>;
  /** Every job's essential skills, once, split into part docs (openspec paths-gaps-and-report). */
  essentialSkillParts: DocOf<SocEssentialSkillsPartDoc>[];
};

/** The country's job family names (openspec paths-grouped-web), and what the import checked. */
export type FamiliesView = { families: DocOf<SocJobFamiliesDoc>; familyLines: string[] };

/**
 * The families doc: every official minor group's name, once, for the grouped paths web (openspec
 * paths-grouped-web). Checks every job against it: each must map to a family that has a name and a
 * colour in `PATH_FAMILY_COLOURS`. Only a major or root group (`11-0000`, never a step on a route)
 * has no family. A gap is reported here, at import, never on a request: a family with no colour is
 * drawn in stone, and one with no name shows no title.
 */
export const buildFamiliesView = (
  country: ConsumerCountry,
  names: ReadonlyMap<string, string>,
  socs: readonly string[],
  importedAt: string
): FamiliesView => {
  const families = Object.fromEntries(names);
  const withoutFamily: string[] = [];
  const unnamed = new Set<string>();
  const uncoloured = new Set<string>();
  for (const soc of socs) {
    const code = minorGroupCodeOf(soc, country, families);
    if (!code) {
      withoutFamily.push(soc);
      continue;
    }
    if (!names.has(code)) {
      unnamed.add(code);
    }
    if (!PATH_FAMILY_COLOURS[country][code]) {
      uncoloured.add(code);
    }
  }
  // a new family in the source files is caught here even before any job is in it
  for (const code of names.keys()) {
    if (!PATH_FAMILY_COLOURS[country][code]) {
      uncoloured.add(code);
    }
  }
  const [major, other] = [
    withoutFamily.filter((soc) => /^\d{2}-0000$/.test(soc)),
    withoutFamily.filter((soc) => !/^\d{2}-0000$/.test(soc))
  ];
  const list = (codes: Iterable<string>): string => [...codes].sort().join(', ') || 'none';
  return {
    families: {
      id: socSkillsFamiliesDocId(country),
      data: { country, escoVersion: ESCO_VERSION, families, importedAt }
    },
    familyLines: [
      `  job families: ${String(names.size)} names, ${String(socs.length - withoutFamily.length)} of ${String(socs.length)} jobs in one`,
      ...(major.length
        ? [`    no family (major or root groups, never on a route): ${String(major.length)}`]
        : []),
      `    jobs with no family: ${list(other)}`,
      `    families with no name: ${list(unnamed)}`,
      `    families with no colour (drawn in stone): ${list(uncoloured)}`
    ]
  };
};

export type ImportPayload = ScoringView & {
  escoSkills: DocOf<EscoSkillDoc>[];
  /** The UK register's entries (openspec paths-whole-tree-data). */
  regulatedProfessions?: DocOf<UkRegulatedProfessionDoc>[];
};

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
 * within its own country, and the country's summary doc with the general rating's median, plus
 * every job's essential skills once in split part docs for the skill gaps (6d-2b). Checks
 * each finished doc against `MAX_DOC_BYTES`. `requirements` (SOC → why) marks the jobs that need
 * a licence or required qualification, before the paths are built from them.
 */
export const withScoringView = (
  docs: DocOf<SocSkillsDoc>[],
  country: ConsumerCountry,
  importedAt: string,
  nationalPay: ReadonlyMap<string, NationalPayInfo> = new Map(),
  requirements?: ReadonlyMap<string, readonly string[]>,
  requirementDetails?: ReadonlyMap<string, readonly TreeRequirementReason[]>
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
      links: links.get(doc.data.soc) ?? [],
      ...(requirements && {
        hasHardRequirement: requirements.has(doc.data.soc),
        requirementSources: [...(requirements.get(doc.data.soc) ?? [])]
      }),
      // the reasons as data for the page (openspec paths-unlock); the tree copies them onto flagged jobs
      ...(requirements?.has(doc.data.soc) &&
        requirementDetails?.get(doc.data.soc)?.length && {
          requirementDetails: [...requirementDetails.get(doc.data.soc)!]
        })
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
  const essentialSkillParts = splitEssentialSkillsParts(
    docs.map((doc) => doc.data),
    country,
    importedAt
  );
  return {
    socSkills,
    summary: {
      id: socSkillsSummaryDocId(country),
      data: {
        country,
        escoVersion: ESCO_VERSION,
        medianCoreSkillCount: medianCoreSkillCountOf(docs.map((doc) => doc.data)),
        unitCount: docs.length,
        essentialSkillsParts: essentialSkillParts.length,
        importedAt
      }
    },
    essentialSkillParts
  };
};

/** The docs to write. Throws, before anything is written, if one breaks an invariant. */
export const buildImportPayload = (
  sources: Pick<SkillsSources, 'units' | 'skills'>,
  profiles: Map<string, SocProfile>,
  importedAt: string,
  nationalPay?: ReadonlyMap<string, NationalPayInfo>,
  titleGroups?: ReadonlyMap<string, readonly TitleGroupProfile[]>,
  requirements?: ReadonlyMap<string, readonly string[]>,
  requirementDetails?: ReadonlyMap<string, readonly TreeRequirementReason[]>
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
      nationalPay,
      requirements,
      requirementDetails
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
  titleGroups?: ReadonlyMap<string, readonly TitleGroupProfile[]>,
  requirements?: ReadonlyMap<string, readonly string[]>,
  requirementDetails?: ReadonlyMap<string, readonly TreeRequirementReason[]>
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
    nationalPay,
    requirements,
    requirementDetails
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

const kilobytes = (bytes: number): string => `${(bytes / 1024).toFixed(1)} KB`;

const percentile = (values: number[], share: number): number => {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted.length
    ? sorted[Math.min(sorted.length - 1, Math.floor(share * sorted.length))]!
    : 0;
};

// the filters' facts come from the page's own helper, so the dry run counts what the page shows
const routeFacts = (doc: SocSkillsDoc): TreeRouteFacts[] => {
  const tree = doc.paths?.tree;
  return (tree?.r ?? []).map((route) => evaluateTreeRoute(route, tree!.j, doc.nationalPay ?? null));
};

/**
 * The 6d decisions' free filters, as the page runs them on a stored tree (`factsPassFilters` with
 * one filter on), for the dry run's counts.
 */
export const TREE_FILTERS: readonly [string, (route: TreeRouteFacts) => boolean][] = [
  ['Biggest pay cut on the way <= 10%', (route: TreeRouteFacts): boolean => route.maxDip <= 0.1],
  ['Biggest pay cut on the way <= 20%', (route: TreeRouteFacts): boolean => route.maxDip <= 0.2],
  ['Biggest pay cut on the way <= 30%', (route: TreeRouteFacts): boolean => route.maxDip <= 0.3],
  ['Biggest pay cut on the way <= 40%', (route: TreeRouteFacts): boolean => route.maxDip <= 0.4],
  [
    'Same pay or more at the end',
    (route: TreeRouteFacts): boolean => route.gain !== null && route.gain >= 0
  ],
  ['No managing people', (route: TreeRouteFacts): boolean => !route.managing],
  ['Fewer big changes (at most one)', (route: TreeRouteFacts): boolean => route.bigChanges <= 1],
  ['No hard requirements', (route: TreeRouteFacts): boolean => !route.hard]
];

/**
 * The whole trees' report (openspec paths-whole-tree-data): their size, and how many routes each
 * free filter leaves (median per job, and jobs left with none), over the jobs that aren't
 * umbrella groups.
 */
export const treeSummaryLines = (docs: readonly SocSkillsDoc[]): string[] => {
  const withTree = docs.filter((doc) => doc.paths?.tree && !doc.isUmbrella);
  const treeBytes = docs
    .filter((doc) => doc.paths?.tree)
    .map((doc) => Buffer.byteLength(JSON.stringify(doc.paths!.tree)));
  // what the requirement reasons (`q`) add to the trees (openspec paths-unlock)
  const withoutReasons = docs
    .filter((doc) => doc.paths?.tree)
    .map((doc) =>
      Buffer.byteLength(
        JSON.stringify({
          ...doc.paths!.tree,
          j: Object.fromEntries(
            Object.entries(doc.paths!.tree!.j).map(([soc, job]) => {
              const { q: _, ...rest } = job;
              return [soc, rest];
            })
          )
        })
      )
    );
  const facts = withTree.map(routeFacts);
  return [
    `  whole trees: ${String(treeBytes.length)} jobs; tree median ${kilobytes(median(treeBytes))}, p90 ${kilobytes(percentile(treeBytes, 0.9))}, max ${kilobytes(Math.max(0, ...treeBytes))}; routes median ${String(median(facts.map((routes) => routes.length)))} over ${String(withTree.length)} jobs that aren't umbrella groups`,
    `  hard requirements: ${String(docs.filter((doc) => doc.hasHardRequirement).length)} jobs flagged`,
    `  reasons on the trees: median ${kilobytes(median(treeBytes) - median(withoutReasons))} added (without them median ${kilobytes(median(withoutReasons))}, max ${kilobytes(Math.max(0, ...withoutReasons))})`,
    ...TREE_FILTERS.map(([name, keep]) => {
      const left = facts.map((routes) => routes.filter(keep).length);
      return `    ${name.padEnd(36)} median ${String(median(left)).padStart(4)} routes left, ${String(left.filter((count) => count === 0).length).padStart(4)} jobs with none`;
    })
  ];
};

/** A stored free path as the changed-paths report prints it. */
const chainOf = (path: { steps: { title: string }[] }): string =>
  path.steps.map((step) => step.title).join(' → ');

/**
 * Every job whose free five change against what's stored now (openspec paths-whole-tree-data:
 * the closest move's place changes what live accounts see), each route taken out and put in,
 * for Josh to check before production.
 */
export const changedFreePathsLines = (
  docs: readonly SocSkillsDoc[],
  stored: ReadonlyMap<string, readonly string[]> | null
): string[] => {
  if (!stored) {
    return ['  changed free fives: no stored docs to compare against'];
  }
  const lines: string[] = [];
  for (const doc of docs) {
    const before = stored.get(doc.soc) ?? [];
    const after = (doc.paths?.free ?? []).map(chainOf);
    const out = before.filter((chain) => !after.includes(chain));
    const added = after.filter((chain) => !before.includes(chain));
    if (out.length || added.length) {
      lines.push(
        `    ${doc.soc} ${doc.title}`,
        ...out.map((chain) => `      - ${chain}`),
        ...added.map((chain) => `      + ${chain}`)
      );
    }
  }
  return [
    `  changed free fives: ${String(lines.filter((line) => !line.startsWith('      ')).length)} jobs`,
    ...lines
  ];
};

/** The stored free fives of a seed file or a collection's docs, as chains of titles. */
export const storedFreePaths = (
  docs: readonly Pick<SocSkillsDoc, 'soc' | 'paths'>[]
): Map<string, string[]> =>
  new Map(docs.map((doc) => [doc.soc, (doc.paths?.free ?? []).map(chainOf)]));

const titleOfSoc = (docs: readonly SocSkillsDoc[]): Map<string, string> =>
  new Map(docs.map((doc) => [doc.soc, doc.title]));

/**
 * The UK hard requirements' report: every flagged group and why, legal requirements apart from
 * professional bodies; the register entries that cover only some of a group's jobs; and any
 * entry the hand-checked table doesn't know.
 */
export const ukRequirementLines = (
  docs: readonly SocSkillsDoc[],
  report: UkRequirementReport
): string[] => {
  const titles = titleOfSoc(docs);
  const flagged = [...report.sources].sort(([a], [b]) => a.localeCompare(b));
  const isBody = (why: readonly string[]): boolean =>
    why.every((line) => line.startsWith('Professional body'));
  const legal = flagged.filter(([, why]) => !isBody(why));
  const bodies = flagged.filter(([, why]) => isBody(why));
  return [
    `UK hard requirements: ${String(flagged.length)} groups (${String(legal.length)} legal, ${String(bodies.length)} professional body only); register: ${String(report.docs.length)} entries`,
    '  legal requirements:',
    ...legal.map(([soc, why]) => `    ${soc} ${titles.get(soc) ?? ''}: ${why.join('; ')}`),
    '  professional bodies (expected, not required by law):',
    ...bodies.map(([soc, why]) => `    ${soc} ${titles.get(soc) ?? ''}: ${why.join('; ')}`),
    `  covering only some of a group's jobs (not flagged): ${String(report.partial.length)}`,
    ...report.partial.map(
      ({ entry, match }) =>
        `    ${entry.name} [${entry.regulationType}] → ${match.socs.map((soc) => `${soc} ${titles.get(soc) ?? ''}`).join(', ') || 'no group'}${match.note ? ` (${match.note})` : ''}`
    ),
    `  register entries covering England with no match: ${report.unmatched.map((entry) => `${entry.name} (${entry.slug})`).join(', ') || 'none'}`,
    ...changedExampleLines(report.changedExamples, titles)
  ];
};

/** Every example licence the title match changed (openspec paths-unlock), for Josh to check. */
const changedExampleLines = (
  changed: readonly ChangedExample[],
  titles: ReadonlyMap<string, string>
): string[] => [
  `  example licences changed by the title match: ${String(changed.length)}`,
  ...changed.map(
    ({ soc, before, after }) => `    ${soc} ${titles.get(soc) ?? ''}: ${before} → ${after}`
  )
];

/** The US hard requirements' report: flagged groups and why, federal licences, and near misses. */
export const usRequirementLines = (
  docs: readonly SocSkillsDoc[],
  report: UsRequirementReport
): string[] => {
  const titles = titleOfSoc(docs);
  const flagged = [...report.sources].sort(([a], [b]) => a.localeCompare(b));
  const near = [...report.statesBySoc]
    .filter(([soc, states]) => states >= 20 && !report.sources.has(soc))
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
  return [
    `US hard requirements: ${String(flagged.length)} groups (${String(flagged.filter(([soc]) => docs.find((doc) => doc.soc === soc)?.isUmbrella).length)} umbrella)`,
    ...flagged.map(([soc, why]) => `    ${soc} ${titles.get(soc) ?? ''}: ${why.join('; ')}`),
    '  federal licences:',
    ...report.federal.map(
      (licence) =>
        `    ${licence.listed ? 'counts ' : 'ignored'} ${licence.id} ${licence.title} → ${licence.socs.join(', ') || 'no group'}`
    ),
    `  licensed in 20 or more states but not flagged: ${near.map(([soc, states]) => `${soc} ${titles.get(soc) ?? ''} (${String(states)})`).join('; ') || 'none'}`,
    `  licence codes with no job group: ${String(report.unmappedCodes.length)}`,
    ...changedExampleLines(report.changedExamples, titles)
  ];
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

/** The essential-skills parts' report: entries, size, parts, the largest part and its batches. */
export const essentialSkillsSummaryLines = (
  view: Pick<ScoringView, 'essentialSkillParts'>
): string[] => {
  const size = sizeOf(view.essentialSkillParts);
  const entries = view.essentialSkillParts.reduce(
    (sum, part) =>
      sum + Object.values(part.data.jobs).reduce((count, skills) => count + skills.length, 0),
    0
  );
  return [
    `  essential skills: ${String(entries)} entries, ${String(size.total)} bytes of JSON in ${String(view.essentialSkillParts.length)} parts, largest part ${String(size.largest)} bytes, ${String(batchDocs(view.essentialSkillParts).length)} batches`
  ];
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
  report: LabelReport,
  extraLines: readonly string[] = []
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
    ...treeSummaryLines(docs),
    ...essentialSkillsSummaryLines(payload),
    `  size: ${megabytes(sizeOf(payload.socSkills).total)} in all, largest doc ${String(Math.round(sizeOf(payload.socSkills).largest / 1024))} KB, ${String(batchDocs(payload.socSkills).length)} batches`,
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
    ]),
    ...(extraLines.length ? ['', ...extraLines] : [])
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
export const renderUsSummary = (
  view: ScoringView,
  counts: CrosswalkCounts,
  extraLines: readonly string[] = []
): string => {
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
    ...treeSummaryLines(docs),
    ...essentialSkillsSummaryLines(view),
    `  size: ${megabytes(size.total)} in all, largest doc ${String(Math.round(size.largest / 1024))} KB, ${String(batchDocs(view.socSkills).length)} batches`,
    '',
    'Samples:',
    ...docs
      .filter((doc) => US_SAMPLE_GROUPS.includes(doc.soc))
      .map(
        (doc) =>
          `${sampleLine(doc)}\n    neighbour skills: ${String(doc.neighbourSkills?.length ?? 0)}\n${linkSample(doc)}`
      ),
    ...(extraLines.length ? ['', ...extraLines] : [])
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

/** A seed file's docs (`pnpm seed:pull`'s ndjson: one `{ id, data }` per line). */
export const parseSeedDocs = <T>(text: string): T[] =>
  text
    .split('\n')
    .filter((line) => line.trim() !== '')
    .map((line) => (JSON.parse(line) as { data: T }).data);

/**
 * The free fives stored now, to show what this import changes: production's own docs when the
 * target is production (read-only), else the seed file's; null when there's no seed file.
 */
const loadStoredFreePaths = async (flags: ImportFlags): Promise<Map<string, string[]> | null> => {
  const collection = socSkillsCollectionFor(flags.country);
  if (flags.target === 'production') {
    const snapshot = await initFirestore('production', process.env)
      .collection(collection)
      .select('soc', 'paths.free')
      .get();
    return storedFreePaths(
      snapshot.docs
        .map((doc) => doc.data() as Pick<SocSkillsDoc, 'soc' | 'paths'>)
        .filter((doc) => doc.soc)
    );
  }
  const seed = join(process.cwd(), `.emulator-seed/${collection}.ndjson`);
  if (!existsSync(seed)) {
    return null;
  }
  return storedFreePaths(
    parseSeedDocs<Pick<SocSkillsDoc, 'soc' | 'paths'>>(readFileSync(seed, 'utf8')).filter(
      (doc) => doc.soc
    )
  );
};

/** Every entry on the register's three saved pages. */
const loadRprEntries = (): ReturnType<typeof parseRprSearchHtml> => {
  const pages = loadRegulatedProfessionsHtml();
  return RPR_REGULATION_TYPES.flatMap((type) => parseRprSearchHtml(pages[type], type));
};

/**
 * Saves the register's three search pages to `dir` (`--fetch-rpr`). Each page must answer 200
 * and parse (`parseRprSearchHtml`) before anything is written, and all three are written to
 * temporary files first and then renamed, so a failed or changed page never replaces a good
 * snapshot or leaves a partial one.
 */
export const fetchRprSnapshots = async (
  log: (line: string) => void,
  fetcher: (url: string) => Promise<Pick<Response, 'ok' | 'status' | 'text'>> = fetch,
  dir: string = RPR_SOURCE_DIR
): Promise<void> => {
  const pages: [string, string][] = [];
  for (const type of RPR_REGULATION_TYPES) {
    const response = await fetcher(rprSearchUrl(type));
    if (!response.ok) {
      throw new Error(
        `The register's ${type} page answered ${String(response.status)}; nothing saved.`
      );
    }
    const html = await response.text();
    const count = parseRprSearchHtml(html, type).length;
    log(`register ${type}: ${String(count)} entries`);
    pages.push([rprSnapshotPath(type, dir), html]);
  }
  mkdirSync(dir, { recursive: true });
  for (const [path, html] of pages) {
    writeFileSync(`${path}.tmp`, html);
  }
  for (const [path] of pages) {
    renameSync(`${path}.tmp`, path);
  }
  log(`Saved to ${dirname(pages[0]![0])}`);
};

/** The UK import: the title join by meaning (a minute of local embedding), then ESCO's skills. */
const ukPayload = async (
  flags: ImportFlags,
  log: (line: string) => void
): Promise<ImportPayload & FamiliesView> => {
  const nationalPay = await loadNationalPay(flags);
  const stored = await loadStoredFreePaths(flags);
  const sources = loadSkillsSources(new Set());
  const importedAt = new Date().toISOString();
  const requirements = ukHardRequirements(
    loadRprEntries(),
    new Set(sources.units.map((unit) => unit.soc)),
    importedAt,
    new Map(sources.units.map((unit) => [unit.soc, unit.title]))
  );
  const occupations = withoutLabels(sources.occupations, IGNORED_ESCO_LABELS);
  const vectors = await embedTexts(
    [
      ...sources.index.entries.map((entry) => titleKey(entry.title)).filter(Boolean),
      ...sources.occupations.flatMap((occupation) => occupation.labels)
    ],
    RESULTS_DIR
  );
  const payload: ImportPayload = {
    ...buildImportPayload(
      sources,
      joinUnits(sources, occupations, vectors),
      importedAt,
      nationalPay,
      titleGroupsOfUnits(sources, occupations, vectors),
      requirements.sources,
      requirements.details
    ),
    regulatedProfessions: requirements.docs
  };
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
  const docs = payload.socSkills.map((doc) => doc.data);
  const families = buildFamiliesView(
    'uk',
    loadUkMinorGroups(),
    docs.map((doc) => doc.soc),
    importedAt
  );
  log(
    renderSummary(payload, joinCounts(unfiltered.socSkills.map((doc) => doc.data)), report, [
      ...changedFreePathsLines(docs, stored),
      '',
      ...ukRequirementLines(docs, requirements),
      '',
      ...families.familyLines
    ])
  );
  return { ...payload, ...families };
};

/** The US import: the crosswalk join and wider-group fallback over every US job group. */
const usPayload = async (
  flags: ImportFlags,
  log: (line: string) => void
): Promise<ScoringView & FamiliesView> => {
  const esco = loadEscoBase(IGNORED_ESCO_LABELS);
  const { crosswalkCsv, soc2019Rows } = loadOnetFiles();
  const onetToSoc = onetToSoc2018Map(soc2019Rows);
  const { profiles, counts } = buildCrosswalkSocProfiles(
    parseOnetCrosswalkCsv(crosswalkCsv),
    onetToSoc,
    esco.occupations,
    esco.relations
  );
  const groups = await loadUsJobGroups(flags);
  const stored = await loadStoredFreePaths(flags);
  const requirements = usHardRequirements(loadUsLicenceTables(), onetToSoc, groups);
  // the job titles, matched by meaning as the UK's are (a minute of local embedding, cached)
  const titles = loadBlsDirectMatchTitles();
  const vectors = await embedTexts(
    [
      ...titles.map((title) => titleKey(title.title)).filter(Boolean),
      ...esco.occupations.flatMap((occupation) => occupation.labels)
    ],
    RESULTS_DIR
  );
  const importedAt = new Date().toISOString();
  const view = buildUsImportPayload(
    groups,
    esco.skills,
    buildUsGroupProfiles(groups, profiles),
    importedAt,
    await loadNationalPay(flags),
    usTitleGroupsOf(groups, titles, profiles, esco, vectors),
    requirements.sources,
    requirements.details
  );
  const docs = view.socSkills.map((doc) => doc.data);
  const families = buildFamiliesView(
    'usa',
    loadUsMinorGroups(),
    docs.map((doc) => doc.soc),
    importedAt
  );
  log(
    renderUsSummary(view, counts, [
      ...changedFreePathsLines(docs, stored),
      '',
      ...usRequirementLines(docs, requirements),
      '',
      ...families.familyLines
    ])
  );
  return { ...view, ...families };
};

const main = async (): Promise<void> => {
  const flags = parseImportFlags(process.argv.slice(2));
  const log = (line: string): void => console.log(line);
  if (flags.fetchRpr) {
    await fetchRprSnapshots(log);
    return;
  }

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
  const payload: ScoringView &
    FamiliesView &
    Partial<Pick<ImportPayload, 'escoSkills' | 'regulatedProfessions'>> =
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
  await writeDocs(
    db,
    collection,
    [...payload.socSkills, payload.summary, ...payload.essentialSkillParts, payload.families],
    log
  );
  if (payload.regulatedProfessions) {
    await writeDocs(db, UK_REGULATED_PROFESSIONS_COLLECTION, payload.regulatedProfessions, log);
  }
  log('Done.');
};

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : String(error));
    process.exit(1);
  });
}
