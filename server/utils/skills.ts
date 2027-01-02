// Job-group skills read model (openspec skills-data-import, us-cv-skills): a UK or US job group's
// ESCO skills, as scripts/import-esco-skills.ts wrote them to `uk_soc_skills` or `usa_soc_skills`,
// the transfer factor between two jobs, and the CV score's view of a job. Read by the features
// built on 2c (3a's experience band, 3b's CV score). The model and the vectors never run here: the
// import did the matching offline, and worked out each job's neighbour skills and each country's
// median and each job's links to its closest jobs (openspec job-links) too, so a request reads only the docs it needs, never a whole collection (CODE_STANDARDS
// §7). The US switch is checked here and nowhere else: while US accounts are off, a US code has no
// skills, so suggestions, transfer factors and the CV score all follow it.
import { isAnySocCode, socCountryOf } from '../../shared/utils/consumerAccount';
import type { ConsumerCountry } from '../../shared/utils/consumerAccount';
import {
  DEFAULT_MEDIAN_CORE_SKILLS,
  ESCO_VERSION,
  MAX_TRANSFER,
  MIN_TRANSFER,
  socSkillsCollectionFor,
  socSkillsDocId,
  socSkillsEssentialPartDocId,
  socSkillsFamiliesDocId,
  socSkillsSummaryDocId,
  transferFactorBetween,
  USABLE_CORE_SKILLS
} from '../../shared/utils/skills';
import type {
  CountryEssentialSkills,
  SocEssentialSkillsPartDoc,
  SocJobFamiliesDoc,
  SocJobLink,
  SocSkillsDoc,
  SocSkillsSummaryDoc,
  SocTitleGroup
} from '../../shared/utils/skills';
import { singleFlight } from './singleFlight';
import { useAdminFirestore } from './firebase';
import { usAccountsActive } from '../../shared/utils/usAccounts';

export const SKILLS_CACHE_TTL_MS = 6 * 60 * 60 * 1000;
// 412 UK and 1,111 US job groups per ESCO version, plus a summary doc and the merged essential
// skills each: the cap bounds memory, not the working set
export const SKILLS_CACHE_MAX_ENTRIES = 2000;

export type SkillsOptions = { version?: string; now?: number };

type Cached =
  SocSkillsDoc | SocSkillsSummaryDoc | CountryEssentialSkills | Record<string, string> | null;

const cache = new Map<string, { value: Cached; expiresAt: number }>();

/** Test hook. */
export const clearSkillsCache = (): void => {
  cache.clear();
};

/** Test hook. */
export const skillsCacheSize = (): number => cache.size;

const writeCache = (key: string, value: Cached, now: number): void => {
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
 * One doc, cached for 6 hours; reads arriving together on a cold instance share one. A Firestore
 * failure throws and isn't cached, so nothing is worked out against a doc that didn't load.
 */
const readDoc = async <T extends Cached>(
  country: ConsumerCountry,
  id: string,
  now: number
): Promise<T> => {
  const hit = cache.get(id);
  if (hit && hit.expiresAt > now) {
    return hit.value as T;
  }
  return singleFlight(`skills:${id}`, async () => {
    const snap = await useAdminFirestore()
      .collection(socSkillsCollectionFor(country))
      .doc(id)
      .get();
    const value = snap.exists ? (snap.data() as T) : null;
    writeCache(id, value, now);
    return value as T;
  });
};

const usAccountsOn = (): boolean => usAccountsActive(useRuntimeConfig().public);

/** A code's country, or null for a code that isn't one, or a US code while US accounts are off. */
const liveCountryOf = (soc: string): ConsumerCountry | null => {
  const country = socCountryOf(soc);
  return country === 'usa' && !usAccountsOn() ? null : country;
};

/**
 * A UK SOC 2020 unit group's or a US SOC 2018 job group's skills, or null for a code that isn't
 * one, has no doc, or is a US code while US accounts are off.
 */
export const getSocSkills = async (
  soc: string,
  options: SkillsOptions = {}
): Promise<SocSkillsDoc | null> => {
  const country = liveCountryOf(soc);
  if (!country) {
    return null;
  }
  const id = socSkillsDocId(soc, options.version ?? ESCO_VERSION);
  return readDoc<SocSkillsDoc | null>(country, id, options.now ?? Date.now());
};

export type SocLinksResult = {
  soc: string;
  country: ConsumerCountry;
  title: string;
  /** Official national median pay and its year, or null when none is published. */
  nationalPay: number | null;
  payYear: number | null;
  skillLevel: number;
  isUmbrella: boolean;
  /** The job's closest jobs, closest first; empty before the 6a import or when none is close. */
  links: SocJobLink[];
  /** Its job titles grouped by shared skills (openspec other-roles); empty before the 6a+ import. */
  titleGroups: SocTitleGroup[];
};

/**
 * A job's links to the jobs its skills could lead to (openspec job-links), from its skills doc
 * through the same cache, so Other roles for you (6a+) and the path tree (6b) share one read. Null
 * where `getSocSkills` is null; a doc imported before 6a reads as no links and no pay.
 */
export const getSocLinks = async (
  soc: string,
  options: SkillsOptions = {}
): Promise<SocLinksResult | null> => {
  const doc = await getSocSkills(soc, options);
  if (!doc) {
    return null;
  }
  return {
    soc: doc.soc,
    country: doc.country,
    title: doc.title,
    nationalPay: doc.nationalPay ?? null,
    payYear: doc.payYear ?? null,
    skillLevel: doc.skillLevel,
    isUmbrella: doc.isUmbrella === true,
    links: Array.isArray(doc.links) ? doc.links : [],
    titleGroups: Array.isArray(doc.titleGroups) ? doc.titleGroups : []
  };
};

/**
 * Several job groups' skills docs at once (openspec other-roles: a job's linked groups), through
 * the same cache: the cached ones from memory, the rest in one `getAll`. Codes that aren't one, or
 * US codes while US accounts are off, and codes with no doc are left out of the map. A Firestore
 * failure throws and caches nothing.
 */
export const getSocSkillsBatch = async (
  socs: readonly string[],
  options: SkillsOptions = {}
): Promise<Map<string, SocSkillsDoc>> => {
  const now = options.now ?? Date.now();
  const version = options.version ?? ESCO_VERSION;
  const found = new Map<string, SocSkillsDoc>();
  const missing: { soc: string; id: string; country: ConsumerCountry }[] = [];
  for (const soc of new Set(socs)) {
    const country = liveCountryOf(soc);
    if (!country) {
      continue;
    }
    const id = socSkillsDocId(soc, version);
    const hit = cache.get(id);
    if (hit && hit.expiresAt > now) {
      if (hit.value) {
        found.set(soc, hit.value as SocSkillsDoc);
      }
    } else {
      missing.push({ soc, id, country });
    }
  }
  if (missing.length > 0) {
    const db = useAdminFirestore();
    const snaps = await db.getAll(
      ...missing.map(({ id, country }) => db.collection(socSkillsCollectionFor(country)).doc(id))
    );
    snaps.forEach((snap, index) => {
      const { soc, id } = missing[index]!;
      const value = snap.exists ? (snap.data() as SocSkillsDoc) : null;
      writeCache(id, value, now);
      if (value) {
        found.set(soc, value);
      }
    });
  }
  return found;
};

/** A country's summary doc (the general rating's median), or null before its first import. */
export const getSocSkillsSummary = (
  country: ConsumerCountry,
  options: SkillsOptions = {}
): Promise<SocSkillsSummaryDoc | null> =>
  readDoc<SocSkillsSummaryDoc | null>(
    country,
    socSkillsSummaryDocId(country, options.version ?? ESCO_VERSION),
    options.now ?? Date.now()
  );

/**
 * The experience band's transfer factor between two jobs, in either country: 0.5 for the same
 * job, 0.1 when either has no skills to compare, otherwise from their ESCO skills overlap (UK and
 * US jobs share ESCO's skills, so a UK job and a US one compare like any two).
 */
export const getTransferFactorForSocs = async (
  fromSoc: string,
  toSoc: string,
  options: SkillsOptions = {}
): Promise<number> => {
  if (fromSoc === toSoc && isAnySocCode(fromSoc)) {
    return MAX_TRANSFER;
  }
  const [from, to] = await Promise.all([
    getSocSkills(fromSoc, options),
    getSocSkills(toSoc, options)
  ]);
  if (!from?.skills.length || !to?.skills.length) {
    return MIN_TRANSFER;
  }
  return transferFactorBetween(from.skills, to.skills);
};

// ---- The CV score's view of a job's skills (openspec cv-score, design §2) ----

export type SocScoringContext = {
  /** The job has at least 5 essential skills: a checklist and a job-specific rating. */
  hasUsableList: boolean;
  /** The job's essential skill count (0 with no job). */
  coreSkillCount: number;
  /** The median essential count across the country's usable jobs: the general rating's target. */
  medianCoreSkillCount: number;
  /** Skill id to label, highest weight first. */
  essentialSkills: Map<string, string>;
  desirableSkills: Map<string, string>;
  /** Skills of closely related jobs (overlap 0.3 or more) the job doesn't list itself. */
  neighbourSkills: Map<string, string>;
};

/**
 * A job's skills as the CV score counts them: its essential (core) and desirable skills, the
 * skills of its close neighbours, and the median core count the general rating uses when the job
 * has no usable list or no job group is chosen. Two reads at most, both cached: the job's doc and
 * its country's summary. With no job, `country` picks the median (a US account's is the US one).
 */
export const getSocScoringContext = async (
  soc: string | null,
  { country, ...options }: SkillsOptions & { country?: ConsumerCountry } = {}
): Promise<SocScoringContext> => {
  const shaped = soc ? socCountryOf(soc) : null;
  const wanted = shaped ?? country ?? 'uk';
  // with US accounts off a US code has no skills and takes the UK median, as before 10c
  const medianCountry = wanted === 'usa' && !usAccountsOn() ? 'uk' : wanted;
  const [doc, summary] = await Promise.all([
    soc ? getSocSkills(soc, options) : Promise.resolve(null),
    getSocSkillsSummary(medianCountry, options)
  ]);
  const medianCoreSkillCount = summary?.medianCoreSkillCount ?? DEFAULT_MEDIAN_CORE_SKILLS;
  if (!doc || !Array.isArray(doc.skills)) {
    return {
      hasUsableList: false,
      coreSkillCount: 0,
      medianCoreSkillCount,
      essentialSkills: new Map(),
      desirableSkills: new Map(),
      neighbourSkills: new Map()
    };
  }
  const essentialSkills = new Map<string, string>();
  const desirableSkills = new Map<string, string>();
  for (const skill of doc.skills) {
    // core skills are the essential ones, never the career map's coreSkillCount (design §2)
    (skill.importance === 'essential' ? essentialSkills : desirableSkills).set(
      skill.skillId,
      skill.label
    );
  }
  return {
    hasUsableList: essentialSkills.size >= USABLE_CORE_SKILLS,
    coreSkillCount: essentialSkills.size,
    medianCoreSkillCount,
    essentialSkills,
    desirableSkills,
    neighbourSkills: new Map(
      (doc.neighbourSkills ?? []).map((skill) => [skill.skillId, skill.label])
    )
  };
};

/**
 * Every job's essential skills in a country, by job code (openspec paths-gaps-and-report): the
 * summary doc says how many part docs there are, and one `getAll` reads them all; the merged map
 * is cached like any doc, so a warm read costs nothing. Empty while US accounts are off for the
 * US, and before the 6d-2b import has written the parts (that empty answer isn't cached, so the
 * gaps appear once the summary's own cache turns over). A Firestore failure throws, uncached.
 */
export const getCountryEssentialSkills = async (
  country: ConsumerCountry,
  options: SkillsOptions = {}
): Promise<CountryEssentialSkills> => {
  if (country === 'usa' && !usAccountsOn()) {
    return {};
  }
  const version = options.version ?? ESCO_VERSION;
  const now = options.now ?? Date.now();
  const key = `essential:${socSkillsSummaryDocId(country, version)}`;
  const hit = cache.get(key);
  if (hit && hit.expiresAt > now) {
    return hit.value as CountryEssentialSkills;
  }
  return singleFlight(`skills:${key}`, async () => {
    const parts = (await getSocSkillsSummary(country, options))?.essentialSkillsParts ?? 0;
    if (parts <= 0) {
      return {};
    }
    const db = useAdminFirestore();
    const snaps = await db.getAll(
      ...Array.from({ length: parts }, (_, part) =>
        db
          .collection(socSkillsCollectionFor(country))
          .doc(socSkillsEssentialPartDocId(country, part, version))
      )
    );
    const merged: CountryEssentialSkills = {};
    for (const snap of snaps) {
      if (snap.exists) {
        Object.assign(merged, (snap.data() as SocEssentialSkillsPartDoc).jobs);
      }
    }
    writeCache(key, merged, now);
    return merged;
  });
};

/**
 * The country's official job family names (SOC minor groups) by code, for the grouped paths web
 * (openspec paths-grouped-web): one small doc the import writes, cached like the rest. Empty for
 * the US while its accounts are off, and before the import has written the doc; that empty answer
 * isn't cached, so the grouped web appears as soon as the doc exists. A Firestore failure throws,
 * uncached.
 */
export const getCountryJobFamilies = async (
  country: ConsumerCountry,
  options: SkillsOptions = {}
): Promise<Record<string, string>> => {
  if (country === 'usa' && !usAccountsOn()) {
    return {};
  }
  const version = options.version ?? ESCO_VERSION;
  const now = options.now ?? Date.now();
  const id = socSkillsFamiliesDocId(country, version);
  const hit = cache.get(id);
  if (hit && hit.expiresAt > now) {
    return hit.value as Record<string, string>;
  }
  return singleFlight(`skills:${id}`, async () => {
    const snap = await useAdminFirestore()
      .collection(socSkillsCollectionFor(country))
      .doc(id)
      .get();
    if (!snap.exists) {
      return {};
    }
    const families = (snap.data() as SocJobFamiliesDoc).families ?? {};
    writeCache(id, families, now);
    return families;
  });
};
