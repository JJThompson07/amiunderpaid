// cspell:ignore Managment ETLing synergy
import { describe, expect, it } from 'vitest';
import type { ConfirmedCvProfile, ConfirmedRole } from '../cvConfirm';
import {
  allocatePoints,
  calculateCvScore,
  CV_SCORE_AREAS,
  CV_SCORE_REASON_CODES,
  CV_SCORE_WEIGHTS,
  cvScoreNextMonthStart,
  cvScoreUsageMonth,
  emptyCvScoreAnswers,
  fullCvScore,
  parseCvScoreAnswerRequest,
  quickQuestionsOf,
  rolesByRecency,
  rolesOutOfOrder,
  skillsRatio,
  summarizeCvScore,
  topFixesOf
} from '../cvScore';
import type {
  CvScoreArea,
  CvScoreHighlight,
  CvScoreInput,
  CvScoreReason,
  CvScoreResult,
  CvScoreSkillsBasis
} from '../cvScore';
import type { CvScoringReadData, CvScoringSkill } from '../cvScoreRead';
import { EXPERIENCE_BANDS } from '../experienceBand';

const NOW = new Date(Date.UTC(2026, 11, 21, 12));

const role = (overrides: Partial<ConfirmedRole> = {}): ConfirmedRole => ({
  title: 'Data Analyst',
  employer: 'Riverside Energy',
  start: '2022-03',
  end: 'present',
  partTime: false,
  responsibilities: ['Built dashboards for 40 managers'],
  achievements: ['Cut report time by 30%'],
  socCode: '2425',
  matchedRole: 'Data analysts',
  ...overrides
});

const profile = (overrides: Partial<ConfirmedCvProfile> = {}): ConfirmedCvProfile => ({
  summary: 'Data analyst who turns messy data into clear reports.',
  roles: [
    role(),
    role({
      title: 'Junior Data Analyst',
      start: '2019-06',
      end: '2022-02',
      responsibilities: ['Cleaned claims data for 200k policies'],
      achievements: []
    })
  ],
  careerBreaks: [],
  skills: ['SQL', 'Excel'],
  education: [
    {
      level: 'Degree',
      title: 'BSc Economics',
      institution: null,
      grade: null,
      endYear: '2019',
      status: 'completed'
    }
  ],
  certifications: [],
  projects: [],
  languages: [],
  ...overrides
});

const skill = (
  userSkill: string,
  matchedSkillId: string | null,
  shownInExperience = true,
  relatedToJob = true
): CvScoringSkill => ({ userSkill, matchedSkillId, relatedToJob, shownInExperience });

const readOf = (overrides: Partial<CvScoringReadData> = {}): CvScoringReadData => ({
  skills: [skill('SQL', 'core-sql'), skill('Excel', 'core-spreadsheets')],
  unquantifiedOutcomes: [],
  spellingGrammarFlags: [],
  ...overrides
});

const basisOf = (overrides: Partial<CvScoreSkillsBasis> = {}): CvScoreSkillsBasis => ({
  mode: 'soc_list',
  targetCoreCount: 2,
  groups: { 'core-sql': 'core', 'core-spreadsheets': 'core' },
  checklist: [],
  noJobGroup: false,
  ...overrides
});

const input = (overrides: Partial<CvScoreInput> = {}): CvScoreInput => ({
  profile: profile(),
  band: 'intermediate',
  read: readOf(),
  basis: basisOf(),
  answers: emptyCvScoreAnswers(),
  checklistCompleted: true,
  ...overrides
});

const score = (overrides: Partial<CvScoreInput> = {}): CvScoreResult =>
  calculateCvScore(input(overrides), NOW);

const area = (result: CvScoreResult, id: CvScoreArea['id']): CvScoreArea =>
  result.areas.find((item) => item.id === id)!;

const codes = (result: CvScoreResult, id: CvScoreArea['id']): string[] =>
  area(result, id).reasons.map((reason) => reason.code);

const reason = (result: CvScoreResult, code: string): CvScoreReason | undefined =>
  result.areas.flatMap((item) => item.reasons).find((item) => item.code === code);

/** Every area adds up: its score plus its reasons' points is its maximum. */
const expectReconciled = (result: CvScoreResult): void => {
  for (const item of result.areas) {
    expect(Number.isInteger(item.score)).toBe(true);
    expect(item.score).toBeGreaterThanOrEqual(0);
    const lost = item.reasons.reduce((acc, entry) => acc + entry.pointsLost, 0);
    expect(item.score + lost).toBe(item.maxScore);
    for (const entry of item.reasons) {
      expect(Number.isInteger(entry.pointsLost)).toBe(true);
      expect(CV_SCORE_REASON_CODES).toContain(entry.code);
    }
  }
  expect(result.total).toBe(result.areas.reduce((acc, item) => acc + item.score, 0));
};

describe('weights', () => {
  it('adds up to 100 for every band, with the agreed split', () => {
    for (const band of EXPERIENCE_BANDS) {
      const weights = CV_SCORE_WEIGHTS[band];
      expect(CV_SCORE_AREAS.reduce((acc, id) => acc + weights[id], 0)).toBe(100);
    }
    expect(Object.values(CV_SCORE_WEIGHTS.junior)).toEqual([20, 30, 20, 15, 15]);
    expect(Object.values(CV_SCORE_WEIGHTS.intermediate)).toEqual([30, 20, 20, 15, 15]);
    expect(Object.values(CV_SCORE_WEIGHTS.senior)).toEqual([30, 20, 20, 15, 15]);
    expect(Object.values(CV_SCORE_WEIGHTS.veteran)).toEqual([35, 15, 20, 15, 15]);
  });

  it.each(EXPERIENCE_BANDS)('scores a strong %s profile at full marks', (band) => {
    const result = score({
      band,
      profile: profile({
        projects: [
          {
            kind: 'project',
            title: 'Stock app',
            description: 'A stock tracker',
            start: null,
            end: null,
            hasLink: true
          }
        ]
      }),
      basis: basisOf({ targetCoreCount: 1 })
    });
    expectReconciled(result);
    expect(result.total).toBe(100);
    expect(result.band).toBe(band);
    expect(result.areas.map((item) => item.maxScore)).toEqual(
      CV_SCORE_AREAS.map((id) => CV_SCORE_WEIGHTS[band][id])
    );
    expect(result.topFixes).toEqual([]);
  });
});

describe('helpers', () => {
  it('shares whole points out exactly, largest remainder first', () => {
    expect(allocatePoints(5, [1, 1, 1])).toEqual([2, 2, 1]);
    expect(allocatePoints(10, [0.6, 0.3, 0.1])).toEqual([6, 3, 1]);
    expect(allocatePoints(0, [1, 2])).toEqual([0, 0]);
    expect(allocatePoints(3, [])).toEqual([]);
    expect(allocatePoints(3, [0, 0])).toEqual([3, 0]);
    expect(allocatePoints(4, [-1, 1])).toEqual([0, 4]);
  });

  it('gives the UTC month and the start of the next', () => {
    expect(cvScoreUsageMonth(NOW)).toBe('2026-12');
    expect(cvScoreNextMonthStart(NOW)).toBe('2027-01-01T00:00:00.000Z');
    expect(cvScoreUsageMonth(new Date(Date.UTC(2027, 0, 31, 23, 59)))).toBe('2027-01');
    expect(cvScoreUsageMonth()).toMatch(/^\d{4}-\d{2}$/);
    expect(cvScoreNextMonthStart()).toMatch(/-01T00:00:00.000Z$/);
  });

  it('keeps only the number of an older score', () => {
    const result = score();
    const summary = summarizeCvScore(result);
    expect(summary).toEqual({
      total: result.total,
      rulesVersion: result.rulesVersion,
      scoredAt: result.scoredAt
    });
    expect(fullCvScore(result)).toBe(result);
    expect(fullCvScore(summary)).toBeNull();
    expect(fullCvScore(null)).toBeNull();
    expect(summarizeCvScore(summary)).toEqual(summary);
  });

  it('orders roles newest first, undated last', () => {
    const roles = profile({
      roles: [
        role({ title: 'A', start: '2015', end: '2016' }),
        role({ title: 'B', start: null, end: null }),
        role({ title: 'C', start: '2020', end: 'present' }),
        role({ title: 'D', start: '2018', end: 'present' })
      ]
    });
    expect(rolesByRecency(roles, NOW)).toEqual([2, 3, 0, 1]);
  });
});

describe('Achievements', () => {
  it('gives full credit for numbers, %, £ in achievements or responsibilities', () => {
    const result = score({
      profile: profile({
        roles: [
          role({ achievements: [], responsibilities: ['Managed a £2m budget'] }),
          role({
            start: '2018',
            end: '2021',
            achievements: ['Grew sales 12%'],
            responsibilities: []
          })
        ]
      })
    });
    expect(area(result, 'achievements')).toMatchObject({ score: 30, reasons: [] });
  });

  it('gives a bit less for a clear outcome without a number, and nothing for no results', () => {
    const roles = [
      role({ achievements: ['Cut waiting times'], responsibilities: [] }),
      role({ start: '2018', end: '2021', achievements: [], responsibilities: ['Ran the rota'] })
    ];
    const flagged = score({
      profile: profile({ roles }),
      read: readOf({
        unquantifiedOutcomes: [{ roleIndex: 0, source: 'achievement', lineIndex: 0 }]
      })
    });
    expectReconciled(flagged);
    // (0.75 + 0) / 2 of 30
    expect(area(flagged, 'achievements').score).toBe(11);
    expect(codes(flagged, 'achievements')).toEqual([
      'achievements_role_no_numbers',
      'achievements_role_no_results'
    ]);
    expect(area(flagged, 'achievements').reasons[0]!.params).toEqual({
      role: 'Data Analyst',
      roleIndex: 0
    });
  });

  it('weights the latest three roles most; an old role without numbers barely matters', () => {
    const recent = (year: number): ConfirmedRole =>
      role({ start: String(year), end: String(year + 1) });
    const roles = [
      recent(2024),
      recent(2022),
      recent(2020),
      role({
        title: 'Old',
        start: '2010',
        end: '2011',
        achievements: [],
        responsibilities: ['Did']
      })
    ];
    const result = score({ profile: profile({ roles }) });
    expectReconciled(result);
    // 3 / 3.2 of 30 = 28.1
    expect(area(result, 'achievements').score).toBe(28);
    expect(area(result, 'achievements').reasons).toEqual([
      expect.objectContaining({
        code: 'achievements_role_no_results',
        pointsLost: 2,
        params: { role: 'Old', roleIndex: 3 }
      })
    ]);
  });

  it('loses every point with no roles at all', () => {
    const result = score({ profile: profile({ roles: [] }), band: 'veteran' });
    expect(area(result, 'achievements')).toMatchObject({ score: 0, maxScore: 35 });
    expect(codes(result, 'achievements')).toEqual(['achievements_no_roles']);
  });
});

describe('Completeness', () => {
  const bare = profile({ summary: null, skills: [], education: [], projects: [] });
  const bareRoles = [role({ responsibilities: [], achievements: [] })];

  it('expects education and a project from a junior', () => {
    const result = score({ band: 'junior', profile: { ...bare, roles: bareRoles } });
    expectReconciled(result);
    expect(area(result, 'completeness').score).toBe(0);
    expect(codes(result, 'completeness')).toEqual([
      'completeness_missing_summary',
      'completeness_missing_role_lines',
      'completeness_missing_skills',
      'completeness_missing_education',
      'completeness_missing_projects'
    ]);
    expect(area(result, 'completeness').reasons.map((item) => item.pointsLost)).toEqual([
      6, 6, 6, 6, 6
    ]);
    expect(reason(result, 'completeness_missing_education')).toMatchObject({
      action: 'missing_section',
      params: { section: 'education' }
    });
  });

  it('expects education but no project from intermediate and senior', () => {
    for (const band of ['intermediate', 'senior'] as const) {
      const result = score({ band, profile: profile({ education: [] }) });
      expect(codes(result, 'completeness')).toEqual(['completeness_missing_education']);
      expect(area(result, 'completeness').score).toBe(15);
    }
  });

  it('never expects education from a veteran, or certifications and languages from anyone', () => {
    const result = score({ band: 'veteran', profile: profile({ education: [] }) });
    expect(area(result, 'completeness')).toMatchObject({ score: 15, reasons: [] });
  });

  it('loses nothing for a section marked "No, not relevant"', () => {
    const result = score({
      band: 'junior',
      profile: profile({ education: [], projects: [] }),
      answers: { ...emptyCvScoreAnswers(), notRelevantSections: ['education', 'projects'] }
    });
    expect(area(result, 'completeness')).toMatchObject({ score: 30, reasons: [] });
  });
});

describe('Skills', () => {
  it('follows the curve: the core count meets expectations, 1.5 times is full marks', () => {
    expect(skillsRatio(0, 6)).toBe(0);
    expect(skillsRatio(6, 6)).toBeCloseTo(0.65);
    expect(skillsRatio(9, 6)).toBe(1);
    expect(skillsRatio(20, 6)).toBe(1);
    expect(skillsRatio(3, 0)).toBe(1);
    expect(skillsRatio(0, 0)).toBe(0);
  });

  it('scores the worked example in the feature doc at 17 of 20 (7.75 against 6 core)', () => {
    const read = readOf({
      skills: [
        skill('SQL', 'c1'),
        skill('Python', 'c2'),
        skill('Power BI', 'c3'),
        skill('Statistics', 'c4'),
        skill('Excel', 'd1'),
        skill('Tableau', 'd2'),
        skill('Stakeholders', null),
        skill('Reporting', 'n1'),
        skill('R', 'd3', false),
        skill('Looker', null, false)
      ]
    });
    const basis = basisOf({
      targetCoreCount: 6,
      groups: {
        c1: 'core',
        c2: 'core',
        c3: 'core',
        c4: 'core',
        d1: 'desirable',
        d2: 'desirable',
        d3: 'desirable',
        n1: 'neighbour'
      },
      checklist: [
        { id: 'c5', label: 'data mining', group: 'core' },
        { id: 'c6', label: 'data models', group: 'core' }
      ]
    });
    expect(skillsRatio(7.75, 6)).toBeCloseTo(0.854, 3);
    const result = score({ read, basis });
    expectReconciled(result);
    expect(area(result, 'skills').score).toBe(17);
    expect(area(result, 'skills').reasons).toEqual([
      {
        id: 'skills:listed',
        code: 'skills_listed_only',
        // shown in roles, R and Looker would make 8.5: 94% = 19
        pointsLost: 2,
        params: { skills: 'R, Looker', count: 2 }
      },
      {
        id: 'skills:below',
        code: 'skills_below_expectations',
        pointsLost: 1,
        params: { skills: 'data mining, data models' }
      }
    ]);
    expect(result.strongestSkills).toEqual(['SQL', 'Python', 'Power BI']);
  });

  it('adds nothing for an unrelated skill and never takes points away', () => {
    const extra = readOf({
      skills: [...readOf().skills, skill('Juggling', null, true, false)]
    });
    expect(area(score({ read: extra }), 'skills').score).toBe(area(score(), 'skills').score);
  });

  it('counts one job skill once when two of the user skills mean it', () => {
    const read = readOf({
      skills: [skill('Excel', 'c1', false), skill('Spreadsheets', 'c1', true)]
    });
    const result = score({ read, basis: basisOf({ targetCoreCount: 1, groups: { c1: 'core' } }) });
    // 1 shown core skill against 1: 65%
    expect(area(result, 'skills').score).toBe(13);
    expect(result.strongestSkills).toEqual(['Spreadsheets']);
  });

  it('gives a tip, not points, for missing core skills when the score is full', () => {
    const result = score({
      basis: basisOf({
        targetCoreCount: 1,
        checklist: [{ id: 'c9', label: 'data mining', group: 'core' }]
      })
    });
    expect(area(result, 'skills').score).toBe(20);
    expect(area(result, 'skills').reasons).toEqual([
      expect.objectContaining({ code: 'skills_missing_core', pointsLost: 0 })
    ]);
  });

  it('rates skills generally against the median when the job has no usable list', () => {
    const read = readOf({
      skills: [skill('SQL', null), skill('Excel', null), skill('Cooking', null, true, false)]
    });
    const result = score({
      read,
      basis: basisOf({ mode: 'general', targetCoreCount: 2, groups: {}, noJobGroup: true })
    });
    expectReconciled(result);
    expect(result.skillsRatingMode).toBe('general');
    // 2 × 0.75 = 1.5 against 2: 48.75% of 20
    expect(area(result, 'skills').score).toBe(10);
    expect(reason(result, 'skills_pick_job_group')).toMatchObject({
      pointsLost: 0,
      action: 'pick_job_group'
    });
  });

  it('ignores a matched id in general mode and counts it as related', () => {
    const result = score({
      read: readOf({ skills: [skill('SQL', 'core-sql')] }),
      basis: basisOf({ mode: 'general', targetCoreCount: 1, groups: { 'core-sql': 'core' } })
    });
    // 0.75 against 1: 48.75%
    expect(area(result, 'skills').score).toBe(10);
  });

  it('counts a ticked checklist skill as listed only, at half', () => {
    const read = readOf({ skills: [skill('SQL', 'core-sql', false)] });
    const result = score({ read, basis: basisOf({ targetCoreCount: 1 }) });
    // 0.5 against 1: 32.5% of 20
    expect(area(result, 'skills').score).toBe(7);
    expect(reason(result, 'skills_listed_only')!.pointsLost).toBe(6);
  });
});

describe('Timeline', () => {
  it('costs points for an unexplained gap over 6 months, and a career break clears it', () => {
    const roles = [
      role({ start: '2023-01', end: 'present' }),
      role({ start: '2020-01', end: '2022-03' })
    ];
    const gapped = score({ profile: profile({ roles }) });
    expectReconciled(gapped);
    expect(area(gapped, 'timeline').score).toBe(12);
    expect(reason(gapped, 'timeline_gap')).toMatchObject({
      pointsLost: 3,
      params: { from: '2022-04', to: '2022-12', months: 9 }
    });
    const explained = score({
      profile: profile({ roles, careerBreaks: [{ start: '2022-04', end: '2022-12' }] })
    });
    expect(area(explained, 'timeline')).toMatchObject({ score: 15, reasons: [] });
  });

  it('allows a gap of 6 months or less', () => {
    const roles = [
      role({ start: '2022-09', end: 'present' }),
      role({ start: '2020-01', end: '2022-02' })
    ];
    expect(area(score({ profile: profile({ roles }) }), 'timeline').score).toBe(15);
  });

  it('counts a gap running up to today, and an open career break clears it', () => {
    const roles = [role({ start: '2020-01', end: '2025-12' })];
    const result = score({ profile: profile({ roles }) });
    expect(reason(result, 'timeline_gap_to_today')).toMatchObject({
      pointsLost: 3,
      params: { from: '2026-01', to: '2026-12', months: 12 }
    });
    const onBreak = score({
      profile: profile({ roles, careerBreaks: [{ start: '2026-01', end: null }] })
    });
    expect(area(onBreak, 'timeline').score).toBe(15);
  });

  it('costs points for a role with no dates, without guessing gaps around it', () => {
    const roles = [
      role({ start: '2024-01', end: 'present' }),
      role({ title: 'Barista', start: null, end: null }),
      role({ start: '2018-01', end: '2023-12' })
    ];
    const result = score({ profile: profile({ roles }) });
    expectReconciled(result);
    expect(codes(result, 'timeline')).toEqual(['timeline_missing_dates']);
    expect(reason(result, 'timeline_missing_dates')).toMatchObject({
      pointsLost: 2,
      params: { role: 'Barista', roleIndex: 1 }
    });
  });

  it('takes 3 of 15 points for roles not newest first, unless the user keeps their order', () => {
    const roles = [
      role({ start: '2018-01', end: '2021-12' }),
      role({ start: '2022-01', end: 'present' })
    ];
    const result = score({ profile: profile({ roles }) });
    expect(area(result, 'timeline').score).toBe(12);
    expect(reason(result, 'timeline_out_of_order')).toMatchObject({
      pointsLost: 3,
      action: 'role_order'
    });
    const kept = score({
      profile: profile({ roles }),
      answers: { ...emptyCvScoreAnswers(), keepRoleOrder: true }
    });
    expect(area(kept, 'timeline').score).toBe(15);
  });

  it('never counts overlapping roles as out of order or as a cost', () => {
    const roles = [
      role({ title: 'Freelance', start: '2019-01', end: '2023-06', partTime: true }),
      role({ start: '2020-01', end: 'present' })
    ];
    expect(rolesOutOfOrder(profile({ roles }), NOW)).toBe(false);
    expect(area(score({ profile: profile({ roles }) }), 'timeline')).toMatchObject({
      score: 15,
      reasons: []
    });
  });

  it('gives a tip when two full-time roles overlap by more than 3 months', () => {
    const roles = [
      role({ title: 'Analyst', start: '2022-01', end: 'present' }),
      role({ title: 'Clerk', start: '2019-01', end: '2022-05' })
    ];
    const result = score({ profile: profile({ roles }) });
    expect(area(result, 'timeline').score).toBe(15);
    expect(area(result, 'timeline').reasons).toEqual([
      expect.objectContaining({
        code: 'timeline_fulltime_overlap',
        pointsLost: 0,
        params: { roleA: 'Analyst', roleB: 'Clerk' }
      })
    ]);
    const short = [
      role({ start: '2022-01', end: 'present' }),
      role({ start: '2019-01', end: '2022-03' })
    ];
    expect(area(score({ profile: profile({ roles: short }) }), 'timeline').reasons).toEqual([]);
  });

  it('never loses more than the area holds', () => {
    const undated = Array.from({ length: 9 }, (_, index) =>
      role({ title: `Role ${index}`, start: null, end: null })
    );
    const result = score({ profile: profile({ roles: undated }) });
    expectReconciled(result);
    expect(area(result, 'timeline').score).toBe(0);
  });

  it('has nothing to say about a profile with no dated roles', () => {
    const result = score({ profile: profile({ roles: [] }) });
    expect(area(result, 'timeline')).toMatchObject({ score: 15, reasons: [] });
  });
});

describe('Readability', () => {
  const flag = (
    flaggedText: string,
    kind: 'spelling' | 'grammar' = 'spelling'
  ): CvScoringReadData['spellingGrammarFlags'][number] => ({
    location: 'role_responsibility' as const,
    itemIndex: 0,
    lineIndex: 0,
    flaggedText,
    suggestion: 'fixed',
    kind
  });

  it('costs 1 point a mistake, up to 4, each with its fix', () => {
    const read = readOf({
      spellingGrammarFlags: ['a', 'b', 'c', 'd', 'e'].map((text) => flag(text))
    });
    const result = score({ read });
    expectReconciled(result);
    expect(area(result, 'readability').score).toBe(11);
    const flags = area(result, 'readability').reasons.filter(
      (item) => item.action === 'spelling_flag'
    );
    expect(flags.map((item) => item.pointsLost)).toEqual([1, 1, 1, 1, 0]);
    expect(flags[0]).toMatchObject({
      code: 'readability_spelling',
      params: { text: 'a', suggestion: 'fixed', where: 'role', item: 'Data Analyst', word: 'a' }
    });
  });

  it('gives the point back for a word marked "This is correct", and counts a repeat once', () => {
    const read = readOf({
      spellingGrammarFlags: [flag('Managment'), flag('ETLing', 'grammar'), flag('managment')]
    });
    expect(area(score({ read }), 'readability').score).toBe(13);
    const accepted = score({
      read,
      answers: { ...emptyCvScoreAnswers(), acceptedWords: ['etling'] }
    });
    expect(area(accepted, 'readability').score).toBe(14);
    expect(reason(accepted, 'readability_grammar')).toBeUndefined();
  });

  it('names where a flag is: the summary or a project', () => {
    const read = readOf({
      spellingGrammarFlags: [
        { ...flag('turns'), location: 'summary', lineIndex: null },
        { ...flag('Stock'), location: 'project_title', lineIndex: null }
      ]
    });
    const result = score({
      read,
      profile: profile({
        projects: [
          {
            kind: 'project',
            title: 'Stock',
            description: null,
            start: null,
            end: null,
            hasLink: true
          }
        ]
      })
    });
    expect(area(result, 'readability').reasons.map((item) => item.params.where)).toEqual([
      'summary',
      'project'
    ]);
    expect(area(result, 'readability').reasons[1]!.params.item).toBe('Stock');
  });

  it('scores clear prose and bullets the same', () => {
    const bullets = profile({
      roles: [
        role({
          responsibilities: [
            'Built dashboards for 40 managers.',
            'Cleaned data for 200k policies.',
            'Trained 5 new starters.'
          ],
          achievements: []
        })
      ]
    });
    const prose = profile({
      roles: [
        role({
          responsibilities: [
            'Built dashboards for 40 managers. Cleaned data for 200k policies. Trained 5 new starters.'
          ],
          achievements: []
        })
      ]
    });
    expect(area(score({ profile: prose }), 'readability')).toEqual(
      area(score({ profile: bullets }), 'readability')
    );
  });

  it('costs points for very long sentences, up to 3', () => {
    const long = Array.from({ length: 31 }, () => 'word').join(' ');
    const result = score({
      profile: profile({ roles: [role({ responsibilities: [long, long, long, long] })] })
    });
    expect(reason(result, 'readability_long_sentences')).toMatchObject({
      pointsLost: 3,
      params: { count: 4, words: 30 }
    });
  });

  it('costs points for a very long summary and a clearly excessive length', () => {
    const many = (count: number): string => Array.from({ length: count }, () => 'data.').join(' ');
    const result = score({
      profile: profile({
        summary: many(130),
        roles: [role({ responsibilities: Array.from({ length: 25 }, () => many(60)) })]
      })
    });
    expectReconciled(result);
    expect(reason(result, 'readability_long_summary')).toMatchObject({ pointsLost: 2 });
    expect(reason(result, 'readability_too_long')).toMatchObject({ pointsLost: 2 });
  });

  it('costs points for three or more filler phrases; one or two is a tip', () => {
    const few = score({ profile: profile({ summary: 'A hard-working team player.' }) });
    expect(reason(few, 'readability_filler_words')).toMatchObject({
      pointsLost: 0,
      params: { words: 'team player, hard working' }
    });
    const many = score({
      profile: profile({ summary: 'A hard working, passionate team player with synergy.' })
    });
    expect(reason(many, 'readability_filler_words')!.pointsLost).toBe(2);
    expect(reason(score(), 'readability_filler_words')).toBeUndefined();
  });

  it('costs a point for mixing first person and for mixing tenses', () => {
    const result = score({
      profile: profile({
        roles: [
          role({
            responsibilities: [
              'I managed the payroll',
              'I trained staff',
              'Managing the rota',
              'Leading audits'
            ],
            achievements: ['Delivered savings', 'Created reports']
          })
        ]
      })
    });
    expect(reason(result, 'readability_mixed_person')!.pointsLost).toBe(1);
    expect(reason(result, 'readability_mixed_tense')!.pointsLost).toBe(1);
  });

  it('never reads "i.e." or "Phase i" as first person', () => {
    const result = score({
      profile: profile({
        roles: [
          role({
            responsibilities: [
              'Ran tests, i.e. regression',
              'Led Phase i rollout',
              'Managed the rota',
              'Led audits'
            ]
          })
        ]
      })
    });
    expect(reason(result, 'readability_mixed_person')).toBeUndefined();
  });

  it('gives a link tip, never points, for a project without a link', () => {
    const result = score({
      profile: profile({
        projects: [
          {
            kind: 'project',
            title: 'App',
            description: null,
            start: null,
            end: null,
            hasLink: false
          },
          {
            kind: 'volunteering',
            title: 'Food bank',
            description: null,
            start: null,
            end: null,
            hasLink: false
          },
          {
            kind: 'project',
            title: 'Site',
            description: null,
            start: null,
            end: null,
            hasLink: true
          }
        ]
      })
    });
    expect(area(result, 'readability').score).toBe(15);
    expect(area(result, 'readability').reasons).toEqual([
      {
        id: 'readability:link:0',
        code: 'readability_project_link',
        pointsLost: 0,
        params: { project: 'App' }
      }
    ]);
  });
});

describe('calculateCvScore', () => {
  it('ranks the three best fixes by points lost, area order breaking a tie', () => {
    const result = score({
      basis: basisOf({ targetCoreCount: 1 }),
      profile: profile({
        summary: null,
        education: [],
        roles: [
          role({ start: '2018-01', end: '2021-12' }),
          role({ start: '2022-01', end: 'present' })
        ]
      })
    });
    expectReconciled(result);
    expect(result.topFixes).toEqual([
      'completeness:summary',
      'completeness:education',
      'timeline:order'
    ]);
    expect(topFixesOf([])).toEqual([]);
  });

  it('is deterministic, keeps a given scoredAt and tags the rules version', () => {
    const first = score({ scoredAt: '2026-12-01T00:00:00.000Z', checklistCompleted: false });
    expect(score({ scoredAt: '2026-12-01T00:00:00.000Z', checklistCompleted: false })).toEqual(
      first
    );
    expect(first).toMatchObject({
      rulesVersion: 1,
      scoredAt: '2026-12-01T00:00:00.000Z',
      checklistCompleted: false
    });
    expect(score().scoredAt).toBe(NOW.toISOString());
    expect(calculateCvScore(input()).scoredAt).toMatch(/Z$/);
  });
});

describe('quickQuestionsOf', () => {
  const reason = (
    id: string,
    pointsLost: number,
    action?: CvScoreReason['action']
  ): CvScoreReason => ({
    id,
    code: 'readability_spelling',
    pointsLost,
    params: {},
    ...(action ? { action } : {})
  });
  const withAreas = (areas: CvScoreArea[]): CvScoreResult => ({
    total: 50,
    rulesVersion: 1,
    scoredAt: '2026-12-01T00:00:00.000Z',
    band: 'senior',
    strongestSkills: [],
    skillsRatingMode: 'soc_list',
    checklistCompleted: true,
    topFixes: [],
    areas
  });
  const area = (id: CvScoreArea['id'], reasons: CvScoreReason[]): CvScoreArea => ({
    id,
    maxScore: 20,
    score: 10,
    reasons
  });

  it('has none without a full score', () => {
    expect(quickQuestionsOf(null)).toEqual([]);
    expect(quickQuestionsOf(undefined)).toEqual([]);
    expect(
      quickQuestionsOf({ total: 60, rulesVersion: 1, scoredAt: '2026-12-01T00:00:00.000Z' })
    ).toEqual([]);
    expect(quickQuestionsOf(withAreas([area('timeline', [reason('timeline:gap:0', 3)])]))).toEqual(
      []
    );
  });

  it('keeps only in-place answers, most points first and area order breaking a tie', () => {
    const spelling = reason('readability:spelling:0', 1, 'spelling_flag');
    const education = reason('completeness:education', 4, 'missing_section');
    const order = reason('timeline:order', 3, 'role_order');
    const projects = reason('completeness:projects', 0, 'missing_section');
    const questions = quickQuestionsOf(
      withAreas([
        area('completeness', [projects, education, reason('completeness:summary', 5)]),
        area('skills', [reason('skills:job-group', 0, 'pick_job_group')]),
        area('timeline', [order]),
        area('readability', [spelling, reason('readability:spelling:1', 1, 'spelling_flag')])
      ])
    );
    expect(questions.map((question) => question.id)).toEqual([
      'completeness:education',
      'timeline:order',
      'readability:spelling:0',
      'readability:spelling:1',
      'completeness:projects'
    ]);
    expect(questions[0]).toEqual({
      id: 'completeness:education',
      area: 'completeness',
      reason: education,
      action: 'missing_section'
    });
  });
});

describe('parseCvScoreAnswerRequest', () => {
  it('reads each answer the page can send', () => {
    expect(
      parseCvScoreAnswerRequest({ action: 'complete_checklist', addedSkills: ['a1', 'a1', 'b_2'] })
    ).toEqual({ action: 'complete_checklist', addedSkills: ['a1', 'b_2'] });
    expect(parseCvScoreAnswerRequest({ action: 'complete_checklist', addedSkills: [] })).toEqual({
      action: 'complete_checklist',
      addedSkills: []
    });
    expect(parseCvScoreAnswerRequest({ action: 'not_relevant', section: 'projects' })).toEqual({
      action: 'not_relevant',
      section: 'projects'
    });
    expect(parseCvScoreAnswerRequest({ action: 'sort_newest_first' })).toEqual({
      action: 'sort_newest_first'
    });
    expect(parseCvScoreAnswerRequest({ action: 'keep_role_order', extra: 1 })).toEqual({
      action: 'keep_role_order'
    });
    expect(parseCvScoreAnswerRequest({ action: 'accept_word', word: '  ETLing ' })).toEqual({
      action: 'accept_word',
      word: 'etling'
    });
  });

  it.each([
    ['not an object', 'x'],
    ['a list', []],
    ['null', null],
    ['an unknown action', { action: 'delete' }],
    ['skills that are not a list', { action: 'complete_checklist', addedSkills: 'a' }],
    ['a skill id with a slash', { action: 'complete_checklist', addedSkills: ['a/b'] }],
    [
      'too many skills',
      { action: 'complete_checklist', addedSkills: Array.from({ length: 13 }, (_, i) => `s${i}`) }
    ],
    ['an unknown section', { action: 'not_relevant', section: 'skills' }],
    ['an empty word', { action: 'accept_word', word: '  ' }],
    ['a word that is not text', { action: 'accept_word', word: 3 }],
    ['a word that is too long', { action: 'accept_word', word: 'x'.repeat(121) }]
  ])('rejects %s', (_label, value) => {
    expect(parseCvScoreAnswerRequest(value)).toBeNull();
  });
});

describe('highlights (openspec report-framework)', () => {
  const highlights = (result: CvScoreResult, id: CvScoreArea['id']): string[] =>
    (area(result, id).highlights ?? []).map((item) => item.code);
  const highlight = (result: CvScoreResult, code: string): CvScoreHighlight | undefined =>
    result.areas.flatMap((item) => item.highlights ?? []).find((item) => item.code === code);

  it('says what earned points in every area of a strong profile', () => {
    const result = score();
    expect(highlights(result, 'achievements')).toEqual([
      'achievements_quantified_roles',
      'achievements_latest_role_result'
    ]);
    expect(highlight(result, 'achievements_quantified_roles')!.params).toEqual({
      count: 2,
      total: 2
    });
    expect(highlight(result, 'achievements_latest_role_result')!.params).toEqual({
      role: 'Data Analyst'
    });
    expect(highlights(result, 'completeness')).toEqual(['completeness_all_present']);
    expect(highlights(result, 'skills')).toEqual(['skills_matched', 'skills_shown']);
    expect(highlight(result, 'skills_matched')!.params).toEqual({ count: 2, target: 2 });
    expect(highlight(result, 'skills_shown')!.params).toEqual({ skills: 'SQL, Excel', count: 2 });
    expect(highlights(result, 'timeline')).toEqual([
      'timeline_newest_first',
      'timeline_all_dated',
      'timeline_no_gaps'
    ]);
    expect(highlights(result, 'readability')).toEqual([
      'readability_no_mistakes',
      'readability_clear_sentences',
      'readability_plain_words',
      'readability_consistent'
    ]);
  });

  it('counts named outcomes and leaves out the latest-role line when it has no number', () => {
    const result = score({
      profile: profile({
        roles: [
          role({ responsibilities: ['Ran the team'], achievements: ['Improved quality'] }),
          role({ title: 'Junior', start: '2019-06', end: '2022-02' })
        ]
      }),
      read: readOf({
        unquantifiedOutcomes: [{ roleIndex: 0, source: 'achievement', lineIndex: 0 }]
      })
    });
    expect(highlights(result, 'achievements')).toEqual([
      'achievements_quantified_roles',
      'achievements_outcomes_named'
    ]);
    expect(highlight(result, 'achievements_outcomes_named')!.params).toEqual({ count: 1 });
  });

  it('gives a profile with one role its own line rather than "1 of your 1 roles"', () => {
    const result = score({ profile: profile({ roles: [role()] }) });
    expect(highlights(result, 'achievements')).toContain('achievements_quantified_only_role');
    expect(highlights(result, 'achievements')).not.toContain('achievements_quantified_roles');
    expect(highlight(result, 'achievements_quantified_only_role')!.params).toEqual({});
  });

  it('has nothing to praise with no roles, and counts present sections when some are missing', () => {
    const result = score({ profile: profile({ roles: [], summary: null, education: [] }) });
    expect(highlights(result, 'achievements')).toEqual([]);
    expect(highlight(result, 'completeness_some_present')!.params).toEqual({
      count: 1,
      total: 4
    });
    expect(highlights(result, 'timeline')).toEqual([]);
    const empty = score({
      profile: profile({ roles: [], summary: null, education: [], skills: [] }),
      read: readOf({ skills: [] })
    });
    expect(highlights(empty, 'completeness')).toEqual([]);
    expect(highlights(empty, 'skills')).toEqual([]);
    expect(highlights(empty, 'readability')).toEqual([]);
  });

  it('rates skills as related in general mode, and leaves out shown skills when none are', () => {
    const result = score({
      basis: basisOf({ mode: 'general', groups: {} }),
      read: readOf({ skills: [skill('SQL', null, false)] })
    });
    expect(highlights(result, 'skills')).toEqual(['skills_related']);
    expect(highlight(result, 'skills_related')!.params).toEqual({ count: 1 });
  });

  it('drops the timeline lines that a lost point contradicts', () => {
    const result = score({
      profile: profile({
        roles: [
          role({ title: 'Old', start: '2015-01', end: '2016-01' }),
          role({ title: 'New', start: '2022-03', end: 'present' }),
          role({ title: 'Undated', start: null, end: null })
        ]
      })
    });
    expect(highlights(result, 'timeline')).toEqual([]);
  });

  it('drops the readability lines a reason contradicts, tips included', () => {
    const long = Array.from({ length: 35 }, () => 'word').join(' ');
    const result = score({
      profile: profile({
        summary: `${long}. I am a hard-working team player.`,
        roles: [
          role({
            responsibilities: ['I built dashboards for 40 managers', 'I ran 3 reviews'],
            achievements: ['Cut report time by 30%', 'Grew sales 10%']
          })
        ]
      }),
      read: readOf({
        spellingGrammarFlags: [
          {
            kind: 'spelling',
            flaggedText: 'Managment',
            suggestion: 'Management',
            location: 'summary',
            itemIndex: 0,
            lineIndex: null
          }
        ]
      })
    });
    expect(highlights(result, 'readability')).toEqual([]);
  });

  it('keeps the counts out of the comparison with anyone else', () => {
    const params = score().areas.flatMap((item) =>
      (item.highlights ?? []).flatMap((entry) => Object.keys(entry.params))
    );
    expect(params.every((key) => !/average|median|others|percentile/i.test(key))).toBe(true);
  });
});
