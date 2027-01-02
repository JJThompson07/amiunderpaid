// cspell:ignore Pediatric
// Skills data shared by the imports, the server read model and the features built on them
// (openspec skills-data-import, us-cv-skills): ESCO v1.2.1 skills joined to UK SOC 2020 unit groups
// and, through the ESCO–O*NET crosswalk, to US SOC 2018 job groups; the collections and doc ids
// they're stored under; the overlap and transfer-factor rules; and the scoring view (neighbour
// skills and the median) the imports work out so a score never reads a whole collection.
// Relative imports only: scripts/import-esco-skills.ts runs under plain tsx (CODE_STANDARDS §8).
import { socCountryOf } from './consumerAccount';
import type { ConsumerCountry, ConsumerCurrency } from './consumerAccount';

export const ESCO_VERSION = 'v1.2.1';
export const ESCO_SKILLS_COLLECTION = 'esco_skills';
export const UK_SOC_SKILLS_COLLECTION = 'uk_soc_skills';
export const USA_SOC_SKILLS_COLLECTION = 'usa_soc_skills';

/** Each country's job-group skills collection (CODE_STANDARDS §7: one per source table). */
export const SOC_SKILLS_COLLECTIONS: Record<ConsumerCountry, string> = {
  uk: UK_SOC_SKILLS_COLLECTION,
  usa: USA_SOC_SKILLS_COLLECTION
};

/** The UK Regulated Professions Register, one doc per entry (openspec paths-whole-tree-data). */
export const UK_REGULATED_PROFESSIONS_COLLECTION = 'uk_regulated_professions';

export type RegulationType = 'licensing' | 'certification' | 'accreditation';

/** One entry of the register as imported, with the UK job groups it was matched to. */
export type UkRegulatedProfessionDoc = {
  country: 'uk';
  /** The register's own id for the entry (its URL slug). */
  slug: string;
  name: string;
  nations: string[];
  regulators: string[];
  sectors: string[];
  regulationType: RegulationType;
  matchedSocs: string[];
  dataYear: number;
  importedAt: string;
};

const REGISTER_SLUG = /^[a-z0-9]+(?:-+[a-z0-9]+)*$/;

/** `uk-<slug>-<year>`: the register's slug, so a year's re-import overwrites its own docs. */
export const ukRegulatedProfessionDocId = (slug: string, dataYear: number): string => {
  if (!REGISTER_SLUG.test(slug) || !Number.isInteger(dataYear) || dataYear < 2000) {
    throw new Error(`Bad regulated profession id: ${slug} ${dataYear}`);
  }
  return `uk-${slug}-${dataYear}`;
};

export const socSkillsCollectionFor = (country: ConsumerCountry): string =>
  SOC_SKILLS_COLLECTIONS[country];

/** An occupation's skill weight: essential 1, optional 0.5. */
export const ESSENTIAL_WEIGHT = 1;
export const OPTIONAL_WEIGHT = 0.5;
/** The career map's "core skill" bar (`coreSkillCount`); not used for essential/desirable. */
export const CORE_WEIGHT = 0.5;
/** A skill is essential to a unit when ESCO marks it essential for at least this share. */
export const ESSENTIAL_SHARE = 0.5;
/** A unit's skills list is usable with at least this many core skills. */
export const USABLE_CORE_SKILLS = 5;
/** Overlap at or above this counts as closely related work (career map test, 18 Dec 2026). */
export const CLOSE_OVERLAP = 0.3;
export const MIN_TRANSFER = 0.1;
export const MAX_TRANSFER = 0.5;
/** The most neighbour skills a job keeps, and the CV score sends (openspec cv-score). */
export const JOB_SKILLS_NEIGHBOUR_MAX = 40;
/** A job links to another sharing at least this much (openspec job-links, Josh 28 Dec 2026). */
export const LINK_MIN_OVERLAP = 0.1;
/** Each job keeps at most this many closest jobs. */
export const JOB_LINKS_MAX = 10;
/** Other roles for you (openspec other-roles): roles on the card, and at most this many per group. */
export const OTHER_ROLES_MAX = 5;
export const OTHER_ROLES_MAX_PER_GROUP = 2;
const LINK_OVERLAP_DECIMALS = 1e6;
const PAY_CHANGE_DECIMALS = 1e4;
/** Only when a country has no summary doc (an unseeded emulator): a typical job's core count. */
export const DEFAULT_MEDIAN_CORE_SKILLS = 10;

export type SkillImportance = 'essential' | 'desirable';
export type EscoSkillType = 'skill/competence' | 'knowledge' | '';
export type EscoReuseLevel =
  'sector-specific' | 'occupation-specific' | 'cross-sector' | 'transversal' | '';

export type EscoSkillDoc = {
  escoVersion: string;
  skillId: string;
  conceptUri: string;
  preferredLabel: string;
  altLabels: string[];
  skillType: EscoSkillType;
  reuseLevel: EscoReuseLevel;
  description: string;
  importedAt: string;
};

export type SocSkillEntry = {
  skillId: string;
  label: string;
  /** Blended essential-1 / optional-0.5 weight, (0, 1]: what overlap is measured on. */
  weight: number;
  /** Share of the unit's matched ESCO occupations (weighted as `weight` is) listing it as essential. */
  essentialShare: number;
  importance: SkillImportance;
};

/** The ESCO–O*NET crosswalk's match types the US import uses (`exactISCO` is skipped). */
export type CrosswalkMatchTier = 'exactMatch' | 'closeMatch' | 'narrowMatch' | 'broadMatch';

export type SocSkillJoinMethod =
  'title' | 'isco-fallback' | 'crosswalk-close' | 'crosswalk-broad' | 'group-fallback';

/** A skill of a closely related job (overlap `CLOSE_OVERLAP` or more) the job doesn't list. */
export type SocNeighbourSkill = { skillId: string; label: string; weight: number };

/**
 * One job a job's skills could lead to, closest first (openspec job-links). Pay is the official
 * national median (ASHE, BLS), never adverts; `payChange`/`payChangePct` are null when either job
 * has no figure. `skillLevel` is the target's (UK 1 to 4; 0 on every US job).
 */
export type SocJobLink = {
  soc: string;
  title: string;
  overlap: number;
  nationalPay: number | null;
  payChange: number | null;
  payChangePct: number | null;
  skillLevel: number;
};

/**
 * Job titles of one group that share their skills (openspec other-roles): the titles matched to the
 * same ESCO occupations, best display title first, with those occupations' skill ids. No skill ids
 * means the titles matched none, and take the group's own skills.
 */
export type SocTitleGroup = {
  titles: string[];
  essentialSkillIds?: string[];
  desirableSkillIds?: string[];
};

/** A job's official national median and the data year it's from. */
export type NationalPayInfo = { nationalPay: number; payYear: number };

export type SocSkillsDoc = {
  country: ConsumerCountry;
  escoVersion: string;
  soc: string;
  title: string;
  major: number;
  skillLevel: number;
  method: SocSkillJoinMethod;
  matchedShare: number;
  coreSkillCount: number;
  occupations: string[];
  /** Highest weight first, then by skill id. */
  skills: SocSkillEntry[];
  /** Worked out at import (`neighbourSkillsFor`); missing on a doc imported before 10c. */
  neighbourSkills?: SocNeighbourSkill[];
  /** Official national median pay and its year, at import; null when none is published. */
  nationalPay?: number | null;
  payYear?: number | null;
  /** A US umbrella group (`isUsUmbrellaSoc`): never a link target. */
  isUmbrella?: boolean;
  /** Worked out at import (`socConnectionsFor`); missing on a doc imported before 6a. */
  links?: SocJobLink[];
  /** Worked out at import (openspec other-roles); missing on a doc imported before 6a+. */
  titleGroups?: SocTitleGroup[];
  /** Worked out at import (openspec define-your-path); missing on a doc imported before 6b. */
  paths?: SocCareerPathsSummary;
  /** The crosswalk match types used, on `crosswalk-close`/`crosswalk-broad` US docs. */
  matchTiers?: CrosswalkMatchTier[];
  /**
   * The job can't be done without a licence or a required qualification (openspec
   * paths-whole-tree-data); missing on a doc imported before 6d-1.
   */
  hasHardRequirement?: boolean;
  /** Why `hasHardRequirement` is set, one line per source. */
  requirementSources?: string[];
  /**
   * The same reasons as data, worded by the page (openspec paths-unlock), the example licence that
   * best matches the group's title first; missing on a doc imported before 6d-2a.
   */
  requirementDetails?: TreeRequirementReason[];
  importedAt: string;
};

/** One per country and ESCO version, beside the job docs: what a score needs from all of them. */
export type SocSkillsSummaryDoc = {
  country: ConsumerCountry;
  escoVersion: string;
  medianCoreSkillCount: number;
  unitCount: number;
  /**
   * How many `-skills-<n>` part docs hold every job's essential skills (openspec
   * paths-gaps-and-report); missing on a summary imported before 6d-2b.
   */
  essentialSkillsParts?: number;
  importedAt: string;
};

/** One essential skill of a job, short keys as on the tree: its ESCO id and label. */
export type SocEssentialSkill = { id: string; l: string };

/** One part of a country's essential skills: some jobs' essential skills, by job code. */
export type SocEssentialSkillsPartDoc = {
  country: ConsumerCountry;
  escoVersion: string;
  part: number;
  jobs: Record<string, SocEssentialSkill[]>;
  importedAt: string;
};

/** Every job's essential skills in a country, by job code (the parts merged). */
export type CountryEssentialSkills = Record<string, SocEssentialSkill[]>;

/**
 * The most JSON a part doc holds. Firestore counts a doc of many small fields at up to about twice
 * its JSON (CODE_STANDARDS §10), so 300 KB keeps each part well under its 1 MiB limit.
 */
export const SUMMARY_SKILLS_PART_MAX_BYTES = 300_000;

const ESCO_SKILL_URI = /^http:\/\/data\.europa\.eu\/esco\/skill\/([^/\s]+)$/;

/** The id at the end of an ESCO skill URI. Throws on anything else. */
export const extractEscoSkillId = (conceptUri: string): string => {
  const match = ESCO_SKILL_URI.exec(conceptUri);
  if (!match) {
    throw new Error(`Not an ESCO skill URI: "${conceptUri}"`);
  }
  return match[1]!;
};

const SAFE_ID = /^[A-Za-z0-9._-]+$/;

const checkVersion = (version: string): void => {
  if (!SAFE_ID.test(version)) {
    throw new Error(`Invalid ESCO version: "${version}"`);
  }
};

/** `esco-v1.2.1-<skill id>`: re-importing a version overwrites in place. */
export const escoSkillDocId = (skillId: string, version: string = ESCO_VERSION): string => {
  if (!SAFE_ID.test(skillId)) {
    throw new Error(`Invalid ESCO skill id: "${skillId}"`);
  }
  checkVersion(version);
  return `esco-${version}-${skillId}`;
};

/** `uk-<soc>-esco-v1.2.1` or `usa-<soc>-esco-v1.2.1`, by the code's shape. */
export const socSkillsDocId = (soc: string, version: string = ESCO_VERSION): string => {
  const country = socCountryOf(soc);
  if (!country) {
    throw new Error(`Invalid SOC unit code: "${soc}"`);
  }
  checkVersion(version);
  return `${country}-${soc}-esco-${version}`;
};

/** `uk-summary-esco-v1.2.1` or `usa-summary-esco-v1.2.1`. */
export const socSkillsSummaryDocId = (
  country: ConsumerCountry,
  version: string = ESCO_VERSION
): string => {
  checkVersion(version);
  return `${country}-summary-esco-${version}`;
};

/**
 * `uk-summary-esco-v1.2.1-families`: the country's official job family names (SOC minor groups), for
 * the grouped paths web (openspec paths-grouped-web).
 */
export const socSkillsFamiliesDocId = (
  country: ConsumerCountry,
  version: string = ESCO_VERSION
): string => `${socSkillsSummaryDocId(country, version)}-families`;

/** The families doc: each minor group's official name, by its code (`'242'`, `'15-1200'`). */
export type SocJobFamiliesDoc = {
  country: ConsumerCountry;
  escoVersion: string;
  families: Record<string, string>;
  importedAt: string;
};

/** `uk-summary-esco-v1.2.1-skills-0`: one part of the country's essential skills. */
export const socSkillsEssentialPartDocId = (
  country: ConsumerCountry,
  part: number,
  version: string = ESCO_VERSION
): string => {
  if (!Number.isInteger(part) || part < 0) {
    throw new Error(`Invalid essential skills part: "${String(part)}"`);
  }
  return `${socSkillsSummaryDocId(country, version)}-skills-${String(part)}`;
};

const jsonBytes = (value: unknown): number =>
  new TextEncoder().encode(JSON.stringify(value)).length;

/**
 * Every job's essential skills, once per country, split into part docs of at most
 * `SUMMARY_SKILLS_PART_MAX_BYTES` of JSON (openspec paths-gaps-and-report). Jobs go in code order,
 * so a re-import of the same data writes the same parts. Throws if one job alone is over the cap.
 */
export const splitEssentialSkillsParts = (
  docs: readonly Pick<SocSkillsDoc, 'soc' | 'skills'>[],
  country: ConsumerCountry,
  importedAt: string,
  version: string = ESCO_VERSION,
  maxBytes: number = SUMMARY_SKILLS_PART_MAX_BYTES
): { id: string; data: SocEssentialSkillsPartDoc }[] => {
  const parts: Record<string, SocEssentialSkill[]>[] = [];
  let current: Record<string, SocEssentialSkill[]> = {};
  let bytes = 0;
  for (const doc of [...docs].sort((a, b) => a.soc.localeCompare(b.soc))) {
    const skills = doc.skills
      .filter((skill) => skill.importance === 'essential')
      .map((skill) => ({ id: skill.skillId, l: skill.label }));
    const size = jsonBytes({ [doc.soc]: skills });
    if (size > maxBytes) {
      throw new Error(
        `SOC ${doc.soc}'s essential skills are ${String(size)} bytes, over the limit`
      );
    }
    if (bytes > 0 && bytes + size > maxBytes) {
      parts.push(current);
      current = {};
      bytes = 0;
    }
    current[doc.soc] = skills;
    bytes += size;
  }
  if (bytes > 0) {
    parts.push(current);
  }
  return parts.map((jobs, part) => ({
    id: socSkillsEssentialPartDocId(country, part, version),
    data: { country, escoVersion: version, part, jobs, importedAt }
  }));
};

/**
 * Essential when ESCO lists the skill as essential for at least half of the unit's matched
 * occupations. Never from `weight`: an optional skill is worth 0.5, so a unit matched to one
 * occupation gives every optional skill a weight of exactly 0.5.
 */
export const skillImportanceOf = (essentialShare: number): SkillImportance =>
  essentialShare >= ESSENTIAL_SHARE ? 'essential' : 'desirable';

/** Weighted Jaccard: the sum of the smaller weights over the sum of the larger ones. */
export const overlap = (a: ReadonlyMap<string, number>, b: ReadonlyMap<string, number>): number => {
  let shared = 0;
  let union = 0;
  for (const [skill, weight] of a) {
    const other = b.get(skill) ?? 0;
    shared += Math.min(weight, other);
    union += Math.max(weight, other);
  }
  for (const [skill, weight] of b) {
    if (!a.has(skill)) {
      union += weight;
    }
  }
  return union === 0 ? 0 : shared / union;
};

/**
 * The experience band's transfer factor (feature doc, Experience band calculation): 0.1 for
 * unrelated work, rising in a straight line to 0.5 at `CLOSE_OVERLAP`, capped there.
 */
export const transferFactor = (score: number): number => {
  const scaled = Math.min(Math.max(score, 0) / CLOSE_OVERLAP, 1);
  return Math.round((MIN_TRANSFER + (MAX_TRANSFER - MIN_TRANSFER) * scaled) * 100) / 100;
};

export const skillWeightMap = (skills: readonly SocSkillEntry[]): Map<string, number> =>
  new Map(skills.map((skill) => [skill.skillId, skill.weight]));

/** The transfer factor between two units' skills lists. */
export const transferFactorBetween = (
  a: readonly SocSkillEntry[],
  b: readonly SocSkillEntry[]
): number => transferFactor(overlap(skillWeightMap(a), skillWeightMap(b)));

/** A job's essential skill count: its core skills, as the CV score counts them. */
export const essentialCountOf = (skills: readonly SocSkillEntry[]): number =>
  skills.filter((skill) => skill.importance === 'essential').length;

/**
 * The general rating's target: the median essential count over a country's usable jobs (at least
 * `USABLE_CORE_SKILLS`), rounding a middle pair to the nearest whole skill.
 */
export const medianCoreSkillCountOf = (units: readonly { skills: SocSkillEntry[] }[]): number => {
  const counts = units
    .map((unit) => essentialCountOf(unit.skills))
    .filter((count) => count >= USABLE_CORE_SKILLS)
    .sort((a, b) => a - b);
  if (counts.length === 0) {
    return DEFAULT_MEDIAN_CORE_SKILLS;
  }
  const middle = Math.floor(counts.length / 2);
  return counts.length % 2 === 1
    ? counts[middle]!
    : Math.round((counts[middle - 1]! + counts[middle]!) / 2);
};

type ConnectionUnit = {
  soc: string;
  title?: string;
  skillLevel?: number;
  skills: readonly SocSkillEntry[];
};

export type SocConnectionsOptions = {
  /** Official national median pay by code, for the pay on each link. */
  nationalPay?: ReadonlyMap<string, number>;
  /** True when `from` must not link to `to` (US umbrella groups, `usLinkExcluded`). */
  excludeLink?: (from: string, to: string) => boolean;
};

export type SocConnections = {
  neighbours: Map<string, SocNeighbourSkill[]>;
  links: Map<string, SocJobLink[]>;
};

const roundTo = (value: number, scale: number): number => Math.round(value * scale) / scale;

const linkOf = (
  from: ConnectionUnit,
  to: ConnectionUnit,
  score: number,
  nationalPay: ReadonlyMap<string, number> | undefined
): SocJobLink => {
  // a figure of 0 or less is no figure, as `nationalPayFromDocs` treats it
  const payOf = (soc: string): number | null => {
    const pay = nationalPay?.get(soc);
    return pay !== undefined && pay > 0 ? pay : null;
  };
  const fromPay = payOf(from.soc);
  const toPay = payOf(to.soc);
  const both = fromPay !== null && toPay !== null;
  return {
    soc: to.soc,
    title: to.title ?? '',
    overlap: roundTo(score, LINK_OVERLAP_DECIMALS),
    nationalPay: toPay,
    payChange: both ? toPay - fromPay : null,
    payChangePct: both ? roundTo((toPay - fromPay) / fromPay, PAY_CHANGE_DECIMALS) : null,
    skillLevel: to.skillLevel ?? 0
  };
};

/**
 * Each job's neighbour skills and its links, for one country's jobs, from one pass over every
 * pair (each overlap worked out once). Neighbour skills: the skills of jobs with overlap
 * `CLOSE_OVERLAP` or more that the job doesn't list, each at its highest weight, by weight then
 * id, at most `JOB_SKILLS_NEIGHBOUR_MAX`. Links (openspec job-links): its closest jobs with
 * overlap `LINK_MIN_OVERLAP` or more, by overlap then code, at most `JOB_LINKS_MAX`, one-way (a
 * job in another's list needn't list it back), leaving out what `excludeLink` refuses. Worked out
 * at import so a request reads one doc instead of every job (CODE_STANDARDS §7).
 */
export const socConnectionsFor = (
  units: readonly ConnectionUnit[],
  options: SocConnectionsOptions = {}
): SocConnections => {
  const weights = units.map((unit) => skillWeightMap(unit.skills));
  const near: { index: number; score: number }[][] = units.map(() => []);
  for (let i = 0; i < units.length; i++) {
    for (let j = i + 1; j < units.length; j++) {
      const score = overlap(weights[i]!, weights[j]!);
      if (score >= LINK_MIN_OVERLAP) {
        near[i]!.push({ index: j, score });
        near[j]!.push({ index: i, score });
      }
    }
  }
  const neighbours = new Map<string, SocNeighbourSkill[]>();
  const links = new Map<string, SocJobLink[]>();
  units.forEach((unit, index) => {
    const own = weights[index]!;
    const best = new Map<string, SocNeighbourSkill>();
    for (const { index: otherIndex, score } of near[index]!) {
      if (score < CLOSE_OVERLAP) {
        continue;
      }
      for (const skill of units[otherIndex]!.skills) {
        if (own.has(skill.skillId) || skill.weight <= (best.get(skill.skillId)?.weight ?? -1)) {
          continue;
        }
        best.set(skill.skillId, {
          skillId: skill.skillId,
          label: skill.label,
          weight: skill.weight
        });
      }
    }
    neighbours.set(
      unit.soc,
      [...best.values()]
        .sort((a, b) => b.weight - a.weight || a.skillId.localeCompare(b.skillId))
        .slice(0, JOB_SKILLS_NEIGHBOUR_MAX)
    );
    links.set(
      unit.soc,
      near[index]!.filter(({ index: to }) => !options.excludeLink?.(unit.soc, units[to]!.soc))
        .sort((a, b) => b.score - a.score || units[a.index]!.soc.localeCompare(units[b.index]!.soc))
        .slice(0, JOB_LINKS_MAX)
        .map(({ index: to, score }) => linkOf(unit, units[to]!, score, options.nationalPay))
    );
  });
  return { neighbours, links };
};

/** A broad occupation's code: one 0 at the end (`15-1250`), not two or more (`15-1200`). */
const BROAD_OCCUPATION = /^\d\d-\d\d[1-9]0$/;

/** The code a US group's sub-jobs start with: `15-1250` → `15-125`, `15-0000` → `15-`. */
const usGroupPrefix = (soc: string): string => soc.slice(0, 3) + soc.slice(3).replace(/0+$/, '');

/**
 * A US SOC 2018 umbrella group: `00-0000`, or a code ending in 0 that other codes in `allSocs`
 * sit under (`15-1250` over `15-1252`). A code ending in 0 with nothing under it is a job
 * (BLS's consolidated codes such as `13-1020`).
 */
export const isUsUmbrellaSoc = (soc: string, allSocs: ReadonlySet<string>): boolean => {
  if (soc === '00-0000') {
    return true;
  }
  if (!soc.endsWith('0')) {
    return false;
  }
  const prefix = usGroupPrefix(soc);
  for (const other of allSocs) {
    if (other !== soc && other.startsWith(prefix)) {
      return true;
    }
  }
  return false;
};

/**
 * The US link rule over one set of codes: an umbrella group is never a target, and a broad
 * occupation (an umbrella one level up, `XX-XXX0`) doesn't link to its own sub-jobs, which are
 * the same job under a narrower name. Wider groups keep theirs: there they're the real spread of
 * jobs (openspec job-links, design §2).
 */
export const usLinkExcluded = (
  allSocs: ReadonlySet<string>
): ((from: string, to: string) => boolean) => {
  const umbrellas = new Set([...allSocs].filter((soc) => isUsUmbrellaSoc(soc, allSocs)));
  return (from, to) =>
    umbrellas.has(to) ||
    (umbrellas.has(from) && BROAD_OCCUPATION.test(from) && to.startsWith(usGroupPrefix(from)));
};

/** Each job's neighbour skills alone (`socConnectionsFor`), for callers that need no links. */
export const neighbourSkillsFor = (
  units: readonly { soc: string; skills: readonly SocSkillEntry[] }[]
): Map<string, SocNeighbourSkill[]> => socConnectionsFor(units).neighbours;

// ---- Other roles for you (openspec other-roles) ----

/** A pay grade, band or code rather than a job title (`A1`, `Band 3`, `Grade 7`, `1 technician`). */
const GRADE_TITLE = /^(?:(?:pay\s*)?band|grade|level)\s*\d+[a-z]?$|^\d+[a-z]?\s+technician$/i;
/** A coding-index footnote marker, e.g. `Higher (d) executive officer`. */
const FOOTNOTE = /\([a-z]\)/i;

/**
 * A job title fit to show, or null for an entry that isn't one: codes and acronyms with no lower
 * case letter (`A1`, `HEO`, `AP(T)`), pay grades and bands, footnoted entries and stray single
 * characters. Titles arrive in natural word order (the coding index's column V; BLS's list), so
 * nothing is re-ordered.
 */
export const cleanRoleTitle = (raw: string): string | null => {
  const title = raw.replace(/\s+/g, ' ').trim();
  if (title.length < 2 || !/[a-z]/.test(title) || GRADE_TITLE.test(title) || FOOTNOTE.test(title)) {
    return null;
  }
  return title;
};

/** A title group's skill weights (essential 1, desirable 0.5), or `fallback` when it has none. */
export const titleGroupWeightMap = (
  group: SocTitleGroup,
  fallback: ReadonlyMap<string, number>
): Map<string, number> => {
  if (!group.essentialSkillIds && !group.desirableSkillIds) {
    return new Map(fallback);
  }
  const weights = new Map<string, number>();
  group.desirableSkillIds?.forEach((id) => weights.set(id, OPTIONAL_WEIGHT));
  group.essentialSkillIds?.forEach((id) => weights.set(id, ESSENTIAL_WEIGHT));
  return weights;
};

/** One skill from the CV score's read: the job skill it matched, and whether work shows it. */
export type OtherRoleCvSkill = { matchedSkillId: string | null; shownInExperience: boolean };

export type OtherRolesGroupInput = {
  soc: string;
  title: string;
  /** The link's overlap with the user's own group: the last tie-break. */
  linkOverlap: number;
  skills: readonly SocSkillEntry[];
  titleGroups: readonly SocTitleGroup[];
};

export type RankOtherRolesInput = {
  groups: readonly OtherRolesGroupInput[];
  userGroupSkills: readonly SocSkillEntry[];
  /** The latest scored CV's skills, or null with no CV score. */
  cvSkills: readonly OtherRoleCvSkill[] | null;
  /** The user's own job title: never suggested back to them. */
  excludeTitle?: string | null;
};

export type RankedOtherRole = {
  soc: string;
  title: string;
  groupTitle: string;
  /** How many of the CV's skills the role uses; null with no CV score, or when it uses none. */
  matchedSkillCount: number | null;
};

type Candidate = RankedOtherRole & { count: number; score: number; linkOverlap: number };

const sameTitle = (a: string, b: string): boolean => a.toLowerCase() === b.toLowerCase();

/**
 * Other roles for you: the titles of the user's linked groups, best first. With a scored CV, by
 * how many of its matched skills each title's skills include, then by weighted overlap with the
 * CV's skills (shown in work 1, listed only 0.5); with no CV score, or a CV none of whose skills a
 * title uses, by overlap with the user's own group's skills. Ties go to the closer link, then by
 * code and title. A display title appears once, the user's own title never, and at most
 * `OTHER_ROLES_MAX_PER_GROUP` come from one group unless there aren't `OTHER_ROLES_MAX` otherwise.
 */
export const rankOtherRoles = ({
  groups,
  userGroupSkills,
  cvSkills,
  excludeTitle
}: RankOtherRolesInput): RankedOtherRole[] => {
  const cvWeights = new Map<string, number>();
  for (const skill of cvSkills ?? []) {
    if (skill.matchedSkillId) {
      const weight = skill.shownInExperience ? ESSENTIAL_WEIGHT : OPTIONAL_WEIGHT;
      cvWeights.set(
        skill.matchedSkillId,
        Math.max(cvWeights.get(skill.matchedSkillId) ?? 0, weight)
      );
    }
  }
  const groupWeights = skillWeightMap(userGroupSkills);
  const excluded = excludeTitle?.trim() ?? '';
  const candidates = groups.flatMap((group) => {
    const fallback = skillWeightMap(group.skills);
    return group.titleGroups.flatMap((titleGroup) => {
      const title = titleGroup.titles.find((candidate) => !sameTitle(candidate, excluded));
      const weights = titleGroupWeightMap(titleGroup, fallback);
      if (!title || weights.size === 0) {
        return [];
      }
      const count = [...cvWeights.keys()].filter((id) => weights.has(id)).length;
      return [{ group, title, weights, count }];
    });
  });
  const byCv = candidates.some((candidate) => candidate.count > 0);
  const ranked: Candidate[] = candidates
    .map(({ group, title, weights, count }) => ({
      soc: group.soc,
      title,
      groupTitle: group.title,
      matchedSkillCount: byCv && count > 0 ? count : null,
      count: byCv ? count : 0,
      score: overlap(byCv ? cvWeights : groupWeights, weights),
      linkOverlap: group.linkOverlap
    }))
    .sort(
      (a, b) =>
        b.count - a.count ||
        b.score - a.score ||
        b.linkOverlap - a.linkOverlap ||
        a.soc.localeCompare(b.soc) ||
        a.title.localeCompare(b.title)
    );
  const unique = ranked.filter(
    (candidate, index) =>
      ranked.findIndex((other) => sameTitle(other.title, candidate.title)) === index
  );
  const perGroup = new Map<string, number>();
  const picked = new Set<Candidate>();
  for (const candidate of unique) {
    if (picked.size >= OTHER_ROLES_MAX) {
      break;
    }
    if ((perGroup.get(candidate.soc) ?? 0) < OTHER_ROLES_MAX_PER_GROUP) {
      picked.add(candidate);
      perGroup.set(candidate.soc, (perGroup.get(candidate.soc) ?? 0) + 1);
    }
  }
  // fewer than five across the groups' allowance: fill from the rest, best first
  for (const candidate of unique) {
    if (picked.size >= OTHER_ROLES_MAX) {
      break;
    }
    picked.add(candidate);
  }
  return unique
    .filter((candidate) => picked.has(candidate))
    .map(({ soc, title, groupTitle, matchedSkillCount }) => ({
      soc,
      title,
      groupTitle,
      matchedSkillCount
    }));
};

/** One role on the card, with official pay where the user works (never from adverts). */
export type OtherRole = RankedOtherRole & {
  /** Typical (median) pay for the role's group where they work, or null with no figure. */
  typicalPay: number | null;
  /** The figure is the country's, as the work area has none. */
  typicalPayNational: boolean;
  /** Typical pay minus their own pay, in the work currency; null without both. */
  payDifference: number | null;
};

/** `GET /api/account/other-roles`. */
export type OtherRolesResponse =
  | { status: 'missing_job_group' }
  | { status: 'coming_soon' }
  | { status: 'no_links'; country: ConsumerCountry; jobGroupTitle: string }
  | {
      status: 'ready';
      country: ConsumerCountry;
      currency: ConsumerCurrency;
      workAreaName: string | null;
      jobGroupTitle: string;
      hasCvScore: boolean;
      roles: OtherRole[];
    };

// ---------------------------------------------------------------------------------------------
// Define Your Path (openspec define-your-path, Phase 6b): each job's routes of up to three moves
// along its links, rated and cut to the free five at import, so a request reads one stored doc.

/** The most moves in one route. */
export const PATH_MAX_MOVES = 3;
/**
 * How many times a chain can keep going from the page's own paths (6d-2b): the page's Keep going
 * and the dive's route check both go by it (openspec paths-dive).
 */
export const KEEP_GOING_MAX_DEPTH = 4;
/** The routes shown free. */
export const PATH_FREE_MAX = 5;
/** At most this many of the free routes end at the same job. */
export const PATH_MAX_PER_END_JOB = 2;
/** At most this many of the free routes start with the same move. */
export const PATH_MAX_PER_FIRST_STEP = 2;
/** A weakest move this close (or closer) counts as a full skills fit. */
export const PATH_FIT_CAP = 0.35;
/** Below this weakest move, a pay rise adds nothing to the rating. */
export const PATH_PAY_GATE_FLOOR = 0.12;
/** A step on the way this far below their pay now ranks the route lower; it is never dropped. */
export const PATH_WAY_DIP_TOLERANCE = 0.2;
/** A pay rise this big (or bigger) counts in full. */
export const PATH_POSITIVE_PAY_CAP = 0.5;
/** A pay cut this big (or bigger) counts in full against the route. */
export const PATH_NEGATIVE_PAY_FLOOR = 0.35;
/** The pay term when the end job has no published figure but their job has. */
export const PATH_UNKNOWN_END_PAY_PENALTY = -0.5;
export const PATH_SKILLS_WEIGHT = 0.6;
export const PATH_PAY_WEIGHT = 0.4;
export const PATH_STRONG_SCORE = 0.65;
export const PATH_GOOD_SCORE = 0.4;

export type PathRatingLabel = 'strong' | 'good' | 'possible';

/** One move of a stored route: the job moved to, and how close its skills are to the last job's. */
export type StoredCareerPathStep = {
  soc: string;
  /** The group's display title (`pickGroupDisplayTitle`). */
  title: string;
  /** The group's own name, shown small. */
  groupTitle: string;
  overlap: number;
};

export type StoredCareerPath = {
  steps: StoredCareerPathStep[];
  score: number;
  label: PathRatingLabel;
  /** The least close move: what the rating's skills part goes by. */
  weakestOverlap: number;
  /** End job's national pay against the start job's, as a fraction; null without both. */
  nationalGainPct: number | null;
};

/** Where a hard requirement comes from (openspec paths-unlock). */
export const HARD_REQUIREMENT_KINDS = [
  'state',
  'federal',
  'rpr_licence',
  'rpr_title',
  'govuk_licence',
  'professional_body'
] as const;
export type HardRequirementKind = (typeof HARD_REQUIREMENT_KINDS)[number];

/**
 * One reason a job needs a licence or a required qualification, as data: the page words it from
 * the language files (CODE_STANDARDS §6), never from stored English. Short keys, as on the tree.
 */
export type TreeRequirementReason = {
  k: HardRequirementKind;
  /** The licence, title or qualification's own name (the example one, for state licences). */
  n: string;
  /** How many states license it (`state` only). */
  c?: number;
  /** The official source. */
  u?: string;
};

/**
 * A job on a stored tree, once per job (openspec paths-whole-tree-data). Short keys, because the
 * tree rides along on every read of the job's doc.
 */
export type TreeJobMeta = {
  /** Display title (`pickGroupDisplayTitle`). */
  t: string;
  /** The group's own name. */
  g: string;
  /** Official national median pay, or null when none is published. */
  p: number | null;
  /** A management job: UK major group 1, US `11-` codes. */
  m: boolean;
  /** Needs a licence or a required qualification (`hasHardRequirement`). */
  h: boolean;
  /** Why, on a flagged job only (openspec paths-unlock). */
  q?: TreeRequirementReason[];
};

/** One route on a stored tree: its label comes from `sc`, its weakest move from `o`. */
export type StoredTreeRoute = {
  /** The jobs moved to, in order (1 to `PATH_MAX_MOVES`). */
  s: string[];
  /** Each move's skills overlap, rounded down to `TREE_OVERLAP_DECIMALS`. */
  o: number[];
  /** The route's rating (`rateCareerPath`). */
  sc: number;
};

/** Every route from a job, ranked as the free five are, with each job on it described once. */
export type StoredCareerPathTree = {
  j: Record<string, TreeJobMeta>;
  r: StoredTreeRoute[];
};

/** What a job doc stores: the free five, and how many more routes (and end jobs) are locked. */
export type SocCareerPathsSummary = {
  free: StoredCareerPath[];
  moreRoutes: number;
  moreEndJobs: number;
  /** Every route, locked until unlocked (6d-2); never sent by `GET /api/account/paths`. */
  tree?: StoredCareerPathTree;
};

/**
 * Tree overlaps keep 4 decimals, rounded down so a move never crosses a threshold of 4 or fewer
 * decimals, such as `CLOSE_OVERLAP`, by rounding.
 */
export const TREE_OVERLAP_DECIMALS = 1e4;

/** A move's overlap as a tree stores it; the nudge stops 0.4321 flooring to 0.432 in floating point. */
export const treeOverlap = (value: number): number =>
  Math.floor(value * TREE_OVERLAP_DECIMALS + 1e-6) / TREE_OVERLAP_DECIMALS;

const clamp = (value: number, min: number, max: number): number =>
  Math.min(max, Math.max(min, value));

/** A route's step as the rating needs it. */
export type RatedStepInput = { overlap: number; nationalPay: number | null };

export type CareerPathRating = Pick<
  StoredCareerPath,
  'score' | 'label' | 'weakestOverlap' | 'nationalGainPct'
>;

/** A route's label from its stored score. */
export const pathLabelOf = (score: number): PathRatingLabel =>
  score >= PATH_STRONG_SCORE ? 'strong' : score >= PATH_GOOD_SCORE ? 'good' : 'possible';

/**
 * Rates a route from a job paying `startPay` (national; null when none is published). A route that
 * pays less at the end than at a step on the way is dropped (null): they'd stop earlier. Everything
 * else is kept. The rating is 0.6 skills (the weakest move, full at `PATH_FIT_CAP`) and 0.4 pay
 * (end against start): a rise counts only as far as the weakest move fits, a cut counts in full,
 * and a step on the way more than `PATH_WAY_DIP_TOLERANCE` below their pay now caps the pay part,
 * so such a route ranks lower but still counts among the locked paths (Josh, 29 Dec 2026).
 */
export const rateCareerPath = (
  startPay: number | null,
  steps: readonly RatedStepInput[]
): CareerPathRating | null => {
  const last = steps.at(-1);
  if (!last) {
    return null;
  }
  const endPay = last.nationalPay;
  const wayPays = steps
    .slice(0, -1)
    .map((step) => step.nationalPay)
    .filter((pay): pay is number => pay !== null);
  if (endPay !== null && wayPays.some((pay) => pay > endPay)) {
    return null;
  }
  const knownStart = startPay !== null && startPay > 0 ? startPay : null;
  const weakest = Math.min(...steps.map((step) => step.overlap));
  const gain =
    knownStart !== null && endPay !== null && endPay > 0 ? endPay / knownStart - 1 : null;
  const fit = Math.min(1, weakest / PATH_FIT_CAP);
  const fitGate = clamp(
    (weakest - PATH_PAY_GATE_FLOOR) / (PATH_FIT_CAP - PATH_PAY_GATE_FLOOR),
    0,
    1
  );
  const pay =
    gain === null
      ? knownStart === null
        ? 0
        : PATH_UNKNOWN_END_PAY_PENALTY
      : gain >= 0
        ? Math.min(1, gain / PATH_POSITIVE_PAY_CAP)
        : Math.max(-1, gain / PATH_NEGATIVE_PAY_FLOOR);
  let payTerm = pay >= 0 ? pay * fitGate : pay * fit;
  const wayDip =
    knownStart !== null && wayPays.length > 0 ? Math.min(...wayPays) / knownStart - 1 : 0;
  if (wayDip < -PATH_WAY_DIP_TOLERANCE) {
    payTerm = Math.min(payTerm, Math.max(-1, wayDip / PATH_NEGATIVE_PAY_FLOOR) * fit);
  }
  // labelled from the stored (rounded) score, so a stored 0.65 always reads as strong
  const score =
    Math.round(clamp(PATH_SKILLS_WEIGHT * fit + PATH_PAY_WEIGHT * payTerm, 0, 1) * 1e4) / 1e4;
  return {
    score,
    label: pathLabelOf(score),
    weakestOverlap: weakest,
    nationalGainPct: gain === null ? null : Math.round(gain * 1e4) / 1e4
  };
};

/** A title's words, lower case, a final "s" dropped, for comparing titles. */
export const roleTitleWords = (text: string): Set<string> =>
  new Set(
    text
      .toLowerCase()
      .split(/[^a-z0-9]+/)
      .filter(Boolean)
      .map((word) => word.replace(/s$/, ''))
  );

// words that say nothing about the field: joining words, and role nouns any field has
const TITLE_FILLER = new Set([
  'and',
  'of',
  'in',
  'the',
  'for',
  'other',
  'nec',
  'n',
  'e',
  'c',
  'all'
]);
const ROLE_NOUNS = new Set([
  'manager',
  'director',
  'officer',
  'worker',
  'clerk',
  'assistant',
  'specialist',
  'supervisor',
  'technician',
  'operator',
  'coordinator',
  'representative',
  'associate',
  'aide',
  'attendant',
  'professional',
  'official',
  'proprietor',
  'occupation',
  'senior',
  'head',
  'chief',
  'general'
]);

// a word's first five letters, so "biologist" matches "biological" and "chemist" "chemical"
const titleStem = (word: string): string => word.slice(0, 5);

const isLoneRoleNoun = (words: readonly string[]): boolean =>
  words.length === 1 && ROLE_NOUNS.has(words[0]!);

// up to three words, with no list ("Cooks, Restaurant", "Accountants and Auditors"), catch-all
// or field ("Welding trades")
const isPlainGroupName = (groupTitle: string): boolean =>
  !/[,()]|\b(and|other|all)\b|\b(trades|occupations)$/i.test(groupTitle.trim()) &&
  groupTitle.trim().split(/\s+/).length <= 3;

/** The group's name for one person: "Physician Assistants" to "Physician Assistant". */
export const singularTitle = (title: string): string =>
  title
    .trim()
    .replace(/wives$/, 'wife')
    .replace(/ies$/, 'y')
    .replace(/(ch|sh|ss|x)es$/, '$1')
    .replace(/([^s])s$/, '$1');

/** How a title matches a group's name: its field words, all shared words, and the words it adds. */
export type TitleMatch = {
  /** Shared words that say what the field is (not joining words or role nouns like "manager"). */
  field: number;
  shared: number;
  /** The title's words the group's name doesn't have. */
  extra: number;
  /** A lone role noun ("Director") against a longer name. */
  lone: boolean;
};

/**
 * Matches titles against one group's name, by word stems (so "Cosmetologist" matches
 * "Cosmetologists"): what picks a group's display title and, at import, its example licence.
 */
export const titleMatcher = (groupTitle: string): ((title: string) => TitleMatch) => {
  const target = [...roleTitleWords(groupTitle)].filter((word) => !TITLE_FILLER.has(word));
  const targetStems = new Set(target.map(titleStem));
  return (title) => {
    const own = [...roleTitleWords(title)].filter((word) => !TITLE_FILLER.has(word));
    const shared = own.filter((word) => targetStems.has(titleStem(word)));
    return {
      field: shared.filter((word) => !ROLE_NOUNS.has(word)).length,
      shared: shared.length,
      extra: own.length - shared.length,
      lone: isLoneRoleNoun(own) && target.length > 1
    };
  };
};

/**
 * The title to show for a job group: of its title groups' titles, the one most like the group's
 * own name, so a niche first title ("Pediatric Physician Assistant") doesn't stand for the whole
 * group. Field words (not joining words or role nouns like "manager") count first, then all shared
 * words, then the fewest words the name doesn't have; on a tie the earlier title, as stored best
 * first, stays. A lone role noun ("Director") never stands for a longer name. With no title
 * sharing a field word, the first stored title that isn't a lone role noun, else the group's name
 * (for one person when it's plain).
 */
export const pickGroupDisplayTitle = (
  groupTitle: string,
  titleGroups: readonly SocTitleGroup[] | undefined
): string => {
  const matchOf = titleMatcher(groupTitle);
  const candidates = (titleGroups ?? [])
    .flatMap((group) => group.titles)
    .filter((title) => title.trim())
    .map((title) => ({ title, ...matchOf(title) }))
    .filter((candidate) => !candidate.lone);
  let best: (typeof candidates)[number] | null = null;
  for (const candidate of candidates) {
    if (
      candidate.field > 0 &&
      (!best ||
        candidate.field > best.field ||
        (candidate.field === best.field &&
          (candidate.shared > best.shared ||
            (candidate.shared === best.shared && candidate.extra < best.extra))))
    ) {
      best = candidate;
    }
  }
  // a plain group name ("Physician Assistants") says it better than a title with words it lacks
  const plain = isPlainGroupName(groupTitle) ? singularTitle(groupTitle) : null;
  if (best && best.extra > 0 && plain) {
    return plain;
  }
  return best?.title ?? candidates[0]?.title ?? plain ?? groupTitle;
};

/** A job as the route builder reads it. */
export type CareerPathNode = Pick<SocSkillsDoc, 'soc' | 'title'> &
  Partial<
    Pick<
      SocSkillsDoc,
      | 'nationalPay'
      | 'links'
      | 'isUmbrella'
      | 'titleGroups'
      | 'hasHardRequirement'
      | 'requirementDetails'
    >
  >;

/** A management job: UK major group 1 (`1xxx`), US major group 11 (`11-xxxx`). */
export const isManagementSoc = (soc: string): boolean => /^1\d{3}$|^11-/.test(soc);

/**
 * The single move to their closest job that pays the same or more, if any: the place it keeps in
 * the free five (Josh, 29 Dec 2026). Closest is by overlap to 2 decimals, a near-tie going to the
 * better-ranked route (Josh, 30 Dec: home carers get senior care worker at 0.43 and +9% over
 * houseparents at 0.43 and +5%). Only a close move (`CLOSE_OVERLAP`) counts, and only when their
 * job has a published pay.
 */
const closestSameOrMoreRoute = (
  routes: readonly Route[],
  startPay: number | null,
  nodesBySoc: ReadonlyMap<string, CareerPathNode>
): Route | undefined => {
  if (startPay === null || startPay <= 0) {
    return undefined;
  }
  let best: Route | undefined;
  let bestCloseness = -1;
  for (const route of routes) {
    const overlap = route.overlaps[0]!;
    const endPay = nodesBySoc.get(route.socs[0]!)?.nationalPay ?? null;
    if (
      route.socs.length !== 1 ||
      overlap < CLOSE_OVERLAP ||
      endPay === null ||
      endPay < startPay
    ) {
      continue;
    }
    // routes are ranked, so the first at each closeness is the better route
    const closeness = Math.round(overlap * 100);
    if (closeness > bestCloseness) {
      best = route;
      bestCloseness = closeness;
    }
  }
  return best;
};

type Route = { socs: string[]; overlaps: number[]; rating: CareerPathRating };

/** The bigger pay rise first; a route with no published end pay ranks after any known figure. */
const byGainDesc = (a: Route, b: Route): number => {
  const gainA = a.rating.nationalGainPct;
  const gainB = b.rating.nationalGainPct;
  if (gainA === gainB) {
    return 0;
  }
  if (gainA === null) {
    return 1;
  }
  return gainB === null ? -1 : gainB - gainA;
};

/**
 * Every route of 1 to `PATH_MAX_MOVES` moves from `startSoc` along the stored links, never back to
 * a job already on it and never through a US umbrella group, rated (`rateCareerPath`) best first.
 * On a tie the closer weakest move ranks first, then the bigger pay rise, then fewer moves (many
 * routes reach the top score, and the job code alone would otherwise decide). The free five allow
 * at most `PATH_MAX_PER_END_JOB` ending at one job and, while other first moves can fill them,
 * `PATH_MAX_PER_FIRST_STEP` starting with one move, so one close first move can't fill all five.
 * One free place goes first to the single move to their closest job paying the same or more
 * (`closestSameOrMoreRoute`). The rest are counted, as routes and as the different jobs they end
 * at, and all of them are kept as the tree (openspec paths-whole-tree-data). `displayTitles` lets a
 * caller work each group's title out once for every job.
 */
export const buildCareerPaths = (
  startSoc: string,
  nodesBySoc: ReadonlyMap<string, CareerPathNode>,
  displayTitles: Map<string, string> = new Map()
): SocCareerPathsSummary => {
  const start = nodesBySoc.get(startSoc);
  const startPay = start?.nationalPay ?? null;
  const routes: Route[] = [];
  const walk = (soc: string, socs: string[], overlaps: number[], seen: Set<string>): void => {
    for (const link of nodesBySoc.get(soc)?.links ?? []) {
      const next = nodesBySoc.get(link.soc);
      if (!next || seen.has(link.soc) || next.isUmbrella) {
        continue;
      }
      const nextSocs = [...socs, link.soc];
      const nextOverlaps = [...overlaps, link.overlap];
      const rating = rateCareerPath(
        startPay,
        nextSocs.map((step, index) => ({
          overlap: nextOverlaps[index]!,
          nationalPay: nodesBySoc.get(step)?.nationalPay ?? null
        }))
      );
      if (rating) {
        routes.push({ socs: nextSocs, overlaps: nextOverlaps, rating });
      }
      if (nextSocs.length < PATH_MAX_MOVES) {
        walk(link.soc, nextSocs, nextOverlaps, new Set([...seen, link.soc]));
      }
    }
  };
  if (start) {
    walk(startSoc, [], [], new Set([startSoc]));
  }
  routes.sort(
    (a, b) =>
      b.rating.score - a.rating.score ||
      b.rating.weakestOverlap - a.rating.weakestOverlap ||
      byGainDesc(a, b) ||
      a.socs.length - b.socs.length ||
      a.socs.at(-1)!.localeCompare(b.socs.at(-1)!) ||
      a.socs.join('>').localeCompare(b.socs.join('>'))
  );
  const free: Route[] = [];
  const perEnd = new Map<string, number>();
  const perFirst = new Map<string, number>();
  const closest = closestSameOrMoreRoute(routes, startPay, nodesBySoc);
  if (closest) {
    free.push(closest);
    perEnd.set(closest.socs[0]!, 1);
    perFirst.set(closest.socs[0]!, 1);
  }
  // first pass keeps the first-move cap; a job with too few first moves for five then fills up
  // from the routes it held back, so the cap never leaves a free place empty
  for (const capFirst of [true, false]) {
    for (const route of routes) {
      if (free.length >= PATH_FREE_MAX) {
        break;
      }
      const end = route.socs.at(-1)!;
      const first = route.socs[0]!;
      if (
        !free.includes(route) &&
        (perEnd.get(end) ?? 0) < PATH_MAX_PER_END_JOB &&
        (!capFirst || (perFirst.get(first) ?? 0) < PATH_MAX_PER_FIRST_STEP)
      ) {
        free.push(route);
        perEnd.set(end, (perEnd.get(end) ?? 0) + 1);
        perFirst.set(first, (perFirst.get(first) ?? 0) + 1);
      }
    }
  }
  free.sort((a, b) => routes.indexOf(a) - routes.indexOf(b));
  const picked = new Set(free);
  const locked = routes.filter((route) => !picked.has(route));
  const titleOf = (soc: string): string => {
    const cached = displayTitles.get(soc);
    if (cached !== undefined) {
      return cached;
    }
    const node = nodesBySoc.get(soc)!;
    const title = pickGroupDisplayTitle(node.title, node.titleGroups);
    displayTitles.set(soc, title);
    return title;
  };
  const treeJobs: Record<string, TreeJobMeta> = {};
  for (const route of routes) {
    for (const soc of route.socs) {
      if (!treeJobs[soc]) {
        const node = nodesBySoc.get(soc)!;
        treeJobs[soc] = {
          t: titleOf(soc),
          g: node.title,
          p: node.nationalPay ?? null,
          m: isManagementSoc(soc),
          h: node.hasHardRequirement === true,
          // only a flagged job carries its reasons, so the tree barely grows
          ...(node.hasHardRequirement === true &&
            node.requirementDetails?.length && { q: node.requirementDetails })
        };
      }
    }
  }
  return {
    free: free.map((route) => ({
      steps: route.socs.map((soc, index) => ({
        soc,
        title: titleOf(soc),
        groupTitle: nodesBySoc.get(soc)!.title,
        overlap: route.overlaps[index]!
      })),
      ...route.rating
    })),
    moreRoutes: locked.length,
    moreEndJobs: new Set(locked.map((route) => route.socs.at(-1)!)).size,
    ...(routes.length > 0 && {
      tree: {
        j: treeJobs,
        r: routes.map((route) => ({
          s: route.socs,
          o: route.overlaps.map(treeOverlap),
          sc: route.rating.score
        }))
      }
    })
  };
};

/** One move as the page shows it, with official typical pay where the user works. */
export type CareerPathStepView = StoredCareerPathStep & {
  typicalPay: number | null;
  /** The figure is the country's, as the work area has none. */
  typicalPayNational: boolean;
  /** Against the step before (their own pay for the first move); null without both figures. */
  payChange: number | null;
  payChangePct: number | null;
  /** Why the job needs a licence or a required qualification, when it does (openspec paths-unlock). */
  hardRequirements?: TreeRequirementReason[];
};

export type CareerPathView = {
  steps: CareerPathStepView[];
  label: PathRatingLabel;
  weakestOverlap: number;
  endPay: number | null;
  /** End pay against their own pay, as a fraction; null without both. */
  gainOverUserPct: number | null;
};

/** One job's official typical pay where the user works, as the paths endpoints send it. */
export type PathJobPay = { typicalPay: number | null; national: boolean };
/** Typical pay by job code, for the jobs a response prices. */
export type PathPays = Record<string, PathJobPay>;

/**
 * A stored route as the page shows it: each step's typical pay (`pays`; a job not priced yet has
 * none), its change against the step before (their own pay first), and each flagged step's reasons.
 */
export const careerPathView = (
  path: Pick<StoredCareerPath, 'steps' | 'label' | 'weakestOverlap'>,
  pays: Readonly<PathPays>,
  userPay: number | null,
  requirementsOf: (soc: string) => TreeRequirementReason[] | undefined = () => undefined
): CareerPathView => {
  let previous = userPay;
  const steps = path.steps.map((step): CareerPathStepView => {
    const pay = pays[step.soc];
    const typicalPay = pay?.typicalPay ?? null;
    const payChange = typicalPay !== null && previous !== null ? typicalPay - previous : null;
    const payChangePct = payChange !== null && previous ? payChange / previous : null;
    const reasons = requirementsOf(step.soc);
    previous = typicalPay;
    return {
      soc: step.soc,
      title: step.title,
      groupTitle: step.groupTitle,
      overlap: step.overlap,
      typicalPay,
      typicalPayNational: pay?.national ?? false,
      payChange,
      payChangePct,
      ...(reasons?.length && { hardRequirements: reasons })
    };
  });
  const endPay = steps.at(-1)?.typicalPay ?? null;
  return {
    steps,
    label: path.label,
    weakestOverlap: path.weakestOverlap,
    endPay,
    gainOverUserPct: endPay !== null && userPay ? (endPay - userPay) / userPay : null
  };
};

/** A tree route as a stored path: titles from the tree's jobs, its label from its score. */
export const treeRoutePath = (
  route: StoredTreeRoute,
  jobs: Readonly<Record<string, TreeJobMeta>>
): Pick<StoredCareerPath, 'steps' | 'label' | 'weakestOverlap'> => ({
  steps: route.s.map((soc, index) => ({
    soc,
    title: jobs[soc]?.t ?? soc,
    groupTitle: jobs[soc]?.g ?? soc,
    overlap: route.o[index] ?? 0
  })),
  label: pathLabelOf(route.sc),
  weakestOverlap: Math.min(...route.o)
});

/** The list shows this many routes at a time. */
export const PATH_LIST_PAGE_SIZE = 20;

/** A route's key: its job codes in order, which identify it within one tree. */
export const routeKey = (socs: readonly string[]): string => socs.join('>');

/** The whole tree as an unlocked page gets it, with the start job's national pay for the filters. */
export type UnlockedCareerPathTree = StoredCareerPathTree & { startPay: number | null };

type ReadyPaths = {
  status: 'ready';
  /** The job group the paths start from, so the page needn't wait for the profile (6d-2b). */
  socCode: string;
  country: ConsumerCountry;
  currency: ConsumerCurrency;
  workAreaName: string | null;
  jobTitle: string;
  jobGroupTitle: string;
  userPay: number | null;
  /** The free five, always. */
  paths: CareerPathView[];
  moreRoutes: number;
  moreEndJobs: number;
};

/**
 * `GET /api/account/paths`: the free five and the locked counts, never a locked route, until the
 * job group is unlocked (openspec paths-unlock); then the whole tree, typical pay for the jobs it
 * draws first, and their chosen path.
 */
export type CareerPathsResponse =
  | { status: 'missing_job_group' }
  | { status: 'coming_soon' }
  | { status: 'no_links'; country: ConsumerCountry; jobGroupTitle: string }
  | (ReadyPaths & { unlocked: false })
  | (ReadyPaths & {
      unlocked: true;
      /** Free because a tree they paid for holds the job (6d decisions). */
      freeFromTree: boolean;
      tree: UnlockedCareerPathTree;
      /**
       * Official family names for the minor groups the tree's jobs are in (openspec
       * paths-grouped-web); empty until the names are imported, when the page keeps the single web.
       */
      families: Record<string, string>;
      pays: PathPays;
      chosenPath: CareerPathView | null;
      /** Essential skills of their job and every job on the tree, for the skill gaps (6d-2b). */
      essentialSkills: EssentialSkillsSlice;
      /** Skills their latest scored CV showed; null with no score or no matched skill. */
      cvMatchedSkillIds: string[] | null;
      /** `routeKey`s of the paths they kept on this tree, dived ones included. */
      keptPathKeys: string[];
      /** Paths kept free with Keep it: the ones `MAX_KEPT_PATHS` caps (dived paths don't count). */
      keptCount: number;
      /**
       * Each dived route's plan, by `routeKey` of the whole route (openspec paths-dive), with how
       * many of its moves the plan covers (paths-dive-length). `PathDiveSummary` in `pathDive.ts`,
       * which can't be imported here (it imports this file).
       */
      dives: Record<
        string,
        {
          diveId: string;
          endJobTitle: string;
          plannedMoves: number;
          totalMoves: number;
          /** The favourite version's rough total time (openspec paths-compare). */
          totalTime: string | null;
        }
      >;
      /** `routeKey`s of kept paths kept by something bought, a plan or a comparison: not Removable. */
      paidKeptKeys: string[];
      /**
       * Kept routes the tree doesn't hold (a Keep going route kept by a plan or a comparison), as
       * the page shows them, so they can be compared; their jobs' skills are in `essentialSkills`.
       */
      extraKeptPaths: { socs: string[]; segmentLengths: number[]; view: CareerPathView }[];
      /**
       * Saved detailed comparison summaries by their pair's key (`comparePairKey`), with no read of
       * the summaries. `PathCompareSummary` in `pathCompare.ts`, which imports this file.
       */
      comparisons: Record<
        string,
        {
          compareId: string;
          routeAKey: string;
          routeBKey: string;
          endTitleA: string;
          endTitleB: string;
        }
      >;
    });

/** The best-paid step among the free paths, when it pays more than `basePay` (their own pay). */
export const maxFreePathPay = (
  paths: readonly Pick<CareerPathView, 'steps'>[],
  basePay: number | null
): number | null => {
  const pays = paths.flatMap((path) =>
    path.steps.flatMap((step) => (step.typicalPay === null ? [] : [step.typicalPay]))
  );
  const max = pays.length ? Math.max(...pays) : null;
  return max !== null && max > (basePay ?? 0) ? max : null;
};

/**
 * How dark a step is shaded: 0 (plain) at or below their own pay, or with no figure, up to 4 at the
 * best-paid step among the free paths, in equal quarters between the two.
 */
export const payShadeLevel = (
  pay: number | null,
  basePay: number | null,
  maxPay: number | null
): 0 | 1 | 2 | 3 | 4 => {
  if (pay === null || maxPay === null) {
    return 0;
  }
  const floor = basePay ?? 0;
  if (pay <= floor || maxPay <= floor) {
    return 0;
  }
  const ratio = Math.min(1, (pay - floor) / (maxPay - floor));
  return ratio <= 0.25 ? 1 : ratio <= 0.5 ? 2 : ratio <= 0.75 ? 3 : 4;
};

// --- the five path filters (openspec paths-unlock, 6d decisions) --------------------------------

/** Biggest pay cut allowed at any step on the way, as a fraction of the start job's pay. */
export const PAY_CUT_LIMITS = ['any', 0.1, 0.2, 0.3, 0.4] as const;
export type PayCutLimit = (typeof PAY_CUT_LIMITS)[number];

export type PathTreeFilters = {
  maxPayCut: PayCutLimit;
  samePayOrMore: boolean;
  noManagement: boolean;
  fewerBigChanges: boolean;
  noHardRequirements: boolean;
};

export type PathFilterKey = keyof PathTreeFilters;
export const PATH_FILTER_KEYS: readonly PathFilterKey[] = [
  'maxPayCut',
  'samePayOrMore',
  'noManagement',
  'fewerBigChanges',
  'noHardRequirements'
];

export const DEFAULT_PATH_FILTERS: Readonly<PathTreeFilters> = Object.freeze({
  maxPayCut: 'any',
  samePayOrMore: false,
  noManagement: false,
  fewerBigChanges: false,
  noHardRequirements: false
});

/** Filters read back from the browser: anything unknown or malformed falls back to off. */
export const parsePathFilters = (raw: unknown): PathTreeFilters => {
  const value = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const flag = (key: Exclude<PathFilterKey, 'maxPayCut'>): boolean => value[key] === true;
  return {
    maxPayCut: (PAY_CUT_LIMITS as readonly unknown[]).includes(value.maxPayCut)
      ? (value.maxPayCut as PayCutLimit)
      : 'any',
    samePayOrMore: flag('samePayOrMore'),
    noManagement: flag('noManagement'),
    fewerBigChanges: flag('fewerBigChanges'),
    noHardRequirements: flag('noHardRequirements')
  };
};

/** How many filters are on. */
export const activePathFilterCount = (filters: PathTreeFilters): number =>
  PATH_FILTER_KEYS.filter((key) => filters[key] !== DEFAULT_PATH_FILTERS[key]).length;

/** What the filters read off one route: the import's dry run counts with the same facts. */
export type TreeRouteFacts = {
  /** The biggest drop below the start job's pay at any step, as a fraction (0 without figures). */
  maxDip: number;
  /** End pay against the start job's, as a fraction; null without both. */
  gain: number | null;
  managing: boolean;
  /** Moves less close than `CLOSE_OVERLAP`. */
  bigChanges: number;
  hard: boolean;
};

/**
 * A route's filter facts, from the tree's stored national pay (`p`), management (`m`) and hard
 * requirement (`h`) flags and its overlaps, against the start job's national pay: no read, so the
 * filters are instant.
 */
export const evaluateTreeRoute = (
  route: Pick<StoredTreeRoute, 's' | 'o'>,
  jobs: Readonly<Record<string, TreeJobMeta>>,
  startPay: number | null
): TreeRouteFacts => {
  const steps = route.s.map((soc) => jobs[soc]);
  const endPay = steps.at(-1)?.p ?? null;
  let maxDip = 0;
  for (const job of steps) {
    if (startPay && job?.p) {
      maxDip = Math.max(maxDip, (startPay - job.p) / startPay);
    }
  }
  return {
    maxDip,
    gain: startPay && endPay ? endPay / startPay - 1 : null,
    managing: steps.some((job) => job?.m === true),
    bigChanges: route.o.filter((overlap) => overlap < CLOSE_OVERLAP).length,
    hard: steps.some((job) => job?.h === true)
  };
};

/** Whether a route's facts pass one filter at a value. */
const passesFilter = (
  facts: TreeRouteFacts,
  key: PathFilterKey,
  filters: PathTreeFilters
): boolean => {
  switch (key) {
    case 'maxPayCut':
      return filters.maxPayCut === 'any' || facts.maxDip <= filters.maxPayCut;
    case 'samePayOrMore':
      return !filters.samePayOrMore || (facts.gain !== null && facts.gain >= 0);
    case 'noManagement':
      return !filters.noManagement || !facts.managing;
    case 'fewerBigChanges':
      return !filters.fewerBigChanges || facts.bigChanges <= 1;
    case 'noHardRequirements':
      return !filters.noHardRequirements || !facts.hard;
  }
};

export const factsPassFilters = (facts: TreeRouteFacts, filters: PathTreeFilters): boolean =>
  PATH_FILTER_KEYS.every((key) => passesFilter(facts, key, filters));

export const routePassesFilters = (
  route: Pick<StoredTreeRoute, 's' | 'o'>,
  filters: PathTreeFilters,
  jobs: Readonly<Record<string, TreeJobMeta>>,
  startPay: number | null
): boolean => factsPassFilters(evaluateTreeRoute(route, jobs, startPay), filters);

/** The routes that pass, in the tree's ranked order, and how many different jobs they end at. */
export const filterCareerPathTree = (
  tree: Pick<UnlockedCareerPathTree, 'j' | 'r' | 'startPay'>,
  filters: PathTreeFilters
): { routes: StoredTreeRoute[]; endJobs: number } => {
  const routes = tree.r.filter((route) =>
    routePassesFilters(route, filters, tree.j, tree.startPay)
  );
  return { routes, endJobs: new Set(routes.map((route) => route.s.at(-1)!)).size };
};

export type PathFilterPreviews = {
  maxPayCut: Record<string, number>;
  samePayOrMore: number;
  noManagement: number;
  fewerBigChanges: number;
  noHardRequirements: number;
};

/**
 * "Would leave N": how many routes each choice leaves with the other filters as they are. A
 * switch's count is for turning it on; each pay-cut limit's for picking it.
 */
export const filterPreviewCounts = (
  tree: Pick<UnlockedCareerPathTree, 'j' | 'r' | 'startPay'>,
  filters: PathTreeFilters
): PathFilterPreviews => {
  const facts = tree.r.map((route) => evaluateTreeRoute(route, tree.j, tree.startPay));
  const count = (next: PathTreeFilters): number =>
    facts.filter((route) => factsPassFilters(route, next)).length;
  return {
    maxPayCut: Object.fromEntries(
      PAY_CUT_LIMITS.map((limit) => [String(limit), count({ ...filters, maxPayCut: limit })])
    ),
    samePayOrMore: count({ ...filters, samePayOrMore: true }),
    noManagement: count({ ...filters, noManagement: true }),
    fewerBigChanges: count({ ...filters, fewerBigChanges: true }),
    noHardRequirements: count({ ...filters, noHardRequirements: true })
  };
};

/** A filter hiding a path, and the steps that trip it (none for "Fewer big changes" as a whole). */
export type PathHiddenReason = { filter: PathFilterKey; socs: string[] };

/**
 * Why the filters hide a (chosen) path: each filter it fails and the steps behind it, so the pinned
 * card can say "Technology director manages people" with a "Turn off" button (board 8, case 2).
 */
export const chosenPathHiddenReasons = (
  route: Pick<StoredTreeRoute, 's' | 'o'>,
  filters: PathTreeFilters,
  jobs: Readonly<Record<string, TreeJobMeta>>,
  startPay: number | null
): PathHiddenReason[] => {
  const facts = evaluateTreeRoute(route, jobs, startPay);
  const reasons: PathHiddenReason[] = [];
  for (const key of PATH_FILTER_KEYS) {
    if (passesFilter(facts, key, filters)) {
      continue;
    }
    const socs = route.s.filter((soc, index) => {
      const job = jobs[soc];
      switch (key) {
        case 'maxPayCut':
          return (
            filters.maxPayCut !== 'any' &&
            !!startPay &&
            !!job?.p &&
            (startPay - job.p) / startPay > filters.maxPayCut
          );
        case 'samePayOrMore':
          return index === route.s.length - 1;
        case 'noManagement':
          return job?.m === true;
        case 'fewerBigChanges':
          return (route.o[index] ?? 1) < CLOSE_OVERLAP;
        case 'noHardRequirements':
          return job?.h === true;
      }
    });
    reasons.push({ filter: key, socs });
  }
  return reasons;
};

/** At most this many kept paths per tree (6d-2b decisions). */
export const MAX_KEPT_PATHS = 5;

/**
 * Some jobs' essential skills as a response carries them: each label once, and each job's skill
 * ids, because the same skill turns up on many jobs of one tree.
 */
export type EssentialSkillsSlice = {
  labels: Record<string, string>;
  jobs: Record<string, string[]>;
};

/** The slice of `all` for `socs` (each once); a job with no skills listed gets none. */
export const sliceEssentialSkills = (
  all: Readonly<CountryEssentialSkills>,
  socs: readonly string[]
): EssentialSkillsSlice => {
  const slice: EssentialSkillsSlice = { labels: {}, jobs: {} };
  for (const soc of new Set(socs)) {
    const skills = all[soc];
    if (!skills) {
      continue;
    }
    slice.jobs[soc] = skills.map((skill) => skill.id);
    for (const skill of skills) {
      slice.labels[skill.id] = skill.l;
    }
  }
  return slice;
};

/** Merges a second slice into a first (Keep going's slices into the tree's), returning a new one. */
export const mergeEssentialSkills = (
  a: Readonly<EssentialSkillsSlice>,
  b: Readonly<EssentialSkillsSlice>
): EssentialSkillsSlice => ({
  labels: { ...a.labels, ...b.labels },
  jobs: { ...a.jobs, ...b.jobs }
});

export type StepSkillGapsResult = {
  /** `cv`: against the skills their scored CV showed; `job`: against the job before's. */
  mode: 'cv' | 'job';
  /** The step's essential skills missing from the CV (`cv`) or the job before (`job`). */
  gaps: SocEssentialSkill[];
  /** The step's job has no essential skills in the data, so there's nothing to compare. */
  noListedSkills: boolean;
};

/**
 * One move's skill gaps, instant and in the browser (6d-2b decisions). With a scored CV: the
 * job's essential skills the CV didn't show. The CV score matched CV skills only against their
 * current job's skills, so the page says some may be there already. Without one: the job's
 * essential skills the job before (`fromSoc`, their own job for the first move) doesn't list.
 */
export const stepSkillGaps = (
  fromSoc: string | null,
  toSoc: string,
  skills: Readonly<EssentialSkillsSlice>,
  cvMatchedSkillIds: readonly string[] | null
): StepSkillGapsResult => {
  const toIds = skills.jobs[toSoc] ?? [];
  const mode = cvMatchedSkillIds?.length ? 'cv' : 'job';
  const have = new Set(mode === 'cv' ? cvMatchedSkillIds : fromSoc ? skills.jobs[fromSoc] : []);
  return {
    mode,
    gaps: toIds.filter((id) => !have.has(id)).map((id) => ({ id, l: skills.labels[id] ?? id })),
    noListedSkills: toIds.length === 0
  };
};

/** One step of a path with its skill gaps, and the job they're measured from. */
export type PathStepGaps = StepSkillGapsResult & { fromTitle: string };

/**
 * Every step's skill gaps along a path, each move measured from the job before it (the start job
 * for the first). One walk for the page, the report and its PDF.
 */
export const pathSkillGaps = (
  start: { soc: string | null; title: string },
  steps: readonly Pick<CareerPathStepView, 'soc' | 'title'>[],
  skills: Readonly<EssentialSkillsSlice>,
  cvMatchedSkillIds: readonly string[] | null
): PathStepGaps[] => {
  let from = start;
  return steps.map((step) => {
    const result = {
      ...stepSkillGaps(from.soc, step.soc, skills, cvMatchedSkillIds),
      fromTitle: from.title
    };
    from = { soc: step.soc, title: step.title };
    return result;
  });
};

/**
 * "This may be the top of this path" (6d decisions): none of a job's own top paths pays more than
 * it does and at least one pays less. A route's change is its end pay against `basePay` when both
 * are known, otherwise its stored national change; a route with neither counts for nothing.
 */
export const isKeepGoingTopOfPath = (
  basePay: number | null,
  paths: readonly { endPay: number | null; nationalGainPct: number | null }[]
): boolean => {
  const changes = paths.map((path) =>
    path.endPay !== null && basePay !== null ? path.endPay - basePay : path.nationalGainPct
  );
  return (
    changes.every((change) => change === null || change <= 0) && changes.some((c) => (c ?? 0) < 0)
  );
};

/**
 * `GET /api/account/paths/keep-going`: a job's own top paths, priced against its own typical pay,
 * so a path can carry on from any end job (6d decisions).
 */
export type KeepGoingResponse =
  | { status: 'no_links'; soc: string; title: string }
  | {
      status: 'ready';
      soc: string;
      title: string;
      /** The job's typical pay where the user works, else its national pay. */
      basePay: number | null;
      mayBeTopOfPath: boolean;
      paths: CareerPathView[];
      essentialSkills: EssentialSkillsSlice;
    };
