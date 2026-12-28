// Skills data shared by the imports, the server read model and the features built on them
// (openspec skills-data-import, us-cv-skills): ESCO v1.2.1 skills joined to UK SOC 2020 unit groups
// and, through the ESCO–O*NET crosswalk, to US SOC 2018 job groups; the collections and doc ids
// they're stored under; the overlap and transfer-factor rules; and the scoring view (neighbour
// skills and the median) the imports work out so a score never reads a whole collection.
// Relative imports only: scripts/import-esco-skills.ts runs under plain tsx (CODE_STANDARDS §8).
import { socCountryOf } from './consumerAccount';
import type { ConsumerCountry } from './consumerAccount';

export const ESCO_VERSION = 'v1.2.1';
export const ESCO_SKILLS_COLLECTION = 'esco_skills';
export const UK_SOC_SKILLS_COLLECTION = 'uk_soc_skills';
export const USA_SOC_SKILLS_COLLECTION = 'usa_soc_skills';

/** Each country's job-group skills collection (CODE_STANDARDS §7: one per source table). */
export const SOC_SKILLS_COLLECTIONS: Record<ConsumerCountry, string> = {
  uk: UK_SOC_SKILLS_COLLECTION,
  usa: USA_SOC_SKILLS_COLLECTION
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
  /** The crosswalk match types used, on `crosswalk-close`/`crosswalk-broad` US docs. */
  matchTiers?: CrosswalkMatchTier[];
  importedAt: string;
};

/** One per country and ESCO version, beside the job docs: what a score needs from all of them. */
export type SocSkillsSummaryDoc = {
  country: ConsumerCountry;
  escoVersion: string;
  medianCoreSkillCount: number;
  unitCount: number;
  importedAt: string;
};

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

type NeighbourUnit = { soc: string; skills: readonly SocSkillEntry[] };

/**
 * Each job's neighbour skills, for one country's jobs: the skills of other jobs whose overlap
 * with it is `CLOSE_OVERLAP` or more that it doesn't list itself, each at its highest weight, by
 * weight then id, at most `JOB_SKILLS_NEIGHBOUR_MAX`. Worked out at import so a CV score reads
 * one doc instead of every job (CODE_STANDARDS §7).
 */
export const neighbourSkillsFor = (
  units: readonly NeighbourUnit[]
): Map<string, SocNeighbourSkill[]> => {
  const weights = units.map((unit) => skillWeightMap(unit.skills));
  const result = new Map<string, SocNeighbourSkill[]>();
  units.forEach((unit, index) => {
    const own = weights[index]!;
    const best = new Map<string, SocNeighbourSkill>();
    units.forEach((other, otherIndex) => {
      if (otherIndex === index || overlap(own, weights[otherIndex]!) < CLOSE_OVERLAP) {
        return;
      }
      for (const skill of other.skills) {
        if (own.has(skill.skillId) || skill.weight <= (best.get(skill.skillId)?.weight ?? -1)) {
          continue;
        }
        best.set(skill.skillId, {
          skillId: skill.skillId,
          label: skill.label,
          weight: skill.weight
        });
      }
    });
    result.set(
      unit.soc,
      [...best.values()]
        .sort((a, b) => b.weight - a.weight || a.skillId.localeCompare(b.skillId))
        .slice(0, JOB_SKILLS_NEIGHBOUR_MAX)
    );
  });
  return result;
};
