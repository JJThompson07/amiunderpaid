import type { Route } from '@playwright/test';
import type { ConfirmedCvProfile } from '../../shared/utils/cvConfirm';
import {
  calculateCvScore,
  CV_SCORE_MONTHLY_CAP,
  cvScoreNextMonthStart,
  cvScoreUsageMonth,
  emptyCvScoreAnswers,
  rolesByRecency,
  summarizeCvScore
} from '../../shared/utils/cvScore';
import type {
  CvChecklistSkill,
  CvScoreAnswers,
  CvScoreResult,
  CvScoreSkillGroup,
  CvScoreSkillsBasis,
  CvScoreStatus,
  CvScoreSummary
} from '../../shared/utils/cvScore';
import type { CvScoringReadData } from '../../shared/utils/cvScoreRead';
import type { ExperienceBandResult } from '../../shared/utils/experienceBand';

// A stand-in for the CV score server (openspec cv-score) behind the mocked versions routes: the
// real rules (calculateCvScore) over a fixed "AI" read built from the profile, the monthly cap,
// consent, the outage and cap states, and every in-place answer. Nothing reaches Anthropic.

/** The job's skills by lower-case label, as the scoring read would match them. */
export const JOB_SKILLS: Record<string, { id: string; group: CvScoreSkillGroup }> = {
  budgeting: { id: 'esco-budget', group: 'core' },
  refinancing: { id: 'esco-refi', group: 'core' },
  'financial modelling': { id: 'esco-model', group: 'core' },
  'cash flow forecasting': { id: 'esco-cash', group: 'desirable' }
};

/** Core and desirable skills the profile doesn't have, offered on the checklist. */
export const CHECKLIST: CvChecklistSkill[] = [
  { id: 'esco-ifrs', label: 'IFRS reporting', group: 'core' },
  { id: 'esco-model', label: 'Financial modelling', group: 'core' },
  { id: 'esco-cash', label: 'Cash flow forecasting', group: 'desirable' }
];

export type MockFlag = CvScoringReadData['spellingGrammarFlags'][number];

export type ScoreMockOptions = {
  /** The user agreed to an AI reading their career profile. */
  consent?: boolean;
  /** Scored saves used this month. */
  used?: number;
  /** What a scoring read does: score, fail, or (past the cap) never run. */
  mode?: 'ok' | 'down';
  /** "Try scoring again" works after an outage. */
  recover?: boolean;
  /** The job has no usable skills list: a general rating, no checklist. */
  noList?: boolean;
  /** The job isn't matched to a group. */
  noJobGroup?: boolean;
  /** Spelling and grammar mistakes the "AI" finds. */
  flags?: MockFlag[];
  /** How long a POST .../score takes, so a test can see the page before it ends. */
  scoreDelayMs?: number;
  /** The list says the latest version is due a background score. */
  autoScoreDue?: boolean;
  /** The list says a rules update re-scored the latest version. */
  rulesUpdated?: boolean;
};

/** The score fields a mocked version carries, as the list returns them. */
export type MockScoreFields = {
  score: CvScoreResult | CvScoreSummary | null;
  scoreStatus: CvScoreStatus | null;
  scoreCapMonth: string | null;
  answers: CvScoreAnswers;
};

type ScoredVersion = MockScoreFields & {
  version: number;
  profile: ConfirmedCvProfile;
  experience: ExperienceBandResult;
};

type Kept = { read: CvScoringReadData; basis: CvScoreSkillsBasis; checklistCompleted: boolean };

export const unscored = (status: CvScoreStatus | null = null): MockScoreFields => ({
  score: null,
  scoreStatus: status,
  scoreCapMonth: status === 'cap_reached' ? cvScoreUsageMonth(new Date()) : null,
  answers: emptyCvScoreAnswers()
});

const fail = (route: Route, status: number, reason: string): Promise<void> =>
  route.fulfill({
    status,
    json: { statusCode: status, statusMessage: 'Refused.', data: { reason } }
  });

export const createScoreServer = (
  versions: ScoredVersion[],
  options: ScoreMockOptions = {}
): {
  meta: () => Record<string, unknown>;
  readyToSave: (body: { source: string; aiConsent?: boolean }) => boolean;
  scoreNew: (version: ScoredVersion) => void;
  handle: (route: Route, method: string, version: number, body: unknown) => Promise<void>;
  options: ScoreMockOptions;
} => {
  const kept = new Map<number, Kept>();
  const state = { consent: options.consent ?? true, used: options.used ?? 0 };

  const readOf = (profile: ConfirmedCvProfile): CvScoringReadData => {
    const lines = profile.roles
      .flatMap((role) => [...role.responsibilities, ...role.achievements])
      .join('\n')
      .toLowerCase();
    return {
      skills: profile.skills.map((skill) => {
        const match = options.noList ? undefined : JOB_SKILLS[skill.toLowerCase()];
        return {
          userSkill: skill,
          matchedSkillId: match?.id ?? null,
          relatedToJob: !!match,
          shownInExperience: lines.includes(skill.toLowerCase())
        };
      }),
      unquantifiedOutcomes: [],
      spellingGrammarFlags: options.flags ?? []
    };
  };

  const basisOf = (read: CvScoringReadData): CvScoreSkillsBasis => {
    const matched = new Set(read.skills.flatMap((skill) => skill.matchedSkillId ?? []));
    const groups: Record<string, CvScoreSkillGroup> = {};
    for (const { id, group } of Object.values(JOB_SKILLS)) {
      groups[id] = group;
    }
    for (const { id, group } of CHECKLIST) {
      groups[id] = group;
    }
    return {
      mode: options.noList ? 'general' : 'soc_list',
      targetCoreCount: options.noList ? 10 : 4,
      groups: options.noList ? {} : groups,
      checklist: options.noList ? [] : CHECKLIST.filter((skill) => !matched.has(skill.id)),
      noJobGroup: options.noJobGroup ?? false
    };
  };

  const count = (version: ScoredVersion, k: Kept, now: Date): CvScoreResult =>
    calculateCvScore(
      {
        profile: version.profile,
        band: version.experience.band,
        read: k.read,
        basis: k.basis,
        answers: version.answers,
        checklistCompleted: k.checklistCompleted
      },
      now
    );

  /** Run the "AI" read and our rules, as the server's scoring transaction does. */
  const score = (version: ScoredVersion): CvScoreStatus => {
    const now = new Date();
    if (state.used >= CV_SCORE_MONTHLY_CAP) {
      Object.assign(version, unscored('cap_reached'));
      return 'cap_reached';
    }
    if (options.mode === 'down') {
      Object.assign(version, { ...unscored('ai_unavailable'), answers: version.answers });
      return 'ai_unavailable';
    }
    const read = readOf(version.profile);
    const basis = basisOf(read);
    const k = { read, basis, checklistCompleted: basis.checklist.length === 0 };
    kept.set(version.version, k);
    version.score = count(version, k, now);
    version.scoreStatus = 'scored';
    version.scoreCapMonth = null;
    state.used += 1;
    // older versions keep only their number
    for (const older of versions) {
      if (older.version < version.version && older.score) {
        older.score = summarizeCvScore(older.score);
        kept.delete(older.version);
      }
    }
    return 'scored';
  };

  const latest = (): ScoredVersion | undefined => versions[0];

  const meta = (): Record<string, unknown> => {
    const now = new Date();
    const top = latest();
    const k = top ? kept.get(top.version) : undefined;
    return {
      scoreUsage: {
        used: state.used,
        limit: CV_SCORE_MONTHLY_CAP,
        resetsAt: cvScoreNextMonthStart(now)
      },
      checklistCandidates:
        top?.scoreStatus === 'scored' && k && !k.checklistCompleted ? k.basis.checklist : [],
      rulesUpdated: options.rulesUpdated ?? false,
      autoScoreDue: options.autoScoreDue ?? false,
      aiConsentGiven: state.consent
    };
  };

  /** Score a version a test starts with, so its full breakdown is kept. */
  for (const version of [...versions].reverse()) {
    if (version.scoreStatus === 'scored' && version.score && 'areas' in version.score) {
      const read = readOf(version.profile);
      const basis = basisOf(read);
      const k = { read, basis, checklistCompleted: version.score.checklistCompleted };
      kept.set(version.version, k);
      version.score = {
        ...count(version, k, new Date()),
        rulesVersion: version.score.rulesVersion
      };
    }
  }

  const handle = async (
    route: Route,
    method: string,
    number: number,
    body: unknown
  ): Promise<void> => {
    const top = latest();
    if (method === 'POST') {
      if (!top || top.version !== number) {
        return fail(route, 409, 'score-not-available');
      }
      const { aiConsent } = (body ?? {}) as { aiConsent?: boolean };
      if (!state.consent && !aiConsent) {
        return fail(route, 400, 'ai-consent-required');
      }
      state.consent = true;
      if (options.scoreDelayMs) {
        await new Promise((resolve) => setTimeout(resolve, options.scoreDelayMs));
      }
      if (options.recover) {
        options.mode = 'ok';
      }
      const status = top.scoreStatus === 'scored' ? 'scored' : score(top);
      if (status === 'cap_reached') {
        return fail(route, 429, 'score-cap-reached');
      }
      if (status === 'ai_unavailable') {
        return fail(route, 503, 'ai-unavailable');
      }
      options.autoScoreDue = false;
      return route.fulfill({ json: { version: top, versions, ...meta() } });
    }
    // PATCH: an in-place answer on the latest scored version, no AI and no scored save
    const k = top ? kept.get(top.version) : undefined;
    if (!top || top.version !== number || top.scoreStatus !== 'scored' || !k) {
      return fail(route, 409, 'score-not-available');
    }
    const answer = body as {
      action: string;
      section?: 'education' | 'projects';
      word?: string;
      addedSkills?: string[];
    };
    const now = new Date();
    if (answer.action === 'accept_word') {
      top.answers.acceptedWords.push(answer.word!.toLowerCase());
    } else if (answer.action === 'not_relevant') {
      top.answers.notRelevantSections.push(answer.section!);
    } else if (answer.action === 'keep_role_order') {
      top.answers.keepRoleOrder = true;
    } else if (answer.action === 'sort_newest_first') {
      const order = rolesByRecency(top.profile, now);
      top.profile = { ...top.profile, roles: order.map((index) => top.profile.roles[index]!) };
      top.experience = {
        ...top.experience,
        roles: order.flatMap((index) => top.experience.roles[index] ?? [])
      };
    } else if (answer.action === 'complete_checklist') {
      const added = k.basis.checklist.filter((skill) => answer.addedSkills!.includes(skill.id));
      top.profile = {
        ...top.profile,
        skills: [...top.profile.skills, ...added.map((s) => s.label)]
      };
      k.read = {
        ...k.read,
        skills: [
          ...k.read.skills,
          ...added.map((skill) => ({
            userSkill: skill.label,
            matchedSkillId: skill.id,
            relatedToJob: true,
            shownInExperience: false
          }))
        ]
      };
      k.checklistCompleted = true;
    }
    top.score = count(top, k, now);
    return route.fulfill({ json: { version: top, versions, ...meta() } });
  };

  return {
    meta,
    readyToSave: (body) => state.consent || body.source !== 'manual' || body.aiConsent === true,
    scoreNew: (version): void => {
      state.consent = true;
      score(version);
    },
    handle,
    options
  };
};

/** A version a test starts with as scored: the mock works its real score out on start. */
export const scoredFields = (
  extra: { checklistCompleted?: boolean; rulesVersion?: number } = {}
): MockScoreFields => ({
  score: {
    total: 0,
    rulesVersion: extra.rulesVersion ?? 1,
    scoredAt: new Date(Date.UTC(2026, 11, 20, 10)).toISOString(),
    band: 'intermediate',
    strongestSkills: [],
    skillsRatingMode: 'soc_list',
    checklistCompleted: extra.checklistCompleted ?? true,
    topFixes: [],
    areas: []
  },
  scoreStatus: 'scored',
  scoreCapMonth: null,
  answers: emptyCvScoreAnswers()
});

/** An older version that keeps only its number. */
export const summaryFields = (total: number, rulesVersion = 1): MockScoreFields => ({
  score: {
    total,
    rulesVersion,
    scoredAt: new Date(Date.UTC(2026, 11, 10, 10)).toISOString()
  },
  scoreStatus: 'scored',
  scoreCapMonth: null,
  answers: emptyCvScoreAnswers()
});
