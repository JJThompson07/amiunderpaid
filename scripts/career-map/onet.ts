/**
 * The US skills join (openspec us-cv-skills): ESCO occupations reach US SOC 2018 job groups
 * through ESCO's copy of the ESCO–O*NET crosswalk, which types every link, and O*NET's
 * O*NET-SOC 2019 to 2018 SOC crosswalk. A job's skills come from its exact, close and narrow
 * matches, or its broad ones when it has none; a job group with no link borrows the skills
 * shared by the linked jobs in its wider group. Pure functions: sources.ts reads the files.
 *
 * Its own file because the UK join in map.ts works from the ONS coding index and ISCO groups,
 * which the US join never touches; the weighting it shares (`addWeighted`, `occupationSkills`,
 * `occupationEssentials`) is imported from there, not copied.
 *
 * Relative imports only: it runs under plain tsx (CODE_STANDARDS §8).
 */
import { parseCsv } from './csv';
import type { EscoOccupation, EscoRelation, SkillWeights } from './map';
import { addWeighted, occupationEssentials, occupationSkills } from './map';
import type { CrosswalkMatchTier } from '../../shared/utils/skills';

/** A wider group lends a skill only when at least this share of its linked jobs list it. */
export const DONOR_SHARE = 0.5;

const CLOSE_TIERS: ReadonlySet<string> = new Set(['exactMatch', 'closeMatch', 'narrowMatch']);
const BROAD_TIER = 'broadMatch';
const HEADER_START = 'O*NET Id';
const DETAILED = /^\d{2}-\d{4}$/;

export type CrosswalkLink = { onetId: string; escoUri: string; tier: string };

/**
 * ESCO's crosswalk CSV: a metadata block, then a header row starting `O*NET Id`, then one row
 * per link. Throws when the header or a column it needs is missing.
 */
export const parseOnetCrosswalkCsv = (text: string): CrosswalkLink[] => {
  const rows = parseCsv(text);
  const headerAt = rows.findIndex((row) => row[0] === HEADER_START);
  if (headerAt === -1) {
    throw new Error(`The crosswalk has no "${HEADER_START}" header row`);
  }
  const header = rows[headerAt]!;
  const column = (name: string): number => {
    const index = header.indexOf(name);
    if (index === -1) {
      throw new Error(`The crosswalk has no "${name}" column`);
    }
    return index;
  };
  const [id, uri, tier] = [column('O*NET Id'), column('ESCO or ISCO URI'), column('Type of Match')];
  return rows
    .slice(headerAt + 1)
    .filter((row) => (row[id] ?? '') !== '')
    .map((row) => ({ onetId: row[id]!, escoUri: row[uri] ?? '', tier: row[tier] ?? '' }));
};

/** O*NET-SOC 2019 code (column A) to 2018 SOC code (column C), from O*NET's own crosswalk. */
export const onetToSoc2018Map = (rows: unknown[][]): Map<string, string> => {
  const map = new Map<string, string>();
  for (const row of rows) {
    const onet = String(row[0] ?? '').trim();
    const soc = String(row[2] ?? '').trim();
    if (/^\d{2}-\d{4}\.\d{2}$/.test(onet) && DETAILED.test(soc)) {
      map.set(onet, soc);
    }
  }
  return map;
};

export type UsJoinMethod = 'crosswalk-close' | 'crosswalk-broad' | 'group-fallback';

export type UsSkillsProfile = {
  soc: string;
  method: UsJoinMethod;
  /** Crosswalk joins only: the match types used. */
  matchTiers?: CrosswalkMatchTier[];
  /** Linked ESCO occupations' labels, or the donor job codes for a group fallback. */
  occupations: string[];
  skills: SkillWeights;
  essential: SkillWeights;
  /** 1 with a link or donors, 0 for a group nothing could lend to. */
  matchedShare: number;
};

export type CrosswalkCounts = {
  links: number;
  skippedExactIsco: number;
  skippedMissingUris: number;
  close: number;
  broad: number;
};

/**
 * One profile per linked 2018 SOC code: its ESCO occupations from the closest tier it has (exact,
 * close and narrow, else broad), each counted equally, with skills and essential shares averaged
 * over them. `exactISCO` links point at ISCO groups, not occupations, and are skipped, as are
 * occupations ESCO v1.2.1 no longer has. Throws for an O*NET code with no 2018 SOC code.
 */
export const buildCrosswalkSocProfiles = (
  links: CrosswalkLink[],
  onetToSoc: ReadonlyMap<string, string>,
  occupations: EscoOccupation[],
  relations: EscoRelation[]
): { profiles: Map<string, UsSkillsProfile>; counts: CrosswalkCounts } => {
  const labels = new Map(occupations.map((occupation) => [occupation.uri, occupation.label]));
  const counts: CrosswalkCounts = {
    links: links.length,
    skippedExactIsco: 0,
    skippedMissingUris: 0,
    close: 0,
    broad: 0
  };
  const bySoc = new Map<string, { close: Map<string, string>; broad: Map<string, string> }>();
  for (const link of links) {
    if (link.tier === 'exactISCO') {
      counts.skippedExactIsco += 1;
      continue;
    }
    if (!CLOSE_TIERS.has(link.tier) && link.tier !== BROAD_TIER) {
      throw new Error(`Unknown crosswalk match type "${link.tier}" on ${link.onetId}`);
    }
    if (!labels.has(link.escoUri)) {
      counts.skippedMissingUris += 1;
      continue;
    }
    const soc = onetToSoc.get(link.onetId);
    if (!soc) {
      throw new Error(`O*NET code ${link.onetId} has no 2018 SOC code`);
    }
    const entry = bySoc.get(soc) ?? { close: new Map(), broad: new Map() };
    // keyed by URI: two O*NET codes of one SOC code can link the same occupation
    (CLOSE_TIERS.has(link.tier) ? entry.close : entry.broad).set(link.escoUri, link.tier);
    bySoc.set(soc, entry);
  }

  const byOccupation = occupationSkills(relations);
  const essentials = occupationEssentials(relations);
  const profiles = new Map<string, UsSkillsProfile>();
  for (const [soc, entry] of [...bySoc].sort(([a], [b]) => a.localeCompare(b))) {
    const close = entry.close.size > 0;
    const chosen = close ? entry.close : entry.broad;
    const uris = [...chosen.keys()].sort();
    const skills = new Map<string, number>();
    const essential = new Map<string, number>();
    for (const uri of uris) {
      addWeighted(skills, byOccupation.get(uri), 1 / uris.length);
      addWeighted(essential, essentials.get(uri), 1 / uris.length);
    }
    counts[close ? 'close' : 'broad'] += 1;
    profiles.set(soc, {
      soc,
      method: close ? 'crosswalk-close' : 'crosswalk-broad',
      matchTiers: [...new Set(chosen.values())].sort() as CrosswalkMatchTier[],
      occupations: uris.map((uri) => labels.get(uri)!).sort(),
      skills,
      essential,
      matchedShare: 1
    });
  }
  return { profiles, counts };
};

/**
 * Where a code looks for donors, closest first, by SOC 2018's shape: a broad group's jobs share
 * `15-125` (broad `15-1250`), a minor group's `15-1` (minor `15-1200`, or `29-1` for `29-1000`,
 * whose jobs run from `29-1011` to `29-1299`) and a major group's `15-` (major `15-0000`). No two
 * minor groups share a first digit, so `XX-X` is the minor group (checked over all 85 in 2018 SOC). A detailed job starts with its broad group, a broad
 * group with its own jobs, a minor group with its own, and `00-0000` (all occupations) has none.
 */
export const widerPrefixes = (soc: string): string[] => {
  const [major, rest] = soc.split('-') as [string, string];
  if (soc === '00-0000') {
    return [];
  }
  if (rest === '0000') {
    return [`${major}-`];
  }
  const minor = `${major}-${rest[0]!}`;
  if (rest.endsWith('00')) {
    return [minor, `${major}-`];
  }
  return [`${major}-${rest.slice(0, 3)}`, minor, `${major}-`];
};

/**
 * Every US job group's profile: its own crosswalk profile, or one borrowed from the linked jobs
 * in its closest wider group that has any. A borrowed profile keeps only the skills at least
 * `DONOR_SHARE` of those jobs list (the 10c decision: "skills shared across the jobs in the same
 * wider group"), each averaged over all of them.
 */
export const buildUsGroupProfiles = (
  groups: readonly { soc: string }[],
  linked: ReadonlyMap<string, UsSkillsProfile>
): Map<string, UsSkillsProfile> => {
  const linkedSocs = [...linked.keys()].sort();
  const profiles = new Map<string, UsSkillsProfile>();
  for (const { soc } of groups) {
    const own = linked.get(soc);
    if (own) {
      profiles.set(soc, own);
      continue;
    }
    let donors: string[] = [];
    for (const prefix of widerPrefixes(soc)) {
      donors = linkedSocs.filter((code) => code.startsWith(prefix));
      if (donors.length > 0) {
        break;
      }
    }
    const listedBy = new Map<string, number>();
    const skills = new Map<string, number>();
    const essential = new Map<string, number>();
    for (const donor of donors) {
      const profile = linked.get(donor)!;
      for (const skill of profile.skills.keys()) {
        listedBy.set(skill, (listedBy.get(skill) ?? 0) + 1);
      }
      addWeighted(skills, profile.skills, 1 / donors.length);
      addWeighted(essential, profile.essential, 1 / donors.length);
    }
    for (const [skill, count] of listedBy) {
      if (count / donors.length < DONOR_SHARE) {
        skills.delete(skill);
        essential.delete(skill);
      }
    }
    profiles.set(soc, {
      soc,
      method: 'group-fallback',
      occupations: donors,
      skills,
      essential,
      matchedShare: donors.length > 0 ? 1 : 0
    });
  }
  return profiles;
};
