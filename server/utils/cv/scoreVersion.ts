/**
 * Scoring one career profile version (openspec cv-score, design §2–§4): the job's skills from
 * `uk_soc_skills` or `usa_soc_skills` (openspec us-cv-skills), the skill-match cache, the Base-depth scoring read and our rules, plus the pure
 * recount every in-place answer runs. Nothing here writes a version: `versions.ts` does that in
 * its transactions, after this has returned.
 */
import { createHash } from 'node:crypto';
import type { ConfirmedCvProfile } from '../../../shared/utils/cvConfirm';
import { CV_PROFILE_LIST_LIMITS, CV_PROFILE_TEXT_LIMITS } from '../../../shared/utils/cvConfirm';
import { calculateCvScore, CV_CHECKLIST_MAX, rolesByRecency } from '../../../shared/utils/cvScore';
import type {
  CvChecklistSkill,
  CvScoreAnswerRequest,
  CvScoreAnswers,
  CvScoreResult,
  CvScoreSkillGroup,
  CvScoreSkillsBasis
} from '../../../shared/utils/cvScore';
import { normalizeScoreText } from '../../../shared/utils/cvScoreRead';
import type { CvScoringReadData } from '../../../shared/utils/cvScoreRead';
import type { ExperienceBandResult } from '../../../shared/utils/experienceBand';
import type { ConsumerCountry } from '../../../shared/utils/consumerAccount';
import { JOB_SKILLS_NEIGHBOUR_MAX } from '../../../shared/utils/skills';
import { getSocScoringContext } from '../skills';
import type { SocScoringContext } from '../skills';
import { cvError } from './errors';
import { readSkillMatches, skillMatchJobScope, writeSkillMatches } from './scoreCache';
import { scoreReadWithAi, scoringPayload } from './scoreReadWithAi';
import type { CvScoringJobSkill, CvScoringReadInput } from './scoreReadWithAi';

/** Job skills sent to the read beyond the core ones: enough to map by meaning, bounded in size. */
export const JOB_SKILLS_DESIRABLE_MAX = 100;

export type ScoringDeps = {
  scoringContext?: (soc: string | null, country?: ConsumerCountry) => Promise<SocScoringContext>;
  readScoring?: (
    input: CvScoringReadInput,
    options: { country: ConsumerCountry }
  ) => Promise<CvScoringReadData>;
  readCache?: typeof readSkillMatches;
  writeCache?: typeof writeSkillMatches;
};

/** Everything a scored latest version keeps so it can be recounted without the AI. */
export type ScoringState = {
  profile: ConfirmedCvProfile;
  experience: ExperienceBandResult;
  read: CvScoringReadData;
  basis: CvScoreSkillsBasis;
  answers: CvScoreAnswers;
  checklistCompleted: boolean;
  scoredAt: string;
};

export type ProfileScoring = {
  score: CvScoreResult;
  read: CvScoringReadData;
  basis: CvScoreSkillsBasis;
  /** Hash of what the read was sent (cache answers aside): an unchanged profile reuses its read. */
  hash: string;
};

export type ScoreProfileArgs = {
  profile: ConfirmedCvProfile;
  experience: ExperienceBandResult;
  /** The account's own title and matched role, for a profile whose roles name no group. */
  account: {
    jobTitle: string | null;
    socCode: string | null;
    matchedRole: string | null;
    /** Where the account works: with no job group, its country's median is the target. */
    country?: ConsumerCountry;
  };
  displayName: string | null;
  answers: CvScoreAnswers;
  /** The last scored version's read, reused when nothing it was sent has changed. */
  previous: { hash: string; read: CvScoringReadData } | null;
  now: Date;
};

/** The job the profile is scored against: the current line's group, else the account's title. */
export const scoringJobTitle = (
  profile: ConfirmedCvProfile,
  currentSoc: string | null,
  account: ScoreProfileArgs['account']
): string => {
  const fromRole = profile.roles.find((role) => role.socCode === currentSoc && role.matchedRole);
  if (currentSoc && fromRole?.matchedRole) {
    return fromRole.matchedRole;
  }
  if (currentSoc && currentSoc === account.socCode && account.matchedRole) {
    return account.matchedRole;
  }
  return account.jobTitle?.trim() || profile.roles[0]?.title || '';
};

const jobSkillsOf = (context: SocScoringContext): CvScoringJobSkill[] => {
  if (!context.hasUsableList) {
    return [];
  }
  const take = (
    skills: Map<string, string>,
    group: CvScoreSkillGroup,
    max: number
  ): CvScoringJobSkill[] => [...skills].slice(0, max).map(([id, label]) => ({ id, label, group }));
  return [
    ...take(context.essentialSkills, 'core', Number.POSITIVE_INFINITY),
    ...take(context.desirableSkills, 'desirable', JOB_SKILLS_DESIRABLE_MAX),
    ...take(context.neighbourSkills, 'neighbour', JOB_SKILLS_NEIGHBOUR_MAX)
  ];
};

/** The job's core then desirable skills the read matched nothing to: the checklist. */
const checklistOf = (
  context: SocScoringContext,
  matched: ReadonlySet<string>
): CvChecklistSkill[] =>
  [
    ...[...context.essentialSkills].map(([id, label]) => ({ id, label, group: 'core' as const })),
    ...[...context.desirableSkills].map(([id, label]) => ({
      id,
      label,
      group: 'desirable' as const
    }))
  ]
    // a label too long for a profile skill would make the saved version unreadable once ticked
    .filter((skill) => !matched.has(skill.id) && skill.label.length <= CV_PROFILE_TEXT_LIMITS.skill)
    .slice(0, CV_CHECKLIST_MAX);

const hashOf = (value: unknown): string =>
  createHash('sha256').update(JSON.stringify(value)).digest('hex');

/**
 * Score a profile: read the job's skills (a failure throws, so no score is worked out against a
 * list that didn't load), take cached skill mappings, run the scoring read unless nothing it would
 * be sent has changed, save new mappings, then count with our rules.
 */
export const scoreProfile = async (
  args: ScoreProfileArgs,
  {
    scoringContext = (soc, country): Promise<SocScoringContext> =>
      getSocScoringContext(soc, country ? { country } : {}),
    readScoring = (input, options): Promise<CvScoringReadData> => scoreReadWithAi(input, options),
    readCache = readSkillMatches,
    writeCache = writeSkillMatches
  }: ScoringDeps = {}
): Promise<ProfileScoring> => {
  const { profile, experience, now } = args;
  const soc = experience.currentSoc;
  const context = await scoringContext(soc, args.account.country);
  const jobTitle = scoringJobTitle(profile, soc, args.account);
  const jobSkills = jobSkillsOf(context);
  const jobSkillIds = new Set(jobSkills.map((skill) => skill.id));
  const scope = skillMatchJobScope(soc, context.hasUsableList, jobTitle);

  const cached = await readCache(profile.skills, scope);
  // a mapping to a skill the job no longer lists is dropped
  for (const [key, match] of cached) {
    if (match.matchedSkillId !== null && !jobSkillIds.has(match.matchedSkillId)) {
      cached.delete(key);
    }
  }
  const input: CvScoringReadInput = {
    jobTitle,
    profile,
    displayName: args.displayName,
    jobSkills,
    cachedSkillMappings: profile.skills.flatMap((skill) => {
      const match = cached.get(normalizeScoreText(skill));
      return match ? [{ skill, ...match }] : [];
    })
  };
  const hash = hashOf({ ...scoringPayload(input), cachedSkillMappings: null, scope });
  // an unchanged profile reuses its last read: no AI call, so nothing to record
  const fresh =
    args.previous?.hash === hash
      ? args.previous.read
      : await readScoring(input, { country: args.account.country ?? 'uk' });

  // a cached skill always keeps its cached mapping
  const read: CvScoringReadData = {
    ...fresh,
    skills: fresh.skills.map((entry) => {
      const match = cached.get(normalizeScoreText(entry.userSkill));
      return match ? { ...entry, ...match } : entry;
    })
  };
  const newMappings = read.skills.filter(
    (entry) => !cached.has(normalizeScoreText(entry.userSkill))
  );
  await writeCache(
    newMappings.map(({ userSkill, matchedSkillId, relatedToJob }) => ({
      skill: userSkill,
      matchedSkillId,
      relatedToJob
    })),
    scope
  );

  const matched = new Set(read.skills.flatMap((entry) => entry.matchedSkillId ?? []));
  const groups: Record<string, CvScoreSkillGroup> = {};
  for (const skill of jobSkills) {
    if (matched.has(skill.id)) {
      groups[skill.id] = skill.group;
    }
  }
  const checklist = context.hasUsableList ? checklistOf(context, matched) : [];
  for (const skill of checklist) {
    groups[skill.id] = skill.group;
  }
  const basis: CvScoreSkillsBasis = {
    mode: context.hasUsableList ? 'soc_list' : 'general',
    targetCoreCount: context.hasUsableList ? context.coreSkillCount : context.medianCoreSkillCount,
    groups,
    checklist,
    noJobGroup: soc === null
  };
  const score = calculateCvScore(
    {
      profile,
      band: experience.band,
      read,
      basis,
      answers: args.answers,
      checklistCompleted: checklist.length === 0
    },
    now
  );
  return { score, read, basis, hash };
};

/** The score for a stored state, counted again by our rules alone. */
export const recountScore = (state: ScoringState, now: Date): CvScoreResult =>
  calculateCvScore(
    {
      profile: state.profile,
      band: state.experience.band,
      read: state.read,
      basis: state.basis,
      answers: state.answers,
      checklistCompleted: state.checklistCompleted,
      scoredAt: state.scoredAt
    },
    now
  );

/** Roles newest first, with everything indexed by role moved to match. */
const sortRolesNewestFirst = (state: ScoringState, now: Date): ScoringState => {
  const order = rolesByRecency(state.profile, now);
  const newIndex = new Map(order.map((oldIndex, position) => [oldIndex, position]));
  const at = (index: number): number => newIndex.get(index)!;
  return {
    ...state,
    profile: { ...state.profile, roles: order.map((index) => state.profile.roles[index]!) },
    experience: {
      ...state.experience,
      roles: order.flatMap((index) => state.experience.roles[index] ?? [])
    },
    read: {
      ...state.read,
      unquantifiedOutcomes: state.read.unquantifiedOutcomes.map((outcome) => ({
        ...outcome,
        roleIndex: at(outcome.roleIndex)
      })),
      spellingGrammarFlags: state.read.spellingGrammarFlags.map((flag) =>
        flag.location.startsWith('role_') ? { ...flag, itemIndex: at(flag.itemIndex) } : flag
      )
    }
  };
};

/**
 * One in-place answer applied to a scored state: no AI, no monthly save. Throws a 400 for an
 * answer that doesn't fit the score (a skill not on the checklist, a word that isn't flagged).
 */
export const applyScoreAnswer = (
  state: ScoringState,
  answer: CvScoreAnswerRequest,
  now: Date
): ScoringState => {
  switch (answer.action) {
    case 'complete_checklist': {
      if (state.checklistCompleted) {
        throw cvError('invalid-score-answer');
      }
      const byId = new Map(state.basis.checklist.map((skill) => [skill.id, skill]));
      if (!answer.addedSkills.every((id) => byId.has(id))) {
        throw cvError('invalid-score-answer');
      }
      const have = new Set(state.profile.skills.map(normalizeScoreText));
      const added = answer.addedSkills
        .map((id) => byId.get(id)!)
        .filter((skill) => !have.has(normalizeScoreText(skill.label)))
        .slice(0, Math.max(0, CV_PROFILE_LIST_LIMITS.skills - state.profile.skills.length));
      return {
        ...state,
        checklistCompleted: true,
        profile: {
          ...state.profile,
          skills: [...state.profile.skills, ...added.map((s) => s.label)]
        },
        // a ticked skill is listed, not shown: it counts at half
        read: {
          ...state.read,
          skills: [
            ...state.read.skills,
            ...added.map((skill) => ({
              userSkill: skill.label,
              matchedSkillId: skill.id,
              relatedToJob: true,
              shownInExperience: false
            }))
          ]
        }
      };
    }
    case 'not_relevant':
      return {
        ...state,
        answers: {
          ...state.answers,
          notRelevantSections: [...new Set([...state.answers.notRelevantSections, answer.section])]
        }
      };
    case 'keep_role_order':
      return { ...state, answers: { ...state.answers, keepRoleOrder: true } };
    case 'sort_newest_first':
      return sortRolesNewestFirst(state, now);
    case 'accept_word': {
      const flagged = state.read.spellingGrammarFlags.some(
        (flag) => normalizeScoreText(flag.flaggedText) === answer.word
      );
      if (!flagged) {
        throw cvError('invalid-score-answer');
      }
      return {
        ...state,
        answers: {
          ...state.answers,
          acceptedWords: [...new Set([...state.answers.acceptedWords, answer.word])]
        }
      };
    }
  }
};
