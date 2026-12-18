// Skills data shared by the 2c import, the server read model and the features built on them
// (openspec skills-data-import): ESCO v1.2.1 skills joined to UK SOC 2020 unit groups, the
// collections and doc ids they're stored under, and the overlap and transfer-factor rules.
// Relative imports only: scripts/import-esco-skills.ts runs under plain tsx (CODE_STANDARDS §8).
import { SOC_CODE_PATTERN } from './consumerAccount';

export const ESCO_VERSION = 'v1.2.1';
export const ESCO_SKILLS_COLLECTION = 'esco_skills';
export const UK_SOC_SKILLS_COLLECTION = 'uk_soc_skills';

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

export type SocSkillJoinMethod = 'title' | 'isco-fallback';

export type SocSkillsDoc = {
  country: 'uk';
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

/** `uk-<soc>-esco-v1.2.1`. */
export const ukSocSkillsDocId = (soc: string, version: string = ESCO_VERSION): string => {
  if (!SOC_CODE_PATTERN.test(soc)) {
    throw new Error(`Invalid SOC unit code: "${soc}"`);
  }
  checkVersion(version);
  return `uk-${soc}-esco-${version}`;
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
