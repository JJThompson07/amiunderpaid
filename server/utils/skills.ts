// UK SOC skills read model (openspec skills-data-import): a unit group's ESCO skills, as
// scripts/import-esco-skills.ts wrote them to `uk_soc_skills`, and the transfer factor between two
// units. Read by the features built on 2c (3a's experience band, 3b's CV score). The model and the
// vectors never run here: the import did the matching offline.
import { SOC_CODE_PATTERN } from '../../shared/utils/consumerAccount';
import {
  ESCO_VERSION,
  MAX_TRANSFER,
  MIN_TRANSFER,
  transferFactorBetween,
  UK_SOC_SKILLS_COLLECTION,
  ukSocSkillsDocId
} from '../../shared/utils/skills';
import type { SocSkillsDoc } from '../../shared/utils/skills';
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
  if (fromSoc === toSoc && SOC_CODE_PATTERN.test(fromSoc)) {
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
