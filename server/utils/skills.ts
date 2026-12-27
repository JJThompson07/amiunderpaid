// UK SOC skills read model (openspec skills-data-import): a unit group's ESCO skills, as
// scripts/import-esco-skills.ts wrote them to `uk_soc_skills`, and the transfer factor between two
// units. Read by the features built on 2c (3a's experience band, 3b's CV score). The model and the
// vectors never run here: the import did the matching offline.
import { isAnySocCode, SOC_CODE_PATTERN } from '../../shared/utils/consumerAccount';
import {
  CLOSE_OVERLAP,
  ESCO_VERSION,
  MAX_TRANSFER,
  MIN_TRANSFER,
  overlap,
  skillWeightMap,
  transferFactorBetween,
  UK_SOC_SKILLS_COLLECTION,
  ukSocSkillsDocId,
  USABLE_CORE_SKILLS
} from '../../shared/utils/skills';
import type { SocSkillsDoc } from '../../shared/utils/skills';
import { singleFlight } from './singleFlight';
import { useAdminFirestore } from './firebase';

export const SKILLS_CACHE_TTL_MS = 6 * 60 * 60 * 1000;
// 412 unit groups per ESCO version: the cap bounds memory, not the working set
export const SKILLS_CACHE_MAX_ENTRIES = 500;

export type SkillsOptions = { version?: string };

const cache = new Map<string, { value: SocSkillsDoc | null; expiresAt: number }>();

/** Test hook. */
export const clearSkillsCache = (): void => {
  cache.clear();
};

/** Test hook. */
export const skillsCacheSize = (): number => cache.size;

const writeCache = (key: string, value: SocSkillsDoc | null, now: number): void => {
  for (const [entryKey, entry] of cache) {
    if (entry.expiresAt <= now) {
      cache.delete(entryKey);
    }
  }
  cache.delete(key);
  // FIFO: Maps iterate in insertion order, so the first key is the oldest write
  while (cache.size >= SKILLS_CACHE_MAX_ENTRIES) {
    cache.delete(cache.keys().next().value as string);
  }
  cache.set(key, { value, expiresAt: now + SKILLS_CACHE_TTL_MS });
};

/**
 * A UK SOC 2020 unit group's skills, or null for a code that isn't a unit group's or has no doc.
 * A Firestore failure throws and isn't cached.
 */
export const getUkSocSkills = async (
  soc: string,
  options: SkillsOptions = {}
): Promise<SocSkillsDoc | null> => {
  if (!SOC_CODE_PATTERN.test(soc)) {
    return null;
  }
  const id = ukSocSkillsDocId(soc, options.version ?? ESCO_VERSION);
  const hit = cache.get(id);
  if (hit && hit.expiresAt > Date.now()) {
    return hit.value;
  }
  const snap = await useAdminFirestore().collection(UK_SOC_SKILLS_COLLECTION).doc(id).get();
  const value = snap.exists ? (snap.data() as SocSkillsDoc) : null;
  writeCache(id, value, Date.now());
  return value;
};

/**
 * The experience band's transfer factor between two units: 0.5 for the same unit, 0.1 when either
 * has no skills to compare, otherwise from their skills overlap.
 */
export const getTransferFactorForSocs = async (
  fromSoc: string,
  toSoc: string,
  options: SkillsOptions = {}
): Promise<number> => {
  // the same job keeps the most; a US code has no skills to compare until 10c (O*NET), so two
  // different US jobs get the least (openspec us-accounts-profile)
  if (fromSoc === toSoc && isAnySocCode(fromSoc)) {
    return MAX_TRANSFER;
  }
  const [from, to] = await Promise.all([
    getUkSocSkills(fromSoc, options),
    getUkSocSkills(toSoc, options)
  ]);
  if (!from?.skills.length || !to?.skills.length) {
    return MIN_TRANSFER;
  }
  return transferFactorBetween(from.skills, to.skills);
};

// ---- The CV score's view of a job's skills (openspec cv-score, design §2) ----

/** Only for an empty catalogue (an unseeded emulator): a typical job's core skill count. */
export const DEFAULT_MEDIAN_CORE_SKILLS = 10;

type CatalogUnit = {
  soc: string;
  /** Highest weight first, as stored. */
  essential: Map<string, string>;
  desirable: Map<string, string>;
  weights: Map<string, number>;
};
type Catalog = { units: Map<string, CatalogUnit>; medianCoreSkillCount: number };

let catalogCache: { version: string; value: Catalog; expiresAt: number } | null = null;

/** Test hook. */
export const clearScoringCatalogCache = (): void => {
  catalogCache = null;
};

const medianOf = (values: number[]): number => {
  if (values.length === 0) {
    return DEFAULT_MEDIAN_CORE_SKILLS;
  }
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1
    ? sorted[middle]!
    : Math.round((sorted[middle - 1]! + sorted[middle]!) / 2);
};

/**
 * Every unit group's skills for one ESCO version, kept compact in memory for 6 hours: about 400
 * docs read once per instance. A Firestore failure throws and isn't cached, so a score is never
 * worked out against a list that failed to load.
 */
const loadCatalog = async (version: string, now: number): Promise<Catalog> => {
  if (catalogCache && catalogCache.version === version && catalogCache.expiresAt > now) {
    return catalogCache.value;
  }
  // scores arriving together on a cold instance share one read of the whole catalog
  return singleFlight(`uk-soc-catalog:${version}`, () => readCatalog(version, now));
};

const readCatalog = async (version: string, now: number): Promise<Catalog> => {
  const snapshot = await useAdminFirestore()
    .collection(UK_SOC_SKILLS_COLLECTION)
    .where('escoVersion', '==', version)
    .get();
  const units = new Map<string, CatalogUnit>();
  for (const doc of snapshot.docs) {
    const data = doc.data() as SocSkillsDoc;
    if (!SOC_CODE_PATTERN.test(String(data.soc)) || !Array.isArray(data.skills)) {
      continue;
    }
    const essential = new Map<string, string>();
    const desirable = new Map<string, string>();
    for (const skill of data.skills) {
      // core skills are the essential ones, never the career map's coreSkillCount (design §2)
      (skill.importance === 'essential' ? essential : desirable).set(skill.skillId, skill.label);
    }
    units.set(data.soc, {
      soc: data.soc,
      essential,
      desirable,
      weights: skillWeightMap(data.skills)
    });
  }
  const usable = [...units.values()]
    .map((unit) => unit.essential.size)
    .filter((count) => count >= USABLE_CORE_SKILLS);
  const value = { units, medianCoreSkillCount: medianOf(usable) };
  catalogCache = { version, value, expiresAt: now + SKILLS_CACHE_TTL_MS };
  return value;
};

export type UkSocScoringContext = {
  /** The unit has at least 5 essential skills: a checklist and a job-specific rating. */
  hasUsableList: boolean;
  /** The unit's essential skill count (0 with no unit). */
  coreSkillCount: number;
  /** The median essential count across usable units: the general rating's target. */
  medianCoreSkillCount: number;
  /** Skill id to label, highest weight first. */
  essentialSkills: Map<string, string>;
  desirableSkills: Map<string, string>;
  /** Skills of closely related units (overlap 0.3 or more) the unit doesn't list itself. */
  neighbourSkills: Map<string, string>;
};

/**
 * A job's skills as the CV score counts them: its essential (core) and desirable skills, the
 * skills of its close neighbours, and the median core count the general rating uses when the job
 * has no usable list or no job group is chosen.
 */
export const getUkSocScoringContext = async (
  soc: string | null,
  { version = ESCO_VERSION, now = Date.now() }: SkillsOptions & { now?: number } = {}
): Promise<UkSocScoringContext> => {
  const catalog = await loadCatalog(version, now);
  const unit = soc ? catalog.units.get(soc) : undefined;
  if (!unit) {
    return {
      hasUsableList: false,
      coreSkillCount: 0,
      medianCoreSkillCount: catalog.medianCoreSkillCount,
      essentialSkills: new Map(),
      desirableSkills: new Map(),
      neighbourSkills: new Map()
    };
  }
  const neighbourWeights = new Map<string, number>();
  const neighbourLabels = new Map<string, string>();
  for (const other of catalog.units.values()) {
    if (other.soc === unit.soc || overlap(unit.weights, other.weights) < CLOSE_OVERLAP) {
      continue;
    }
    for (const [id, label] of [...other.essential, ...other.desirable]) {
      if (unit.weights.has(id)) {
        continue;
      }
      const weight = other.weights.get(id) ?? 0;
      if (weight > (neighbourWeights.get(id) ?? -1)) {
        neighbourWeights.set(id, weight);
        neighbourLabels.set(id, label);
      }
    }
  }
  const neighbourSkills = new Map(
    [...neighbourWeights]
      .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
      .map(([id]) => [id, neighbourLabels.get(id)!])
  );
  return {
    hasUsableList: unit.essential.size >= USABLE_CORE_SKILLS,
    coreSkillCount: unit.essential.size,
    medianCoreSkillCount: catalog.medianCoreSkillCount,
    essentialSkills: new Map(unit.essential),
    desirableSkills: new Map(unit.desirable),
    neighbourSkills
  };
};
