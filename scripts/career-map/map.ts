/**
 * The career map logic (user-login-feature, "Before 2c: career map test"): ESCO skills joined to
 * SOC 2020 unit groups three ways (through ISCO-08, by exact job title, and by job title matched
 * by meaning), a ladder per field
 * and sideways branches by skills overlap.
 * Pure functions only; sources.ts reads the files. The weights, overlap and transfer factor live
 * in shared/utils/skills.ts, which the 2c import and the app share (relative import: scripts run
 * under plain tsx, CODE_STANDARDS §8).
 */
import {
  cleanRoleTitle,
  CLOSE_OVERLAP,
  CORE_WEIGHT,
  ESSENTIAL_WEIGHT,
  MAX_TRANSFER,
  MIN_TRANSFER,
  OPTIONAL_WEIGHT,
  overlap,
  transferFactor,
  USABLE_CORE_SKILLS
} from '../../shared/utils/skills';

export {
  CLOSE_OVERLAP,
  CORE_WEIGHT,
  ESSENTIAL_WEIGHT,
  MAX_TRANSFER,
  MIN_TRANSFER,
  OPTIONAL_WEIGHT,
  USABLE_CORE_SKILLS,
  overlap,
  transferFactor
};

export type Unit = {
  soc: string;
  title: string;
  major: number;
};

export type EscoOccupation = {
  uri: string;
  label: string;
  /** Preferred and alternative labels, lower case. */
  labels: string[];
  isco: string;
};

/** One coding index entry: its unit, its ISCO-08 code and its job title in natural word order. */
export type IndexEntry = {
  soc: string;
  isco: string;
  title: string;
};

export type JoinMethod = 'isco' | 'title' | 'isco-fallback';

/**
 * Finds the ESCO occupations an index entry's title names. `rejected` marks a title that came
 * close but was turned away (another ISCO group, or under the similarity threshold).
 */
export type TitleMatcher = (entry: IndexEntry) => {
  occupations: EscoOccupation[];
  rejected: boolean;
};

/** A unit-length embedding of a job title or label. */
export type Vector = Float32Array;

export type EscoRelation = {
  occupationUri: string;
  skillUri: string;
  essential: boolean;
};

/** Skill URI → weight, 0 to 1. */
export type SkillWeights = Map<string, number>;

export type IscoProfile = {
  occupations: string[];
  skills: SkillWeights;
  /** Skill URI → share of the occupations listing it as essential, averaged like `skills`. */
  essential: SkillWeights;
};

export type SocProfile = {
  soc: string;
  /** ISCO codes this unit's index entries carry, with their share of the entries. */
  iscoShares: { isco: string; share: number; matched: boolean }[];
  /** Share of the unit's index entries whose ISCO group has ESCO occupations. */
  matchedShare: number;
  occupations: string[];
  skills: SkillWeights;
  /**
   * Skill URI → share of the unit's matched ESCO occupations listing it as essential, blended with
   * the same shares as `skills`. Keeps ESCO's essential/optional flag, which `skills` can't: an
   * optional skill weighs 0.5 there.
   */
  essential: SkillWeights;
  method: JoinMethod;
  /** Same signature, same skills: what the profile was built from. */
  signature: string;
  /** Title join only: ESCO occupations matched, with how many index entries matched each. */
  titleMatches?: { label: string; entries: number }[];
  /** Title joins only: titles turned away (another ISCO group, or too dissimilar). */
  rejected?: number;
};

/**
 * SOC 2020 skill level by major group (ONS SOC 2020 Volume 1): 4 for managers and
 * professionals, 3 for associate professional and skilled trades, 2 for the middle groups, 1
 * for elementary occupations.
 */
export const SKILL_LEVEL: Record<number, number> = {
  1: 4,
  2: 4,
  3: 3,
  4: 2,
  5: 3,
  6: 2,
  7: 2,
  8: 2,
  9: 1
};

export const skillLevelOf = (major: number): number => SKILL_LEVEL[major] ?? 0;

/** ISCO codes come through as numbers from the spreadsheet: `110` is `0110`. */
export const normaliseIsco = (value: unknown): string | null => {
  const text = String(value ?? '').trim();
  return /^\d{1,4}$/.test(text) ? text.padStart(4, '0') : null;
};

/** Adds an item to a keyed group in place, without copying the group. */
const pushTo = <T>(map: Map<string, T[]>, key: string, item: T): void => {
  const group = map.get(key);
  if (group) {
    group.push(item);
  } else {
    map.set(key, [item]);
  }
};

/** Each ESCO occupation's skills, valued by `valueOf` (the higher if a skill is listed twice). */
const valuesByOccupation = (
  relations: EscoRelation[],
  valueOf: (essential: boolean) => number
): Map<string, SkillWeights> => {
  const occupations = new Map<string, SkillWeights>();
  for (const relation of relations) {
    const skills = occupations.get(relation.occupationUri) ?? new Map<string, number>();
    const value = valueOf(relation.essential);
    skills.set(relation.skillUri, Math.max(skills.get(relation.skillUri) ?? 0, value));
    occupations.set(relation.occupationUri, skills);
  }
  return occupations;
};

/** Each ESCO occupation's skills: essential 1, optional 0.5 (the higher if listed twice). */
export const occupationSkills = (relations: EscoRelation[]): Map<string, SkillWeights> =>
  valuesByOccupation(relations, (essential) => (essential ? ESSENTIAL_WEIGHT : OPTIONAL_WEIGHT));

/** Each ESCO occupation's skills: 1 where it lists the skill as essential, 0 where optional. */
export const occupationEssentials = (relations: EscoRelation[]): Map<string, SkillWeights> =>
  valuesByOccupation(relations, (essential) => (essential ? 1 : 0));

/** Adds `weight × scale` of each skill in `from` to `into`. */
export const addWeighted = (
  into: SkillWeights,
  from: SkillWeights | undefined,
  scale: number
): void => {
  for (const [skill, weight] of from ?? []) {
    into.set(skill, (into.get(skill) ?? 0) + weight * scale);
  }
};

/**
 * Per ISCO group, the average weight of each skill over the group's ESCO occupations
 * (essential 1, optional 0.5, absent 0).
 */
export const buildIscoProfiles = (
  occupations: EscoOccupation[],
  relations: EscoRelation[]
): Map<string, IscoProfile> => {
  const byOccupation = occupationSkills(relations);
  const essentials = occupationEssentials(relations);
  const grouped = new Map<string, EscoOccupation[]>();
  for (const occupation of occupations) {
    pushTo(grouped, occupation.isco, occupation);
  }
  const profiles = new Map<string, IscoProfile>();
  for (const [isco, members] of grouped) {
    const skills = new Map<string, number>();
    const essential = new Map<string, number>();
    for (const member of members) {
      addWeighted(skills, byOccupation.get(member.uri), 1 / members.length);
      addWeighted(essential, essentials.get(member.uri), 1 / members.length);
    }
    profiles.set(isco, { occupations: members.map((member) => member.label), skills, essential });
  }
  return profiles;
};

/**
 * Each SOC unit's skills: its ISCO groups' profiles, weighted by how many of the unit's coding
 * index entries carry each ISCO code. ISCO groups without ESCO occupations are left out and the
 * rest re-weighted, so `matchedShare` says how much of the unit the skills cover.
 */
export const buildSocProfiles = (
  units: Unit[],
  iscoCounts: Map<string, Map<string, number>>,
  iscoProfiles: Map<string, IscoProfile>
): Map<string, SocProfile> => {
  const profiles = new Map<string, SocProfile>();
  for (const unit of units) {
    const counts = iscoCounts.get(unit.soc) ?? new Map<string, number>();
    const total = [...counts.values()].reduce((sum, count) => sum + count, 0);
    const iscoShares = [...counts]
      .map(([isco, count]) => ({ isco, share: count / total, matched: iscoProfiles.has(isco) }))
      .sort((a, b) => b.share - a.share || a.isco.localeCompare(b.isco));
    const matched = iscoShares.filter((entry) => entry.matched);
    const matchedShare = matched.reduce((sum, entry) => sum + entry.share, 0);
    const skills = new Map<string, number>();
    const essential = new Map<string, number>();
    const occupations = new Set<string>();
    for (const entry of matched) {
      const profile = iscoProfiles.get(entry.isco)!;
      profile.occupations.forEach((label) => occupations.add(label));
      addWeighted(skills, profile.skills, entry.share / matchedShare);
      addWeighted(essential, profile.essential, entry.share / matchedShare);
    }
    profiles.set(unit.soc, {
      soc: unit.soc,
      iscoShares,
      matchedShare,
      occupations: [...occupations].sort(),
      skills,
      essential,
      method: 'isco',
      signature: matched
        .map((entry) => `${entry.isco}:${(entry.share / matchedShare).toFixed(4)}`)
        .join('|')
    });
  }
  return profiles;
};

/** Index titles are compared lower case and trimmed, like ESCO's labels. */
export const titleKey = (title: string): string => title.trim().toLowerCase();

/**
 * Exact matching: a title matches an ESCO occupation whose preferred or alternative label is the
 * same text, in the same ISCO-08 group as the entry (a match in another group, e.g. a stock
 * control clerk title matching "accountant", is rejected).
 */
export const exactTitleMatcher = (occupations: EscoOccupation[]): TitleMatcher => {
  const byLabel = new Map<string, EscoOccupation[]>();
  for (const occupation of occupations) {
    for (const label of new Set(occupation.labels)) {
      pushTo(byLabel, label, occupation);
    }
  }
  return (entry) => {
    const candidates = byLabel.get(titleKey(entry.title)) ?? [];
    const sameGroup = candidates.filter((candidate) => candidate.isco === entry.isco);
    return { occupations: sameGroup, rejected: sameGroup.length === 0 && candidates.length > 0 };
  };
};

const dot = (a: Vector, b: Vector): number => {
  if (a.length !== b.length) {
    throw new Error(`Embedding lengths differ: ${String(a.length)} and ${String(b.length)}`);
  }
  let sum = 0;
  for (let index = 0; index < a.length; index += 1) {
    sum += (a[index] ?? 0) * (b[index] ?? 0);
  }
  return sum;
};

/**
 * Matching by meaning: a title's embedding is compared with the embeddings of every label of the
 * ESCO occupations in the entry's own ISCO-08 group, and the occupation with the most similar
 * label is taken when the cosine similarity reaches the threshold (vectors are unit length, so
 * the dot product is the cosine). Occupations tied at the best score share the entry. Only the
 * entry's own group is searched, so the whole join is a few million dot products and needs no
 * vector index.
 */
export const semanticTitleMatcher = (
  occupations: EscoOccupation[],
  vectors: Map<string, Vector>,
  threshold: number
): TitleMatcher => {
  const byGroup = new Map<string, { occupation: EscoOccupation; vector: Vector }[]>();
  for (const occupation of occupations) {
    for (const label of new Set(occupation.labels)) {
      const vector = vectors.get(label);
      if (vector) {
        pushTo(byGroup, occupation.isco, { occupation, vector });
      }
    }
  }
  const cache = new Map<string, ReturnType<TitleMatcher>>();
  return (entry) => {
    const title = titleKey(entry.title);
    if (title === '') {
      return { occupations: [], rejected: false };
    }
    const key = `${entry.isco}|${title}`;
    const cached = cache.get(key);
    if (cached) {
      return cached;
    }
    const vector = vectors.get(title);
    const labels = vector ? (byGroup.get(entry.isco) ?? []) : [];
    let best = -Infinity;
    let winners: EscoOccupation[] = [];
    for (const label of labels) {
      const score = dot(vector as Vector, label.vector);
      if (score > best + 1e-9) {
        best = score;
        winners = [label.occupation];
      } else if (score >= best - 1e-9 && !winners.includes(label.occupation)) {
        winners.push(label.occupation);
      }
    }
    const result =
      best >= threshold
        ? { occupations: winners, rejected: false }
        : { occupations: [], rejected: labels.length > 0 };
    cache.set(key, result);
    return result;
  };
};

/**
 * Each SOC unit's skills from its job titles: every coding index title the matcher links to ESCO
 * occupations brings their skills, mixed by how many entries matched each occupation. A unit
 * with no matching title falls back to its ISCO profile.
 */
export const buildTitleProfiles = (
  units: Unit[],
  entries: IndexEntry[],
  match: TitleMatcher,
  relations: EscoRelation[],
  iscoFallback: Map<string, SocProfile>
): Map<string, SocProfile> => {
  const skillsOf = occupationSkills(relations);
  const essentialsOf = occupationEssentials(relations);
  const bySoc = new Map<string, IndexEntry[]>();
  entries.forEach((entry) => pushTo(bySoc, entry.soc, entry));
  const profiles = new Map<string, SocProfile>();
  for (const unit of units) {
    const fallback = iscoFallback.get(unit.soc);
    if (!fallback) {
      throw new Error(`No ISCO profile for SOC ${unit.soc}`);
    }
    const own = bySoc.get(unit.soc) ?? [];
    const counts = new Map<string, { occupation: EscoOccupation; entries: number }>();
    let matchedEntries = 0;
    let rejected = 0;
    for (const entry of own) {
      const { occupations: sameGroup, rejected: turnedAway } = match(entry);
      if (sameGroup.length === 0) {
        rejected += turnedAway ? 1 : 0;
        continue;
      }
      matchedEntries += 1;
      for (const occupation of sameGroup) {
        const count = counts.get(occupation.uri) ?? { occupation, entries: 0 };
        count.entries += 1 / sameGroup.length;
        counts.set(occupation.uri, count);
      }
    }
    if (matchedEntries === 0) {
      profiles.set(unit.soc, { ...fallback, method: 'isco-fallback', rejected });
      continue;
    }
    const skills = new Map<string, number>();
    const essential = new Map<string, number>();
    for (const { occupation, entries: weight } of counts.values()) {
      addWeighted(skills, skillsOf.get(occupation.uri), weight / matchedEntries);
      addWeighted(essential, essentialsOf.get(occupation.uri), weight / matchedEntries);
    }
    const titleMatches = [...counts.values()]
      .map(({ occupation, entries: weight }) => ({ label: occupation.label, entries: weight }))
      .sort((a, b) => b.entries - a.entries || a.label.localeCompare(b.label));
    profiles.set(unit.soc, {
      ...fallback,
      matchedShare: matchedEntries / own.length,
      occupations: titleMatches.map((match) => match.label).sort(),
      skills,
      essential,
      method: 'title',
      signature: [...counts.values()]
        .map(
          ({ occupation, entries: weight }) =>
            `${occupation.uri}:${(weight / matchedEntries).toFixed(4)}`
        )
        .sort()
        .join('|'),
      titleMatches,
      rejected
    });
  }
  return profiles;
};

/**
 * One group's job titles that share their skills (openspec other-roles): the titles matched to the
 * same ESCO occupations, with those occupations' skills averaged (essential 1, optional 0.5) and
 * the share listing each as essential. A group of titles that matched nothing has no occupations
 * and no skills: it takes its unit's.
 */
export type TitleGroupProfile = {
  titles: string[];
  occupations: string[];
  skills: SkillWeights;
  essential: SkillWeights;
};

const words = (text: string): Set<string> =>
  new Set(
    text
      .toLowerCase()
      .split(/[^a-z0-9]+/)
      .filter(Boolean)
      .map((word) => word.replace(/s$/, ''))
  );

const sharedWords = (a: Set<string>, b: Set<string>): number =>
  [...a].filter((word) => b.has(word)).length;

/** Display order: a title that is one of the labels first, then most words shared, then shortest. */
const byLikeness =
  (labels: string[]) =>
  (a: string, b: string): number => {
    const lower = new Set(labels.map((label) => label.toLowerCase()));
    const target = words(labels.join(' '));
    return (
      Number(lower.has(b.toLowerCase())) - Number(lower.has(a.toLowerCase())) ||
      sharedWords(words(b), target) - sharedWords(words(a), target) ||
      a.length - b.length ||
      a.localeCompare(b)
    );
  };

/** Titles once each, ignoring case, keeping the first spelling. */
const uniqueTitles = (titles: string[]): string[] => {
  const seen = new Set<string>();
  return titles.filter((title) => {
    const key = title.toLowerCase();
    return seen.has(key) ? false : (seen.add(key), true);
  });
};

/**
 * Each unit's job titles grouped by the ESCO occupations they match (openspec other-roles): the
 * title join of `buildTitleProfiles`, kept per title rather than mixed into the unit. Titles that
 * aren't job titles (`cleanRoleTitle`) are left out. A unit with at least one matched title keeps
 * only its matched groups, so a title that matched nothing can't outrank one with skills of its
 * own; a unit with none gets one group of all its titles, closest to the unit's name first, that
 * takes the unit's skills.
 */
export const buildTitleGroups = (
  units: Unit[],
  entries: IndexEntry[],
  match: TitleMatcher,
  relations: EscoRelation[]
): Map<string, TitleGroupProfile[]> => {
  const skillsOf = occupationSkills(relations);
  const essentialsOf = occupationEssentials(relations);
  const bySoc = new Map<string, IndexEntry[]>();
  entries.forEach((entry) => pushTo(bySoc, entry.soc, entry));
  const result = new Map<string, TitleGroupProfile[]>();
  for (const unit of units) {
    const matched = new Map<string, { occupations: EscoOccupation[]; titles: string[] }>();
    const unmatched: string[] = [];
    for (const entry of bySoc.get(unit.soc) ?? []) {
      const title = cleanRoleTitle(entry.title);
      if (!title) {
        continue;
      }
      const { occupations } = match(entry);
      if (occupations.length === 0) {
        unmatched.push(title);
        continue;
      }
      const key = occupations
        .map((occupation) => occupation.uri)
        .sort()
        .join('|');
      const group = matched.get(key) ?? { occupations, titles: [] };
      group.titles.push(title);
      matched.set(key, group);
    }
    const groups: TitleGroupProfile[] = [...matched.values()].map(({ occupations, titles }) => {
      const skills = new Map<string, number>();
      const essential = new Map<string, number>();
      for (const occupation of occupations) {
        addWeighted(skills, skillsOf.get(occupation.uri), 1 / occupations.length);
        addWeighted(essential, essentialsOf.get(occupation.uri), 1 / occupations.length);
      }
      const labels = occupations.map((occupation) => occupation.label);
      return {
        titles: uniqueTitles(titles).sort(byLikeness(labels)),
        occupations: labels.sort(),
        skills,
        essential
      };
    });
    if (groups.length === 0 && unmatched.length > 0) {
      groups.push({
        titles: uniqueTitles(unmatched).sort(byLikeness([unit.title])),
        occupations: [],
        skills: new Map(),
        essential: new Map()
      });
    }
    groups.sort(
      (a, b) => b.titles.length - a.titles.length || a.titles[0]!.localeCompare(b.titles[0]!)
    );
    result.set(unit.soc, groups);
  }
  return result;
};

export const coreSkillCount = (profile: SocProfile): number =>
  [...profile.skills.values()].filter((weight) => weight >= CORE_WEIGHT).length;

export type Coverage = {
  units: number;
  withAnySkills: number;
  usable: number;
  fullyMatched: number;
  /** Units whose skills are identical to at least one other unit's (same sources, same mix). */
  sharingProfile: number;
  distinctProfiles: number;
  /** Units joined by job title rather than by ISCO (title join only). */
  titleJoined: number;
  /** Index titles that matched an ESCO occupation only in another ISCO group (title join only). */
  rejected: number;
};

const profileKey = (profile: SocProfile): string => profile.signature;

export const coverageOf = (profiles: SocProfile[]): Coverage => {
  const withSkills = profiles.filter((profile) => profile.skills.size > 0);
  const keys = new Map<string, number>();
  withSkills.forEach((profile) => {
    const key = profileKey(profile);
    keys.set(key, (keys.get(key) ?? 0) + 1);
  });
  return {
    units: profiles.length,
    withAnySkills: withSkills.length,
    usable: withSkills.filter((profile) => coreSkillCount(profile) >= USABLE_CORE_SKILLS).length,
    fullyMatched: profiles.filter((profile) => profile.matchedShare >= 0.999).length,
    sharingProfile: withSkills.filter((profile) => keys.get(profileKey(profile))! > 1).length,
    distinctProfiles: keys.size,
    titleJoined: profiles.filter((profile) => profile.method === 'title').length,
    rejected: profiles.reduce((sum, profile) => sum + (profile.rejected ?? 0), 0)
  };
};

export type LadderRung = {
  unit: Unit;
  skillLevel: number;
  median: number | null;
  coreSkills: number;
};

/**
 * Entry level to senior: SOC skill level, then ASHE full-time median pay (units without a
 * published median go last within their level), then SOC code.
 */
export const buildLadder = (
  units: Unit[],
  medians: Map<string, number | null>,
  profiles: Map<string, SocProfile>
): LadderRung[] =>
  units
    .map((unit) => {
      const profile = profiles.get(unit.soc);
      return {
        unit,
        skillLevel: skillLevelOf(unit.major),
        median: medians.get(unit.soc) ?? null,
        coreSkills: profile ? coreSkillCount(profile) : 0
      };
    })
    .sort(
      (a, b) =>
        a.skillLevel - b.skillLevel ||
        (a.median ?? Number.POSITIVE_INFINITY) - (b.median ?? Number.POSITIVE_INFINITY) ||
        a.unit.soc.localeCompare(b.unit.soc)
    );

export type Branch = {
  soc: string;
  score: number;
  transfer: number;
  /** Built from the same sources in the same mix, so ESCO gives both the same skills. */
  identical: boolean;
  shared: { skill: string; weight: number }[];
};

export const sharedSkills = (
  a: SkillWeights,
  b: SkillWeights,
  limit: number
): { skill: string; weight: number }[] =>
  [...a]
    .filter(([skill]) => b.has(skill))
    .map(([skill, weight]) => ({ skill, weight: Math.min(weight, b.get(skill)!) }))
    .sort((x, y) => y.weight - x.weight || x.skill.localeCompare(y.skill))
    .slice(0, limit);

/** The `limit` units whose skills overlap most with `soc`'s, best first. */
export const buildBranches = (
  soc: string,
  profiles: Map<string, SocProfile>,
  limit: number,
  sharedLimit = 8
): Branch[] => {
  const own = profiles.get(soc);
  if (!own || own.skills.size === 0) {
    return [];
  }
  const ownKey = profileKey(own);
  return [...profiles.values()]
    .filter((other) => other.soc !== soc && other.skills.size > 0)
    .map((other) => {
      const score = overlap(own.skills, other.skills);
      return {
        soc: other.soc,
        score,
        transfer: transferFactor(score),
        identical: profileKey(other) === ownKey,
        shared: sharedSkills(own.skills, other.skills, sharedLimit)
      };
    })
    .sort((a, b) => b.score - a.score || a.soc.localeCompare(b.soc))
    .slice(0, limit);
};

/** The spread of overlap scores across every pair of units, to calibrate CLOSE_OVERLAP. */
export const overlapQuantiles = (
  profiles: SocProfile[],
  quantiles: number[]
): { quantile: number; score: number }[] => {
  const withSkills = profiles.filter((profile) => profile.skills.size > 0);
  const scores: number[] = [];
  for (let i = 0; i < withSkills.length; i += 1) {
    for (let j = i + 1; j < withSkills.length; j += 1) {
      scores.push(overlap(withSkills[i]!.skills, withSkills[j]!.skills));
    }
  }
  scores.sort((a, b) => a - b);
  return quantiles.map((quantile) => ({
    quantile,
    score:
      scores.length === 0
        ? 0
        : scores[Math.min(scores.length - 1, Math.floor(quantile * scores.length))]!
  }));
};
