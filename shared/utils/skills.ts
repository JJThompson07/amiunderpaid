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
/** A job links to another sharing at least this much (openspec job-links, Josh 28 Dec 2026). */
export const LINK_MIN_OVERLAP = 0.1;
/** Each job keeps at most this many closest jobs. */
export const JOB_LINKS_MAX = 10;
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
