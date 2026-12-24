// cspell:ignore synergy
// The free CV score (openspec cv-score; user-login-feature.md, Phase 3 "Free CV score"): a score
// out of 100 worked out by our rules alone from a confirmed career profile and its scoring read.
// Pure and deterministic, so a checklist answer, an in-place answer or a rules update recounts
// without another AI call. Every point lost carries a reason the page turns into words through
// i18n; nothing here holds English copy.
//
// Golden rule: points come off only for things that would genuinely hurt the user with an
// employer. A style choice earns a tip at most (`pointsLost: 0`).

import type { ConfirmedCvProfile } from './cvConfirm';
import { normalizeScoreText } from './cvScoreRead';
import type { CvFlagLocation, CvScoringReadData } from './cvScoreRead';
import { parseYearMonth } from './experienceBand';
import type { ExperienceBand } from './experienceBand';

/** Bumped when the rules change: the latest version is then scored again for free. */
export const CV_SCORE_RULES_VERSION = 1;
/** Scored saves per user per UTC calendar month. */
export const CV_SCORE_MONTHLY_CAP = 20;
/** Automatic re-scoring after a failed attempt waits at least this long. */
export const CV_SCORE_RETRY_COOLDOWN_MS = 10 * 60 * 1000;

export type CvScoreStatus = 'scored' | 'cap_reached' | 'ai_unavailable' | 'consent_required';

export const CV_SCORE_AREAS = [
  'achievements',
  'completeness',
  'skills',
  'timeline',
  'readability'
] as const;
export type CvScoreAreaId = (typeof CV_SCORE_AREAS)[number];

/** Points per area by band, in `CV_SCORE_AREAS` order; each row adds up to 100. */
export const CV_SCORE_WEIGHTS: Record<ExperienceBand, Record<CvScoreAreaId, number>> = {
  junior: { achievements: 20, completeness: 30, skills: 20, timeline: 15, readability: 15 },
  intermediate: { achievements: 30, completeness: 20, skills: 20, timeline: 15, readability: 15 },
  senior: { achievements: 30, completeness: 20, skills: 20, timeline: 15, readability: 15 },
  veteran: { achievements: 35, completeness: 15, skills: 20, timeline: 15, readability: 15 }
};

export const CV_SCORE_REASON_CODES = [
  'achievements_no_roles',
  'achievements_role_no_results',
  'achievements_role_no_numbers',
  'completeness_missing_summary',
  'completeness_missing_role_lines',
  'completeness_missing_skills',
  'completeness_missing_education',
  'completeness_missing_projects',
  'skills_listed_only',
  'skills_below_expectations',
  'skills_missing_core',
  'skills_pick_job_group',
  'timeline_gap',
  'timeline_gap_to_today',
  'timeline_missing_dates',
  'timeline_out_of_order',
  'timeline_fulltime_overlap',
  'readability_spelling',
  'readability_grammar',
  'readability_long_sentences',
  'readability_long_summary',
  'readability_filler_words',
  'readability_mixed_person',
  'readability_mixed_tense',
  'readability_too_long',
  'readability_project_link'
] as const;
export type CvScoreReasonCode = (typeof CV_SCORE_REASON_CODES)[number];

/** What the page can offer to answer in place. */
export type CvScoreAction = 'missing_section' | 'role_order' | 'spelling_flag' | 'pick_job_group';

export type CvScoreReason = {
  /** Stable within one score, e.g. `timeline:gap:0`. */
  id: string;
  code: CvScoreReasonCode;
  /** 0 for a tip. The reasons of an area add up to `maxScore - score`. */
  pointsLost: number;
  params: Record<string, string | number>;
  action?: CvScoreAction;
};

/** What earned points in an area (openspec report-framework): the report's ✓ lines. */
export const CV_SCORE_HIGHLIGHT_CODES = [
  'achievements_quantified_roles',
  'achievements_quantified_only_role',
  'achievements_latest_role_result',
  'achievements_outcomes_named',
  'completeness_all_present',
  'completeness_some_present',
  'skills_matched',
  'skills_related',
  'skills_shown',
  'timeline_newest_first',
  'timeline_all_dated',
  'timeline_no_gaps',
  'readability_no_mistakes',
  'readability_clear_sentences',
  'readability_plain_words',
  'readability_consistent'
] as const;
export type CvScoreHighlightCode = (typeof CV_SCORE_HIGHLIGHT_CODES)[number];

export type CvScoreHighlight = {
  /** Stable within one score, e.g. `skills:matched`. */
  id: string;
  code: CvScoreHighlightCode;
  params: Record<string, string | number>;
};

export type CvScoreArea = {
  id: CvScoreAreaId;
  maxScore: number;
  score: number;
  reasons: CvScoreReason[];
  /** Missing on a score counted before 5c; recounted from the stored read when it can be. */
  highlights?: CvScoreHighlight[];
};

export type CvSkillsRatingMode = 'soc_list' | 'general';

export type CvScoreResult = {
  total: number;
  rulesVersion: number;
  scoredAt: string;
  band: ExperienceBand;
  /** Up to three of the user's own skills, strongest first, for "Here's how we see you". */
  strongestSkills: string[];
  skillsRatingMode: CvSkillsRatingMode;
  /** False until the user answers the skills checklist. */
  checklistCompleted: boolean;
  /** "Your three best fixes": reason ids, most points first. */
  topFixes: string[];
  areas: CvScoreArea[];
};

/** What an older version keeps once a newer one is scored. */
export type CvScoreSummary = { total: number; rulesVersion: number; scoredAt: string };

export const CV_NOT_RELEVANT_SECTIONS = ['education', 'projects'] as const;
export type CvNotRelevantSection = (typeof CV_NOT_RELEVANT_SECTIONS)[number];

export type CvScoreAnswers = {
  /** Missing sections the user marked "No, not relevant" (lose 0 points). */
  notRelevantSections: CvNotRelevantSection[];
  /** The user chose "Keep my order" when roles were not newest first. */
  keepRoleOrder: boolean;
  /** Flagged words or lines the user marked "This is correct", normalised. */
  acceptedWords: string[];
};

export const emptyCvScoreAnswers = (): CvScoreAnswers => ({
  notRelevantSections: [],
  keepRoleOrder: false,
  acceptedWords: []
});

export type CvScoreSkillGroup = 'core' | 'desirable' | 'neighbour';
export type CvChecklistSkill = { id: string; label: string; group: 'core' | 'desirable' };

/**
 * The job's side of the skills rule, worked out on the server from `uk_soc_skills` when the
 * profile was read, and stored with the score so a recount never reads it again.
 */
export type CvScoreSkillsBasis = {
  mode: CvSkillsRatingMode;
  /** The job's core (essential) skill count, or the median across usable units. */
  targetCoreCount: number;
  /** The group of every job skill the read matched (and every checklist skill). */
  groups: Record<string, CvScoreSkillGroup>;
  /** The job's skills the read found nothing for, core first: the checklist. */
  checklist: CvChecklistSkill[];
  /** No job group is chosen: a tip to pick one. */
  noJobGroup: boolean;
};

export type CvScoreInput = {
  profile: ConfirmedCvProfile;
  band: ExperienceBand;
  read: CvScoringReadData;
  basis: CvScoreSkillsBasis;
  answers: CvScoreAnswers;
  checklistCompleted: boolean;
  /** Kept from the first score of this version on a recount. */
  scoredAt?: string;
};

// ---- helpers ----

const isSummary = (score: CvScoreResult | CvScoreSummary): score is CvScoreSummary =>
  !('areas' in score);

/** The full breakdown, or null when only the number was kept. */
export const fullCvScore = (
  score: CvScoreResult | CvScoreSummary | null | undefined
): CvScoreResult | null => (score && !isSummary(score) ? score : null);

/** What an older version keeps of a score. */
export const summarizeCvScore = (score: CvScoreResult | CvScoreSummary): CvScoreSummary => ({
  total: score.total,
  rulesVersion: score.rulesVersion,
  scoredAt: score.scoredAt
});

/** `YYYY-MM` in UTC: the month a scored save counts against. */
export const cvScoreUsageMonth = (now: Date = new Date()): string => now.toISOString().slice(0, 7);

/** The first moment of the next UTC month, as ISO: when scoring comes back after the cap. */
export const cvScoreNextMonthStart = (now: Date = new Date()): string =>
  new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1)).toISOString();

const words = (text: string): string[] => text.split(/\s+/).filter(Boolean);

/**
 * Whole points shared out in proportion to `weights`, largest remainder first, so the parts add
 * up exactly to `total`. Ties go to the earlier part.
 */
export const allocatePoints = (total: number, weights: readonly number[]): number[] => {
  const sum = weights.reduce((acc, weight) => acc + Math.max(weight, 0), 0);
  if (total <= 0 || weights.length === 0) {
    return weights.map(() => 0);
  }
  if (sum === 0) {
    return weights.map((_, index) => (index === 0 ? total : 0));
  }
  const exact = weights.map((weight) => (Math.max(weight, 0) / sum) * total);
  const shares = exact.map(Math.floor);
  let left = total - shares.reduce((acc, share) => acc + share, 0);
  const order = exact
    .map((value, index) => ({ index, remainder: value - Math.floor(value) }))
    .sort((a, b) => b.remainder - a.remainder || a.index - b.index);
  for (const { index } of order) {
    if (left <= 0) {
      break;
    }
    shares[index]! += 1;
    left -= 1;
  }
  return shares;
};

type DatedRange = { first: number; last: number };

const rangeOf = (start: string | null, end: string | null, now: Date): DatedRange | null => {
  const first = parseYearMonth(start, 'start', now);
  const last = parseYearMonth(end, 'end', now);
  return first !== null && last !== null && first <= last ? { first, last } : null;
};

const monthIndexOf = (now: Date): number => now.getUTCFullYear() * 12 + now.getUTCMonth();

/** `YYYY-MM` for a month index. */
const monthLabel = (month: number): string =>
  `${Math.floor(month / 12)}-${String((month % 12) + 1).padStart(2, '0')}`;

// ---- Achievements ----

/** Numbers, percentages and money found by our rules: a result with a number. */
const QUANTIFIED = /[£$€%]|\b\d+(?:[.,]\d+)*\b|\b\d+k\b/i;
/** The latest roles carry most of the points; older ones count a little. */
const RECENT_ROLES = 3;
const OLDER_ROLE_WEIGHT = 0.2;
const UNQUANTIFIED_CREDIT = 0.75;

/** Role indexes newest first: dated roles by end then start, undated roles after, in form order. */
export const rolesByRecency = (profile: ConfirmedCvProfile, now: Date): number[] => {
  const keyed = profile.roles.map((role, index) => ({
    index,
    range: rangeOf(role.start, role.end, now)
  }));
  const dated = keyed
    .filter((entry) => entry.range !== null)
    .sort(
      (a, b) =>
        b.range!.last - a.range!.last || b.range!.first - a.range!.first || a.index - b.index
    );
  return [...dated, ...keyed.filter((entry) => entry.range === null)].map((entry) => entry.index);
};

const scoreAchievements = (input: CvScoreInput, max: number, now: Date): CvScoreArea => {
  const { profile, read } = input;
  if (profile.roles.length === 0) {
    return {
      id: 'achievements',
      maxScore: max,
      score: 0,
      reasons: [
        { id: 'achievements:none', code: 'achievements_no_roles', pointsLost: max, params: {} }
      ],
      highlights: []
    };
  }
  const flagged = new Set(read.unquantifiedOutcomes.map((outcome) => outcome.roleIndex));
  const order = rolesByRecency(profile, now);
  const parts = order.map((roleIndex, rank) => {
    const role = profile.roles[roleIndex]!;
    const lines = [...role.responsibilities, ...role.achievements];
    const credit = lines.some((line) => QUANTIFIED.test(line))
      ? 1
      : flagged.has(roleIndex)
        ? UNQUANTIFIED_CREDIT
        : 0;
    return { roleIndex, weight: rank < RECENT_ROLES ? 1 : OLDER_ROLE_WEIGHT, credit };
  });
  const totalWeight = parts.reduce((acc, part) => acc + part.weight, 0);
  const earned = parts.reduce((acc, part) => acc + part.weight * part.credit, 0);
  const score = Math.round((max * earned) / totalWeight);
  const lacking = parts.filter((part) => part.credit < 1);
  const shares = allocatePoints(
    max - score,
    lacking.map((part) => part.weight * (1 - part.credit))
  );
  const quantified = parts.filter((part) => part.credit === 1).length;
  const named = parts.filter((part) => part.credit === UNQUANTIFIED_CREDIT).length;
  const highlights: CvScoreHighlight[] = [];
  if (quantified > 0) {
    // "1 of your 1 roles" reads badly: a profile with one role gets its own line
    highlights.push(
      parts.length === 1
        ? { id: 'achievements:quantified', code: 'achievements_quantified_only_role', params: {} }
        : {
            id: 'achievements:quantified',
            code: 'achievements_quantified_roles',
            params: { count: quantified, total: parts.length }
          }
    );
  }
  if (parts[0]!.credit === 1) {
    highlights.push({
      id: 'achievements:latest',
      code: 'achievements_latest_role_result',
      params: { role: profile.roles[parts[0]!.roleIndex]!.title }
    });
  }
  if (named > 0) {
    highlights.push({
      id: 'achievements:named',
      code: 'achievements_outcomes_named',
      params: { count: named }
    });
  }
  return {
    id: 'achievements',
    maxScore: max,
    score,
    highlights,
    reasons: lacking.map((part, position) => ({
      id: `achievements:role:${part.roleIndex}`,
      code: part.credit === 0 ? 'achievements_role_no_results' : 'achievements_role_no_numbers',
      pointsLost: shares[position]!,
      params: { role: profile.roles[part.roleIndex]!.title, roleIndex: part.roleIndex }
    }))
  };
};

// ---- Completeness ----

type Expectation = {
  key: string;
  code: CvScoreReasonCode;
  present: boolean;
  section?: (typeof CV_NOT_RELEVANT_SECTIONS)[number];
};

const scoreCompleteness = (input: CvScoreInput, max: number): CvScoreArea => {
  const { profile, band, answers } = input;
  const expected: Expectation[] = [
    {
      key: 'summary',
      code: 'completeness_missing_summary',
      present: Boolean(profile.summary?.trim())
    },
    {
      key: 'roles',
      code: 'completeness_missing_role_lines',
      present: profile.roles.some(
        (role) => role.responsibilities.length + role.achievements.length > 0
      )
    },
    { key: 'skills', code: 'completeness_missing_skills', present: profile.skills.length > 0 }
  ];
  if (band !== 'veteran') {
    expected.push({
      key: 'education',
      code: 'completeness_missing_education',
      present: profile.education.length > 0,
      section: 'education'
    });
  }
  if (band === 'junior') {
    expected.push({
      key: 'projects',
      code: 'completeness_missing_projects',
      present: profile.projects.length > 0,
      section: 'projects'
    });
  }
  const missing = expected.filter(
    (item) => !item.present && !(item.section && answers.notRelevantSections.includes(item.section))
  );
  const shares = allocatePoints(
    Math.round((max * missing.length) / expected.length),
    missing.map(() => 1)
  );
  const lost = shares.reduce((acc, share) => acc + share, 0);
  const present = expected.length - missing.length;
  const highlights: CvScoreHighlight[] =
    missing.length === 0
      ? [{ id: 'completeness:all', code: 'completeness_all_present', params: {} }]
      : present > 0
        ? [
            {
              id: 'completeness:some',
              code: 'completeness_some_present',
              params: { count: present, total: expected.length }
            }
          ]
        : [];
  return {
    id: 'completeness',
    maxScore: max,
    score: max - lost,
    highlights,
    reasons: missing.map((item, position): CvScoreReason => {
      const reason: CvScoreReason = {
        id: `completeness:${item.key}`,
        code: item.code,
        pointsLost: shares[position]!,
        params: {}
      };
      return item.section
        ? { ...reason, params: { section: item.section }, action: 'missing_section' }
        : reason;
    })
  };
};

// ---- Skills ----

const CORE_WEIGHT = 1;
const RELATED_WEIGHT = 0.75;
const LISTED_ONLY = 0.5;
/** A weighted total equal to the core count meets expectations: about 65%. */
const MEETS_EXPECTATIONS = 0.65;
/** About 1.5 times the core count is full marks. */
const FULL_MARKS_MULTIPLE = 1.5;
const MISSING_CORE_TIP_SKILLS = 3;
const STRONGEST_SKILLS = 3;

/** The share of the skills points a weighted total earns: through (0,0), (C,0.65), (1.5C,1). */
export const skillsRatio = (weighted: number, target: number): number => {
  if (target <= 0) {
    return weighted > 0 ? 1 : 0;
  }
  const relative = weighted / target;
  if (relative <= 1) {
    return relative * MEETS_EXPECTATIONS;
  }
  return Math.min(
    1,
    MEETS_EXPECTATIONS + ((relative - 1) / (FULL_MARKS_MULTIPLE - 1)) * (1 - MEETS_EXPECTATIONS)
  );
};

type WeightedSkill = { skill: string; base: number; shown: boolean; position: number };

/** Each skill's weight; a job skill two of the user's skills both mean counts once, at its best. */
const weightedSkills = (input: CvScoreInput): WeightedSkill[] => {
  const { read, basis } = input;
  const byMatch = new Map<string, WeightedSkill>();
  const unmatched: WeightedSkill[] = [];
  read.skills.forEach((entry, position) => {
    const group =
      basis.mode === 'soc_list' && entry.matchedSkillId
        ? basis.groups[entry.matchedSkillId]
        : undefined;
    const base = group === 'core' ? CORE_WEIGHT : group || entry.relatedToJob ? RELATED_WEIGHT : 0;
    const weighted = { skill: entry.userSkill, base, shown: entry.shownInExperience, position };
    if (group) {
      const held = byMatch.get(entry.matchedSkillId!);
      const value = (item: WeightedSkill): number => item.base * (item.shown ? 1 : LISTED_ONLY);
      if (!held || value(weighted) > value(held)) {
        byMatch.set(entry.matchedSkillId!, weighted);
      }
      return;
    }
    unmatched.push(weighted);
  });
  return [...byMatch.values(), ...unmatched].sort((a, b) => a.position - b.position);
};

const listJoin = (items: readonly string[]): string => items.join(', ');

const scoreSkills = (
  input: CvScoreInput,
  max: number
): { area: CvScoreArea; strongest: string[] } => {
  const { basis, read } = input;
  const skills = weightedSkills(input);
  const total = skills.reduce((acc, item) => acc + item.base * (item.shown ? 1 : LISTED_ONLY), 0);
  const ifShown = skills.reduce((acc, item) => acc + item.base, 0);
  const score = Math.round(skillsRatio(total, basis.targetCoreCount) * max);
  const listedGain = Math.round(skillsRatio(ifShown, basis.targetCoreCount) * max) - score;
  const listedOnly = skills
    .filter((item) => item.base > 0 && !item.shown)
    .map((item) => item.skill);
  const matched = new Set(read.skills.flatMap((entry) => entry.matchedSkillId ?? []));
  const missingCore = basis.checklist
    .filter((skill) => skill.group === 'core' && !matched.has(skill.id))
    .slice(0, MISSING_CORE_TIP_SKILLS)
    .map((skill) => skill.label);

  const reasons: CvScoreReason[] = [];
  if (listedOnly.length > 0) {
    reasons.push({
      id: 'skills:listed',
      code: 'skills_listed_only',
      pointsLost: listedGain,
      params: {
        skills: listJoin(listedOnly.slice(0, MISSING_CORE_TIP_SKILLS)),
        count: listedOnly.length
      }
    });
  }
  const rest = max - score - (listedOnly.length > 0 ? listedGain : 0);
  if (rest > 0) {
    reasons.push({
      id: 'skills:below',
      code: 'skills_below_expectations',
      pointsLost: rest,
      params: { skills: listJoin(missingCore) }
    });
  } else if (missingCore.length > 0) {
    reasons.push({
      id: 'skills:missing-core',
      code: 'skills_missing_core',
      pointsLost: 0,
      params: { skills: listJoin(missingCore) }
    });
  }
  if (basis.noJobGroup) {
    reasons.push({
      id: 'skills:pick-group',
      code: 'skills_pick_job_group',
      pointsLost: 0,
      params: {},
      action: 'pick_job_group'
    });
  }
  const strongest = skills
    .filter((item) => item.base > 0)
    .sort(
      (a, b) =>
        b.base * (b.shown ? 1 : LISTED_ONLY) - a.base * (a.shown ? 1 : LISTED_ONLY) ||
        a.position - b.position
    )
    .slice(0, STRONGEST_SKILLS)
    .map((item) => item.skill);
  const counted = skills.filter((item) => item.base > 0);
  const shown = counted.filter((item) => item.shown).map((item) => item.skill);
  const highlights: CvScoreHighlight[] = [];
  if (counted.length > 0) {
    highlights.push(
      basis.mode === 'soc_list'
        ? {
            id: 'skills:matched',
            code: 'skills_matched',
            params: { count: counted.length, target: basis.targetCoreCount }
          }
        : { id: 'skills:related', code: 'skills_related', params: { count: counted.length } }
    );
  }
  if (shown.length > 0) {
    highlights.push({
      id: 'skills:shown',
      code: 'skills_shown',
      params: { skills: listJoin(shown.slice(0, MISSING_CORE_TIP_SKILLS)), count: shown.length }
    });
  }
  return { area: { id: 'skills', maxScore: max, score, reasons, highlights }, strongest };
};

// ---- Timeline ----

/** A gap longer than this many months, unexplained, costs points. */
const GAP_MONTHS = 6;
const GAP_POINTS = 3;
const MISSING_DATES_POINTS = 2;
/** Roles not newest first lose 3 of the 15 points (decided 21 Dec 2026). */
export const OUT_OF_ORDER_POINTS = 3;
/** Two full-time roles sharing more than this many months get a tip. */
const FULLTIME_OVERLAP_MONTHS = 3;
const MAX_OVERLAP_TIPS = 2;

/** Whether roles listed earlier on the form are ever older than a later, separate role. */
export const rolesOutOfOrder = (profile: ConfirmedCvProfile, now: Date): boolean => {
  const ranges = profile.roles.map((role) => rangeOf(role.start, role.end, now));
  return ranges.some(
    (above, index) =>
      above !== null &&
      ranges.slice(index + 1).some((below) => below !== null && below.first > above.last)
  );
};

const scoreTimeline = (input: CvScoreInput, max: number, now: Date): CvScoreArea => {
  const { profile, answers } = input;
  const today = monthIndexOf(now);
  const ranges = profile.roles.map((role) => rangeOf(role.start, role.end, now));
  const candidates: { reason: Omit<CvScoreReason, 'pointsLost'>; points: number }[] = [];

  // gaps: months no dated role or career break covers, from the first role to today
  const covered = new Set<number>();
  for (const range of ranges) {
    for (let month = range?.first ?? 1; range && month <= range.last; month++) {
      covered.add(month);
    }
  }
  for (const entry of profile.careerBreaks) {
    // a break with a start and no end is still going on
    const range = rangeOf(entry.start, entry.end ?? (entry.start ? 'present' : null), now);
    for (let month = range?.first ?? 1; range && month <= range.last; month++) {
      covered.add(month);
    }
  }
  const firstRole = Math.min(...ranges.flatMap((range) => (range ? [range.first] : [])));
  let gapIndex = 0;
  if (Number.isFinite(firstRole)) {
    let start: number | null = null;
    for (let month = firstRole; month <= today + 1; month++) {
      const isCovered = month <= today && covered.has(month);
      if (!isCovered && month <= today && start === null) {
        start = month;
      }
      if ((isCovered || month > today) && start !== null) {
        const length = month - start;
        if (length > GAP_MONTHS) {
          const toToday = month > today;
          candidates.push({
            reason: {
              id: `timeline:gap:${gapIndex++}`,
              code: toToday ? 'timeline_gap_to_today' : 'timeline_gap',
              params: { from: monthLabel(start), to: monthLabel(month - 1), months: length }
            },
            points: GAP_POINTS
          });
        }
        start = null;
      }
    }
  }

  // no dates: no gap is guessed around the role
  ranges.forEach((range, index) => {
    if (range === null) {
      candidates.push({
        reason: {
          id: `timeline:dates:${index}`,
          code: 'timeline_missing_dates',
          params: { role: profile.roles[index]!.title, roleIndex: index }
        },
        points: MISSING_DATES_POINTS
      });
    }
  });

  if (!answers.keepRoleOrder && rolesOutOfOrder(profile, now)) {
    candidates.push({
      reason: {
        id: 'timeline:order',
        code: 'timeline_out_of_order',
        params: {},
        action: 'role_order'
      },
      points: OUT_OF_ORDER_POINTS
    });
  }

  const wanted = candidates.reduce((acc, item) => acc + item.points, 0);
  const lost = Math.min(max, wanted);
  const shares =
    wanted > max
      ? allocatePoints(
          lost,
          candidates.map((item) => item.points)
        )
      : candidates.map((item) => item.points);
  const reasons: CvScoreReason[] = candidates.map((item, position) => ({
    ...item.reason,
    pointsLost: shares[position]!
  }));

  // overlaps never cost points; two full-time roles sharing over 3 months get a tip
  let overlapTips = 0;
  ranges.forEach((a, i) => {
    ranges.slice(i + 1).forEach((b, offset) => {
      const j = i + 1 + offset;
      if (
        overlapTips < MAX_OVERLAP_TIPS &&
        a &&
        b &&
        !profile.roles[i]!.partTime &&
        !profile.roles[j]!.partTime &&
        Math.min(a.last, b.last) - Math.max(a.first, b.first) + 1 > FULLTIME_OVERLAP_MONTHS
      ) {
        overlapTips += 1;
        reasons.push({
          id: `timeline:overlap:${i}-${j}`,
          code: 'timeline_fulltime_overlap',
          pointsLost: 0,
          params: { roleA: profile.roles[i]!.title, roleB: profile.roles[j]!.title }
        });
      }
    });
  });
  const highlights: CvScoreHighlight[] = [];
  const hasCode = (code: CvScoreReasonCode): boolean =>
    candidates.some((item) => item.reason.code === code);
  if (profile.roles.length > 1 && !hasCode('timeline_out_of_order')) {
    highlights.push({ id: 'timeline:order', code: 'timeline_newest_first', params: {} });
  }
  if (profile.roles.length > 0 && !hasCode('timeline_missing_dates')) {
    highlights.push({ id: 'timeline:dated', code: 'timeline_all_dated', params: {} });
  }
  if (Number.isFinite(firstRole) && !hasCode('timeline_gap') && !hasCode('timeline_gap_to_today')) {
    highlights.push({
      id: 'timeline:gaps',
      code: 'timeline_no_gaps',
      params: { months: GAP_MONTHS }
    });
  }
  return { id: 'timeline', maxScore: max, score: max - lost, reasons, highlights };
};

// ---- Readability ----

/** Mistakes cost 1 point each, up to 4 (decided 21 Dec 2026). */
export const MAX_SPELLING_POINTS = 4;
const LONG_SENTENCE_WORDS = 30;
const MAX_LONG_SENTENCE_POINTS = 3;
const LONG_SUMMARY_WORDS = 120;
const LONG_SUMMARY_POINTS = 2;
/** Three or more different filler phrases cost points; fewer is a tip. */
const FILLER_PHRASES_FOR_POINTS = 3;
const FILLER_POINTS = 2;
const EXCESSIVE_WORDS = 1500;
const EXCESSIVE_POINTS = 2;
const MIXED_MIN_LINES = 4;
const MIXED_MINORITY_SHARE = 0.25;

/** Filler and jargon that tells an employer nothing (plain wording). */
export const FILLER_PHRASES = [
  'team player',
  'hard working',
  'hard-working',
  'hardworking',
  'go-getter',
  'self-starter',
  'self starter',
  'results-driven',
  'results driven',
  'detail-oriented',
  'detail oriented',
  'think outside the box',
  'synergy',
  'synergies',
  'dynamic',
  'passionate',
  'proactive',
  'best of breed',
  'go above and beyond',
  'responsible for',
  'duties included',
  'various tasks'
] as const;

const FLAG_ITEM_TITLE: Record<CvFlagLocation, 'summary' | 'role' | 'project'> = {
  summary: 'summary',
  role_title: 'role',
  role_responsibility: 'role',
  role_achievement: 'role',
  project_title: 'project',
  project_description: 'project'
};

const sentencesOf = (text: string): string[] =>
  text
    .split(/\n+|(?<=[.!?])\s+/)
    .map((sentence) => sentence.trim())
    .filter(Boolean);

/** A share in (minority, 1 - minority): both styles used often. */
const mixed = (a: number, b: number): boolean => {
  const all = a + b;
  return all >= MIXED_MIN_LINES && Math.min(a, b) / all >= MIXED_MINORITY_SHARE;
};

// "I" only as a capital, so "i.e." and "Phase i" are not first person
const FIRST_PERSON = /\bI\b|\b(?:[Mm]y|[Mm]e|MY|ME)\b/;
const PAST_TENSE = /^[a-z]{3,}ed$/;
const ING_FORM = /^[a-z]{3,}ing$/;

const scoreReadability = (input: CvScoreInput, max: number): CvScoreArea => {
  const { profile, read, answers } = input;
  const reasons: CvScoreReason[] = [];
  const accepted = new Set(answers.acceptedWords);

  // spelling and grammar: each distinct flagged text once, those marked correct left out
  const seen = new Set<string>();
  let spellingPoints = 0;
  read.spellingGrammarFlags.forEach((flag, index) => {
    const word = normalizeScoreText(flag.flaggedText);
    if (accepted.has(word) || seen.has(word)) {
      return;
    }
    seen.add(word);
    const points = spellingPoints < MAX_SPELLING_POINTS ? 1 : 0;
    spellingPoints += points;
    const kind = FLAG_ITEM_TITLE[flag.location];
    const item =
      kind === 'role'
        ? (profile.roles[flag.itemIndex]?.title ?? '')
        : kind === 'project'
          ? (profile.projects[flag.itemIndex]?.title ?? '')
          : '';
    reasons.push({
      id: `readability:flag:${index}`,
      code: flag.kind === 'grammar' ? 'readability_grammar' : 'readability_spelling',
      pointsLost: points,
      params: { text: flag.flaggedText, suggestion: flag.suggestion, where: kind, item, word },
      action: 'spelling_flag'
    });
  });

  const roleLines = profile.roles.flatMap((role) => [
    ...role.responsibilities,
    ...role.achievements
  ]);
  const texts = [
    profile.summary ?? '',
    ...roleLines,
    ...profile.projects.map((project) => project.description ?? '')
  ].filter(Boolean);

  const longSentences = texts
    .flatMap(sentencesOf)
    .filter((sentence) => words(sentence).length > LONG_SENTENCE_WORDS).length;
  if (longSentences > 0) {
    reasons.push({
      id: 'readability:long-sentences',
      code: 'readability_long_sentences',
      pointsLost: Math.min(MAX_LONG_SENTENCE_POINTS, longSentences),
      params: { count: longSentences, words: LONG_SENTENCE_WORDS }
    });
  }

  const summaryWords = words(profile.summary ?? '').length;
  if (summaryWords > LONG_SUMMARY_WORDS) {
    reasons.push({
      id: 'readability:summary',
      code: 'readability_long_summary',
      pointsLost: LONG_SUMMARY_POINTS,
      params: { words: summaryWords, limit: LONG_SUMMARY_WORDS }
    });
  }

  const allText = texts.join('\n').toLowerCase();
  const fillers = FILLER_PHRASES.filter((phrase) =>
    new RegExp(`(?<![a-z-])${phrase.replace(/[-\s]/g, '[-\\s]')}(?![a-z-])`).test(allText)
  );
  // spellings of one phrase (`hard working`, `hard-working`) count once, as the first listed
  const byKey = new Map<string, string>();
  for (const phrase of fillers) {
    const key = phrase.replace(/[-\s]/g, '');
    if (!byKey.has(key)) {
      byKey.set(key, phrase);
    }
  }
  const distinctFillers = [...byKey.values()];
  if (distinctFillers.length > 0) {
    reasons.push({
      id: 'readability:filler',
      code: 'readability_filler_words',
      pointsLost: distinctFillers.length >= FILLER_PHRASES_FOR_POINTS ? FILLER_POINTS : 0,
      params: { words: listJoin(distinctFillers.slice(0, 3)) }
    });
  }

  const firstPerson = roleLines.filter((line) => FIRST_PERSON.test(line)).length;
  if (mixed(firstPerson, roleLines.length - firstPerson)) {
    reasons.push({
      id: 'readability:person',
      code: 'readability_mixed_person',
      pointsLost: 1,
      params: {}
    });
  }
  const firstWords = roleLines.map((line) => (line.toLowerCase().match(/[a-z]+/) ?? [''])[0]!);
  const past = firstWords.filter((word) => PAST_TENSE.test(word)).length;
  const ing = firstWords.filter((word) => ING_FORM.test(word)).length;
  if (past >= 2 && ing >= 2 && mixed(past, ing)) {
    reasons.push({
      id: 'readability:tense',
      code: 'readability_mixed_tense',
      pointsLost: 1,
      params: {}
    });
  }

  const totalWords = texts.reduce((acc, text) => acc + words(text).length, 0);
  if (totalWords > EXCESSIVE_WORDS) {
    reasons.push({
      id: 'readability:length',
      code: 'readability_too_long',
      pointsLost: EXCESSIVE_POINTS,
      params: { words: totalWords, limit: EXCESSIVE_WORDS }
    });
  }

  // project links: a tip only, never points; the URL is never stored
  profile.projects.forEach((project, index) => {
    if (project.kind === 'project' && project.hasLink !== true) {
      reasons.push({
        id: `readability:link:${index}`,
        code: 'readability_project_link',
        pointsLost: 0,
        params: { project: project.title }
      });
    }
  });

  const lost = Math.min(
    max,
    reasons.reduce((acc, reason) => acc + reason.pointsLost, 0)
  );
  const highlights: CvScoreHighlight[] = [];
  if (texts.length > 0) {
    const has = (code: CvScoreReasonCode): boolean =>
      reasons.some((reason) => reason.code === code);
    if (!has('readability_spelling') && !has('readability_grammar')) {
      highlights.push({ id: 'readability:mistakes', code: 'readability_no_mistakes', params: {} });
    }
    if (!has('readability_long_sentences') && !has('readability_long_summary')) {
      highlights.push({
        id: 'readability:clear',
        code: 'readability_clear_sentences',
        params: {}
      });
    }
    if (!has('readability_filler_words')) {
      highlights.push({ id: 'readability:plain', code: 'readability_plain_words', params: {} });
    }
    if (
      roleLines.length > 0 &&
      !has('readability_mixed_person') &&
      !has('readability_mixed_tense')
    ) {
      highlights.push({
        id: 'readability:consistent',
        code: 'readability_consistent',
        params: {}
      });
    }
  }
  return { id: 'readability', maxScore: max, score: max - lost, reasons, highlights };
};

// ---- The score ----

const TOP_FIXES = 3;

/** Reason ids worth the most points, highest first; area order breaks a tie. */
export const topFixesOf = (areas: readonly CvScoreArea[]): string[] =>
  areas
    .flatMap((area) => area.reasons)
    .filter((reason) => reason.pointsLost > 0)
    .map((reason, order) => ({ reason, order }))
    .sort((a, b) => b.reason.pointsLost - a.reason.pointsLost || a.order - b.order)
    .slice(0, TOP_FIXES)
    .map(({ reason }) => reason.id);

/** The actions answered in place on `/account/score`; `pick_job_group` goes to settings instead. */
export const QUICK_QUESTION_ACTIONS = ['missing_section', 'role_order', 'spelling_flag'] as const;
export type CvQuickQuestionAction = (typeof QUICK_QUESTION_ACTIONS)[number];

export type CvQuickQuestion = {
  id: string;
  area: CvScoreAreaId;
  reason: CvScoreReason;
  action: CvQuickQuestionAction;
};

const isQuickAction = (action: CvScoreAction | undefined): action is CvQuickQuestionAction =>
  (QUICK_QUESTION_ACTIONS as readonly string[]).includes(action ?? '');

/**
 * The dashboard's "Quick questions" (openspec dashboard): the open in-place answers of a full
 * score, most points first, area order breaking a tie. An answer removes its reason on recount,
 * so whatever is still here is still waiting. A number-only summary has none.
 */
export const quickQuestionsOf = (
  score: CvScoreResult | CvScoreSummary | null | undefined
): CvQuickQuestion[] => {
  const full = fullCvScore(score);
  if (!full) {
    return [];
  }
  return full.areas
    .flatMap((area) =>
      area.reasons.flatMap((reason) =>
        isQuickAction(reason.action)
          ? [{ id: reason.id, area: area.id, reason, action: reason.action }]
          : []
      )
    )
    .map((question, order) => ({ question, order }))
    .sort(
      (a, b) => b.question.reason.pointsLost - a.question.reason.pointsLost || a.order - b.order
    )
    .map(({ question }) => question);
};

/**
 * The CV score for a confirmed profile and its scoring read: five areas weighted by band, each
 * with whole points whose lost points are all explained by its reasons.
 */
export const calculateCvScore = (input: CvScoreInput, now: Date = new Date()): CvScoreResult => {
  const weights = CV_SCORE_WEIGHTS[input.band];
  const skills = scoreSkills(input, weights.skills);
  const areas: CvScoreArea[] = [
    scoreAchievements(input, weights.achievements, now),
    scoreCompleteness(input, weights.completeness),
    skills.area,
    scoreTimeline(input, weights.timeline, now),
    scoreReadability(input, weights.readability)
  ];
  return {
    total: areas.reduce((acc, area) => acc + area.score, 0),
    rulesVersion: CV_SCORE_RULES_VERSION,
    scoredAt: input.scoredAt ?? now.toISOString(),
    band: input.band,
    strongestSkills: skills.strongest,
    skillsRatingMode: input.basis.mode,
    checklistCompleted: input.checklistCompleted,
    topFixes: topFixesOf(areas),
    areas
  };
};

// ---- In-place answers (PATCH /api/account/cv/versions/[version]/score) ----

/** Most skills one checklist answer can add. */
export const CV_CHECKLIST_MAX = 12;

export type CvScoreAnswerRequest =
  | { action: 'complete_checklist'; addedSkills: string[] }
  | { action: 'not_relevant'; section: CvNotRelevantSection }
  | { action: 'sort_newest_first' }
  | { action: 'keep_role_order' }
  | { action: 'accept_word'; word: string };

const SKILL_ID = /^[A-Za-z0-9._-]{1,128}$/;

/** The body of an in-place answer, or null when it isn't one we take. */
export const parseCvScoreAnswerRequest = (value: unknown): CvScoreAnswerRequest | null => {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return null;
  }
  const body = value as Record<string, unknown>;
  switch (body.action) {
    case 'complete_checklist': {
      const { addedSkills } = body;
      return Array.isArray(addedSkills) &&
        addedSkills.length <= CV_CHECKLIST_MAX &&
        addedSkills.every((id) => typeof id === 'string' && SKILL_ID.test(id))
        ? { action: 'complete_checklist', addedSkills: [...new Set(addedSkills as string[])] }
        : null;
    }
    case 'not_relevant':
      return (CV_NOT_RELEVANT_SECTIONS as readonly unknown[]).includes(body.section)
        ? { action: 'not_relevant', section: body.section as CvNotRelevantSection }
        : null;
    case 'sort_newest_first':
    case 'keep_role_order':
      return { action: body.action };
    case 'accept_word': {
      const word = typeof body.word === 'string' ? normalizeScoreText(body.word) : '';
      return word && [...word].length <= 120 ? { action: 'accept_word', word } : null;
    }
    default:
      return null;
  }
};
