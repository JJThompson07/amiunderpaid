// cspell:ignore platfrom
// Scoring one version (openspec cv-score): the job's skills, the skill-match cache, the scoring
// read and our rules, with every outside call swapped for a fake.
import { describe, expect, it, vi } from 'vitest';
import {
  type ConfirmedCvProfile,
  type ConfirmedRole,
  CV_PROFILE_LIST_LIMITS,
  CV_PROFILE_TEXT_LIMITS,
  normalizeConfirmedCvProfile
} from '../../../../shared/utils/cvConfirm';
import { emptyCvScoreAnswers } from '../../../../shared/utils/cvScore';
import type { CvScoringReadData } from '../../../../shared/utils/cvScoreRead';
import type { ExperienceBandResult } from '../../../../shared/utils/experienceBand';
import { JOB_SKILLS_NEIGHBOUR_MAX } from '../../../../shared/utils/skills';
import type { SocScoringContext } from '../../skills';
import type { ScoreProfileArgs, ScoringDeps, ScoringState } from '../scoreVersion';

vi.stubGlobal(
  'createError',
  (input: { statusCode: number; statusMessage: string; data?: unknown }) =>
    Object.assign(new Error(input.statusMessage), input)
);
const getSocScoringContext = vi.fn();
vi.mock('../../skills', () => ({ getSocScoringContext }));
const scoreReadWithAi = vi.fn();
vi.mock('../scoreReadWithAi', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  scoreReadWithAi
}));
const readSkillMatches = vi.fn();
const writeSkillMatches = vi.fn();
vi.mock('../scoreCache', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  readSkillMatches,
  writeSkillMatches
}));

const { applyScoreAnswer, JOB_SKILLS_DESIRABLE_MAX, recountScore, scoreProfile, scoringJobTitle } =
  await import('../scoreVersion');

const NOW = new Date(Date.UTC(2026, 11, 20, 9));
// the longest skill label in ESCO v1.2.1 (87 characters)
const LONGEST_ESCO =
  'encourage social service users to preserve their independence in their daily activities';

const role = (overrides: Partial<ConfirmedRole> = {}): ConfirmedRole => ({
  title: 'Platform Engineer',
  employer: 'Acme',
  start: '2019-01',
  end: 'present',
  partTime: false,
  responsibilities: ['Ran the platfrom for 40 teams'],
  achievements: [],
  socCode: '2134',
  matchedRole: 'Programmers and software development professionals',
  ...overrides
});

const profile = (overrides: Partial<ConfirmedCvProfile> = {}): ConfirmedCvProfile => ({
  summary: null,
  roles: [role()],
  careerBreaks: [],
  skills: ['Kubernetes', 'Cooking'],
  education: [],
  certifications: [],
  projects: [],
  languages: [],
  ...overrides
});

const experience = (currentSoc: string | null = '2134'): ExperienceBandResult => ({
  band: 'intermediate',
  effectiveYears: 4,
  currentSoc,
  overlapMonths: 0,
  roles: [
    {
      start: '2019-01',
      end: 'present',
      countedMonths: 48,
      fieldMultiplier: 1,
      partTime: false
    } as never
  ]
});

const context = (overrides: Partial<SocScoringContext> = {}): SocScoringContext => ({
  hasUsableList: true,
  coreSkillCount: 5,
  medianCoreSkillCount: 10,
  essentialSkills: new Map([
    ['k8s', 'Kubernetes'],
    ['tf', 'Terraform'],
    ['go', 'Go']
  ]),
  desirableSkills: new Map([['aws', 'AWS']]),
  neighbourSkills: new Map([['lin', 'Linux']]),
  ...overrides
});

const read = (): CvScoringReadData => ({
  skills: [
    { userSkill: 'Kubernetes', matchedSkillId: 'k8s', relatedToJob: true, shownInExperience: true },
    { userSkill: 'Cooking', matchedSkillId: null, relatedToJob: false, shownInExperience: false }
  ],
  unquantifiedOutcomes: [],
  spellingGrammarFlags: [
    {
      location: 'role_responsibility',
      itemIndex: 0,
      lineIndex: 0,
      flaggedText: 'platfrom',
      suggestion: 'platform',
      kind: 'spelling'
    }
  ]
});

const args = (overrides: Partial<ScoreProfileArgs> = {}): ScoreProfileArgs => ({
  profile: profile(),
  experience: experience(),
  account: { jobTitle: 'Engineer', socCode: null, matchedRole: null },
  displayName: 'Sam Jones',
  answers: emptyCvScoreAnswers(),
  previous: null,
  now: NOW,
  ...overrides
});

type Fakes = { [K in keyof ScoringDeps]-?: ReturnType<typeof vi.fn> & NonNullable<ScoringDeps[K]> };

const deps = (ctx = context(), cached = new Map()): Fakes => ({
  scoringContext: vi.fn(async () => ctx),
  readScoring: vi.fn(async () => read()),
  readCache: vi.fn(async () => new Map(cached)),
  writeCache: vi.fn(async () => undefined)
});

describe('scoringJobTitle', () => {
  it("uses the current line's matched group, then the account's, then its title", () => {
    const account = { jobTitle: ' Chef ', socCode: '5434', matchedRole: 'Chefs' };
    expect(scoringJobTitle(profile(), '2134', account)).toBe(
      'Programmers and software development professionals'
    );
    expect(scoringJobTitle(profile({ roles: [role({ socCode: null })] }), '5434', account)).toBe(
      'Chefs'
    );
    expect(scoringJobTitle(profile({ roles: [role({ socCode: null })] }), null, account)).toBe(
      'Chef'
    );
    expect(
      scoringJobTitle(profile(), null, { jobTitle: null, socCode: null, matchedRole: null })
    ).toBe('Platform Engineer');
    expect(
      scoringJobTitle(profile({ roles: [] }), null, {
        jobTitle: null,
        socCode: null,
        matchedRole: null
      })
    ).toBe('');
  });
});

describe('scoreProfile', () => {
  it('never offers a skill too long to keep on a profile', async () => {
    const tooLong = 'x'.repeat(CV_PROFILE_TEXT_LIMITS.skill + 1);
    const result = await scoreProfile(
      args(),
      deps(
        context({
          desirableSkills: new Map([
            ['aws', 'AWS'],
            ['long', LONGEST_ESCO],
            ['huge', tooLong]
          ])
        })
      )
    );
    expect(result.basis.checklist.map((skill) => skill.id)).toEqual(['tf', 'go', 'aws', 'long']);
  });

  it('sends the job skills, saves new mappings and builds the checklist from what is missing', async () => {
    const fakes = deps();
    const result = await scoreProfile(args(), fakes);
    const input = fakes.readScoring.mock.calls[0]![0] as { jobSkills: { id: string }[] };
    expect(input.jobSkills.map((skill) => skill.id)).toEqual(['k8s', 'tf', 'go', 'aws', 'lin']);
    // for the usage record: where the account lives, UK when it doesn't say
    expect(fakes.readScoring.mock.calls[0]![1]).toEqual({ country: 'uk' });
    expect(fakes.writeCache).toHaveBeenCalledWith(
      [
        { skill: 'Kubernetes', matchedSkillId: 'k8s', relatedToJob: true },
        { skill: 'Cooking', matchedSkillId: null, relatedToJob: false }
      ],
      'soc:2134'
    );
    expect(result.basis).toEqual({
      mode: 'soc_list',
      targetCoreCount: 5,
      groups: { k8s: 'core', tf: 'core', go: 'core', aws: 'desirable' },
      checklist: [
        { id: 'tf', label: 'Terraform', group: 'core' },
        { id: 'go', label: 'Go', group: 'core' },
        { id: 'aws', label: 'AWS', group: 'desirable' }
      ],
      noJobGroup: false
    });
    expect(result.score.checklistCompleted).toBe(false);
    expect(result.hash).toMatch(/^[0-9a-f]{64}$/);
  });

  it('caps the desirable and neighbour skills it sends', async () => {
    const many = (prefix: string, n: number): Map<string, string> =>
      new Map(Array.from({ length: n }, (_, i) => [`${prefix}${i}`, `${prefix} ${i}`]));
    const fakes = deps(
      context({ desirableSkills: many('d', 150), neighbourSkills: many('n', 60) })
    );
    await scoreProfile(args(), fakes);
    const input = fakes.readScoring.mock.calls[0]![0] as { jobSkills: { group: string }[] };
    const count = (group: string): number =>
      input.jobSkills.filter((skill) => skill.group === group).length;
    expect(count('desirable')).toBe(JOB_SKILLS_DESIRABLE_MAX);
    expect(count('neighbour')).toBe(JOB_SKILLS_NEIGHBOUR_MAX);
  });

  it('keeps a cached mapping over the read, and drops one to a skill the job no longer lists', async () => {
    const cached = new Map([
      ['kubernetes', { matchedSkillId: 'tf', relatedToJob: true }],
      ['cooking', { matchedSkillId: 'gone', relatedToJob: true }]
    ]);
    const fakes = deps(context(), cached);
    const result = await scoreProfile(args(), fakes);
    const input = fakes.readScoring.mock.calls[0]![0] as { cachedSkillMappings: unknown[] };
    expect(input.cachedSkillMappings).toEqual([
      { skill: 'Kubernetes', matchedSkillId: 'tf', relatedToJob: true }
    ]);
    expect(result.read.skills[0]).toMatchObject({ userSkill: 'Kubernetes', matchedSkillId: 'tf' });
    expect(fakes.writeCache.mock.calls[0]![0]).toEqual([
      { skill: 'Cooking', matchedSkillId: null, relatedToJob: false }
    ]);
  });

  it('reuses the last read when nothing it was sent has changed', async () => {
    const fakes = deps();
    const first = await scoreProfile(args(), fakes);
    const again = deps();
    const second = await scoreProfile(
      args({ previous: { hash: first.hash, read: read() } }),
      again
    );
    expect(again.readScoring).not.toHaveBeenCalled();
    expect(second.hash).toBe(first.hash);
    await scoreProfile(
      args({ previous: { hash: first.hash, read: read() }, profile: profile({ summary: 'New' }) }),
      again
    );
    expect(again.readScoring).toHaveBeenCalledTimes(1);
  });

  it('rates against the median with no usable list, and says so with no job group', async () => {
    const fakes = deps(context({ hasUsableList: false, coreSkillCount: 2 }));
    const result = await scoreProfile(args({ experience: experience(null) }), fakes);
    expect(result.basis).toEqual({
      mode: 'general',
      targetCoreCount: 10,
      groups: {},
      checklist: [],
      noJobGroup: true
    });
    expect(result.score.checklistCompleted).toBe(true);
    expect(fakes.readScoring.mock.calls[0]![0]).toMatchObject({
      jobSkills: [],
      jobTitle: 'Engineer'
    });
    expect(fakes.writeCache.mock.calls[0]![1]).toBe('title:engineer');
  });

  it('throws when the job skills fail to load, before any read', async () => {
    const fakes = deps();
    fakes.scoringContext.mockRejectedValue(new Error('down'));
    await expect(scoreProfile(args(), fakes)).rejects.toThrow('down');
    expect(fakes.readScoring).not.toHaveBeenCalled();
  });

  it('uses the real lookups by default', async () => {
    getSocScoringContext.mockResolvedValue(context());
    scoreReadWithAi.mockResolvedValue(read());
    readSkillMatches.mockResolvedValue(new Map());
    writeSkillMatches.mockResolvedValue(undefined);
    await scoreProfile(args());
    expect(getSocScoringContext).toHaveBeenCalledWith('2134', {});
  });

  it("asks for the account's country, so a US account with no job gets the US median", async () => {
    getSocScoringContext.mockResolvedValue(context());
    scoreReadWithAi.mockResolvedValue(read());
    readSkillMatches.mockResolvedValue(new Map());
    writeSkillMatches.mockResolvedValue(undefined);
    const base = args();
    await scoreProfile({ ...base, account: { ...base.account, country: 'usa' } });
    expect(getSocScoringContext).toHaveBeenCalledWith('2134', { country: 'usa' });
    expect(scoreReadWithAi).toHaveBeenCalledWith(expect.any(Object), { country: 'usa' });
  });
});

describe('applyScoreAnswer', () => {
  const state = (overrides: Partial<ScoringState> = {}): ScoringState => ({
    profile: profile({
      roles: [
        role({ title: 'Old', start: '2012-01', end: '2015-01' }),
        role({ title: 'New', start: '2019-01', end: 'present', responsibilities: ['Led it'] })
      ]
    }),
    experience: {
      ...experience(),
      roles: [{ countedMonths: 36 } as never, { countedMonths: 48 } as never]
    },
    read: {
      ...read(),
      unquantifiedOutcomes: [{ roleIndex: 0, lineIndex: 0, kind: 'responsibility' } as never],
      spellingGrammarFlags: [
        read().spellingGrammarFlags[0]!,
        { ...read().spellingGrammarFlags[0]!, location: 'summary', itemIndex: 0 }
      ]
    },
    basis: {
      mode: 'soc_list',
      targetCoreCount: 3,
      groups: { k8s: 'core', tf: 'core' },
      checklist: [
        { id: 'tf', label: 'Terraform', group: 'core' },
        { id: 'k8', label: 'kubernetes', group: 'core' }
      ],
      noJobGroup: false
    },
    answers: emptyCvScoreAnswers(),
    checklistCompleted: false,
    scoredAt: NOW.toISOString(),
    ...overrides
  });

  it('sorts roles newest first and moves role-indexed answers with them', () => {
    const next = applyScoreAnswer(state(), { action: 'sort_newest_first' }, NOW);
    expect(next.profile.roles.map((item) => item.title)).toEqual(['New', 'Old']);
    expect(next.experience.roles.map((item) => item.countedMonths)).toEqual([48, 36]);
    expect(next.read.unquantifiedOutcomes[0]!.roleIndex).toBe(1);
    expect(next.read.spellingGrammarFlags.map((flag) => flag.itemIndex)).toEqual([1, 0]);
  });

  it('keeps a ticked 87-character ESCO skill readable as a profile skill', () => {
    const next = applyScoreAnswer(
      state({
        basis: { ...state().basis, checklist: [{ id: 'long', label: LONGEST_ESCO, group: 'core' }] }
      }),
      { action: 'complete_checklist', addedSkills: ['long'] },
      NOW
    );
    expect(normalizeConfirmedCvProfile(next.profile)?.skills).toContain(LONGEST_ESCO);
  });

  it('adds ticked skills it does not already have, as listed only', () => {
    const next = applyScoreAnswer(
      state(),
      { action: 'complete_checklist', addedSkills: ['tf', 'k8'] },
      NOW
    );
    expect(next.checklistCompleted).toBe(true);
    expect(next.profile.skills).toEqual(['Kubernetes', 'Cooking', 'Terraform']);
    expect(next.read.skills.at(-1)).toEqual({
      userSkill: 'Terraform',
      matchedSkillId: 'tf',
      relatedToJob: true,
      shownInExperience: false
    });
    expect(recountScore(next, NOW).checklistCompleted).toBe(true);
  });

  it('adds no skills past the profile limit', () => {
    const full = state();
    full.profile = {
      ...full.profile,
      skills: Array.from({ length: CV_PROFILE_LIST_LIMITS.skills }, (_, i) => `S${i}`)
    };
    const next = applyScoreAnswer(full, { action: 'complete_checklist', addedSkills: ['tf'] }, NOW);
    expect(next.profile.skills).toHaveLength(CV_PROFILE_LIST_LIMITS.skills);
  });

  it('refuses a second checklist, or a skill not on it', () => {
    expect(() =>
      applyScoreAnswer(
        state({ checklistCompleted: true }),
        { action: 'complete_checklist', addedSkills: [] },
        NOW
      )
    ).toThrow(expect.objectContaining({ statusCode: 400 }));
    expect(() =>
      applyScoreAnswer(state(), { action: 'complete_checklist', addedSkills: ['zz'] }, NOW)
    ).toThrow(expect.objectContaining({ statusCode: 400 }));
  });

  it('records sections, role order and accepted words once each', () => {
    let next = applyScoreAnswer(state(), { action: 'not_relevant', section: 'projects' }, NOW);
    next = applyScoreAnswer(next, { action: 'not_relevant', section: 'projects' }, NOW);
    next = applyScoreAnswer(next, { action: 'keep_role_order' }, NOW);
    next = applyScoreAnswer(next, { action: 'accept_word', word: 'platfrom' }, NOW);
    next = applyScoreAnswer(next, { action: 'accept_word', word: 'platfrom' }, NOW);
    expect(next.answers).toEqual({
      notRelevantSections: ['projects'],
      keepRoleOrder: true,
      acceptedWords: ['platfrom']
    });
    expect(() => applyScoreAnswer(next, { action: 'accept_word', word: 'other' }, NOW)).toThrow(
      expect.objectContaining({ statusCode: 400 })
    );
  });
});
