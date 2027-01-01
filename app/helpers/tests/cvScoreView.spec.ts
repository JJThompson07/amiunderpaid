// cspell:ignore finanse
import { describe, expect, it } from 'vitest';
import type { CvScoreMeta, CvVersion } from '../../../shared/utils/cvConfirm';
import type { CvScoreReason, CvScoreResult, CvScoreSummary } from '../../../shared/utils/cvScore';
import type { SavedCv } from '../../../shared/utils/cvUpload';
import {
  areaReasons,
  bestFixes,
  dashboardScore,
  fixPoints,
  quickQuestionPrompt,
  reasonMessages,
  ringOffset,
  savedCvScoreLink,
  scoreDelta,
  scoredJob,
  scoredSavesLeft,
  scoreHistory,
  scorePageView,
  type Translate
} from '../cvScoreView';

const reason = (overrides: Partial<CvScoreReason> = {}): CvScoreReason => ({
  id: 'r1',
  code: 'timeline_out_of_order',
  pointsLost: 3,
  params: {},
  ...overrides
});

const result = (overrides: Partial<CvScoreResult> = {}): CvScoreResult => ({
  total: 79,
  rulesVersion: 1,
  scoredAt: '2026-12-21T09:00:00.000Z',
  band: 'intermediate',
  strongestSkills: ['SQL'],
  skillsRatingMode: 'soc_list',
  checklistCompleted: true,
  topFixes: ['b', 'missing', 'a'],
  areas: [
    {
      id: 'timeline',
      maxScore: 15,
      score: 12,
      reasons: [reason({ id: 'a', pointsLost: 0 }), reason({ id: 'b', pointsLost: 3 })]
    },
    { id: 'skills', maxScore: 20, score: 18, reasons: [reason({ id: 'c', pointsLost: 2 })] }
  ],
  ...overrides
});

const version = (n: number, overrides: Partial<CvVersion> = {}): CvVersion =>
  ({
    version: n,
    createdAt: `2026-12-${10 + n}T00:00:00.000Z`,
    score: null,
    scoreStatus: null,
    profile: {
      roles: [
        { socCode: '3131', matchedRole: 'IT technicians' },
        { socCode: '2134', matchedRole: 'Programmers' }
      ]
    },
    experience: { currentSoc: '2134' },
    ...overrides
  }) as unknown as CvVersion;

const meta = (overrides: Partial<CvScoreMeta> = {}): CvScoreMeta => ({
  scoreUsage: { used: 1, limit: 20, resetsAt: '2027-01-01T00:00:00.000Z' },
  checklistCandidates: [],
  rulesUpdated: false,
  autoScoreDue: false,
  aiConsentGiven: true,
  ...overrides
});

const t: Translate = (key, named, plural) =>
  `${key}${named ? JSON.stringify(named) : ''}${plural === undefined ? '' : `#${plural}`}`;

describe('scorePageView', () => {
  it('shows the scored latest version, answerable', () => {
    const latest = version(2, { score: result(), scoreStatus: 'scored' });
    expect(scorePageView([latest, version(1)], meta())).toMatchObject({
      latest,
      shown: latest,
      banner: null,
      needsConsent: false,
      showChecklist: false,
      answerable: true
    });
  });

  it('puts the checklist first while it is open and has skills', () => {
    const latest = version(1, {
      score: result({ checklistCompleted: false }),
      scoreStatus: 'scored'
    });
    const candidates = [{ id: 's', label: 'Python', group: 'core' as const }];
    expect(scorePageView([latest], meta({ checklistCandidates: candidates })).showChecklist).toBe(
      true
    );
    expect(scorePageView([latest], meta()).showChecklist).toBe(false);
    expect(scorePageView([latest], null).showChecklist).toBe(false);
  });

  it('shows the last full score, not answerable, under a cap or outage banner', () => {
    const older = version(1, { score: result(), scoreStatus: 'scored' });
    const capped = scorePageView([version(2, { scoreStatus: 'cap_reached' }), older], meta());
    expect(capped).toMatchObject({ shown: older, banner: 'cap', answerable: false });
    const down = scorePageView([version(2, { scoreStatus: 'ai_unavailable' }), older], meta());
    expect(down.banner).toBe('down');
  });

  it('says so after a rules update, only on an answerable score', () => {
    const latest = version(1, { score: result(), scoreStatus: 'scored' });
    expect(scorePageView([latest], meta({ rulesUpdated: true })).banner).toBe('rules');
    expect(
      scorePageView([version(1, { scoreStatus: 'consent_required' })], meta({ rulesUpdated: true }))
    ).toMatchObject({ banner: null, needsConsent: true, shown: null, score: null });
  });

  it('shows nothing with no versions', () => {
    expect(scorePageView([], null)).toMatchObject({
      latest: null,
      shown: null,
      banner: null,
      answerable: false
    });
  });
});

describe('scoredJob', () => {
  it("names the current line's matched group, or nothing", () => {
    expect(scoredJob(version(1))).toBe('Programmers');
    expect(scoredJob(version(1, { experience: { currentSoc: null } as never }))).toBeNull();
    expect(scoredJob(version(1, { experience: { currentSoc: '9999' } as never }))).toBeNull();
  });
});

describe('reasonMessages', () => {
  it('reads a plain reason', () => {
    expect(reasonMessages(reason(), t)).toEqual({
      text: 'account.cv-score.reasons.timeline_out_of_order.text{}',
      tip: 'account.cv-score.reasons.timeline_out_of_order.tip{}'
    });
  });

  it('names where a spelling or grammar flag is', () => {
    const inRole = reasonMessages(
      reason({
        code: 'readability_spelling',
        params: { where: 'role', item: 'Analyst', text: 'teh' }
      }),
      t
    );
    expect(inRole.text).toContain('"where":"Analyst"');
    const inSummary = reasonMessages(
      reason({ code: 'readability_grammar', params: { where: 'summary', item: '', text: 'x' } }),
      t
    );
    expect(inSummary.text).toContain('"where":"account.cv-score.where.summary"');
    const noItem = reasonMessages(
      reason({ code: 'readability_spelling', params: { where: 'project', text: 'x' } }),
      t
    );
    expect(noItem.text).toContain('"where":"account.cv-score.where.project"');
  });

  it('gives a general tip when no core skills are missing', () => {
    expect(
      reasonMessages(reason({ code: 'skills_below_expectations', params: { skills: '' } }), t).tip
    ).toBe('account.cv-score.reasons.skills_below_expectations.tip-general{"skills":""}');
    expect(
      reasonMessages(reason({ code: 'skills_below_expectations', params: { skills: 'Go' } }), t).tip
    ).toBe('account.cv-score.reasons.skills_below_expectations.tip{"skills":"Go"}');
  });

  it('counts for the plural reasons', () => {
    expect(
      reasonMessages(reason({ code: 'skills_listed_only', params: { skills: 'SQL', count: 1 } }), t)
        .text
    ).toMatch(/#1$/);
    expect(
      reasonMessages(
        reason({ code: 'readability_long_sentences', params: { count: 4, words: 30 } }),
        t
      ).text
    ).toMatch(/#4$/);
  });
});

describe('bestFixes, fixPoints and areaReasons', () => {
  it('finds the ranked fixes, skipping any id it no longer has', () => {
    const fixes = bestFixes(result());
    expect(fixes.map((fix) => [fix.reason.id, fix.area])).toEqual([
      ['b', 'timeline'],
      ['a', 'timeline']
    ]);
    expect(fixPoints(fixes)).toBe(3);
  });

  it('lists points first, then tips', () => {
    expect(areaReasons(result().areas[0]!).map((item) => item.id)).toEqual(['b', 'a']);
  });
});

describe('scoreHistory', () => {
  it('shows a number, or why there is none', () => {
    const rows = scoreHistory([
      version(4, { scoreStatus: 'cap_reached' }),
      version(3, { scoreStatus: 'ai_unavailable' }),
      version(2, { score: { total: 71, rulesVersion: 1, scoredAt: 'x' }, scoreStatus: 'scored' }),
      version(1)
    ]);
    expect(rows.map((row) => [row.version, row.total, row.state, row.current])).toEqual([
      [4, null, 'next-month', false],
      // only the latest version is ever scored, so an older one makes no promise
      [3, null, 'not-scored', false],
      [2, 71, 'scored', false],
      [1, null, 'before-scoring', false]
    ]);
    expect(rows[2]!.rulesVersion).toBe(1);
    expect(scoreHistory([version(1, { score: result(), scoreStatus: 'scored' })])[0]!.current).toBe(
      true
    );
  });

  it('says when the latest will be scored, and never promises it for an older one', () => {
    const states = (latest: CvVersion['scoreStatus'], older: CvVersion['scoreStatus']): string[] =>
      scoreHistory([version(2, { scoreStatus: latest }), version(1, { scoreStatus: older })]).map(
        (row) => row.state
      );
    expect(states('ai_unavailable', 'cap_reached')).toEqual(['not-scored-yet', 'not-scored']);
    expect(states('cap_reached', 'ai_unavailable')).toEqual(['next-month', 'not-scored']);
  });
});

describe('ringOffset', () => {
  it('leaves the unfilled share, held between 0 and 100', () => {
    expect(ringOffset(79, 100)).toBe(21);
    expect(ringOffset(120, 100)).toBe(0);
    expect(ringOffset(-5, 100)).toBe(100);
  });
});

describe('dashboardScore and scoreDelta', () => {
  const summary = (total: number): CvScoreSummary => ({
    total,
    rulesVersion: 1,
    scoredAt: '2026-12-01T00:00:00.000Z'
  });

  it('has nothing before any version is scored', () => {
    expect(dashboardScore([])).toBeNull();
    expect(dashboardScore([version(1)])).toBeNull();
    expect(scoreDelta([])).toBeNull();
    expect(scoreDelta([version(1)])).toBeNull();
  });

  it('shows the latest full score and its change since the previous scored version', () => {
    const versions = [
      version(3, { score: result({ total: 48 }), scoreStatus: 'scored' }),
      version(2, { score: summary(42) }),
      version(1, { score: summary(30) })
    ];
    expect(dashboardScore(versions)).toMatchObject({ total: 48, version: { version: 3 } });
    expect(dashboardScore(versions)?.full?.total).toBe(48);
    expect(scoreDelta(versions)).toEqual({ delta: 6, previousVersion: 2 });
  });

  it('skips unscored versions on both sides', () => {
    const versions = [
      version(4, { scoreStatus: 'ai_unavailable' }),
      version(3, { score: summary(50) }),
      version(2),
      version(1, { score: summary(55) })
    ];
    expect(dashboardScore(versions)).toMatchObject({ total: 50, full: null });
    expect(scoreDelta(versions)).toEqual({ delta: -5, previousVersion: 1 });
  });

  it('has no change with only one scored version', () => {
    expect(scoreDelta([version(2, { score: result() }), version(1)])).toBeNull();
  });
});

describe('quickQuestionPrompt', () => {
  it('words a question from its code, carrying a flagged word', () => {
    const question = {
      id: 'readability:flag:0',
      area: 'readability' as const,
      action: 'spelling_flag' as const,
      reason: reason({ code: 'readability_spelling', params: { text: 'finanse' } })
    };
    const ask = 'account.consumer.home.quick-questions.ask.readability_spelling';
    expect(quickQuestionPrompt(question, t)).toEqual({
      prompt: `${ask}.prompt{"text":"finanse"}`,
      hint: `${ask}.hint{"text":"finanse"}`,
      label: `${ask}.label{"text":"finanse"}`
    });
  });

  it('passes an empty text for a question with none', () => {
    const question = {
      id: 'timeline:order',
      area: 'timeline' as const,
      action: 'role_order' as const,
      reason: reason()
    };
    expect(quickQuestionPrompt(question, t).label).toBe(
      'account.consumer.home.quick-questions.ask.timeline_out_of_order.label{"text":""}'
    );
  });
});

describe('savedCvScoreLink', () => {
  const cv = (id: string, read: boolean): SavedCv =>
    ({ id, read: read ? { readAt: '2027-01-01T00:00:00.000Z' } : null }) as unknown as SavedCv;

  it('offers nothing when no CV is saved', () => {
    expect(savedCvScoreLink([])).toBeNull();
  });

  it("opens an unread CV's own page, to read it", () => {
    expect(savedCvScoreLink([cv('a', false)])).toEqual({
      path: '/account/cvs',
      query: { cv: 'a' }
    });
  });

  it('opens the profile form filled from a read CV, where saving scores it', () => {
    expect(savedCvScoreLink([cv('a', true)])).toEqual({
      path: '/account/profile',
      query: { cv: 'a' }
    });
  });

  it('opens the list to choose one when several are saved', () => {
    expect(savedCvScoreLink([cv('a', true), cv('b', false)])).toEqual({ path: '/account/cvs' });
  });
});

describe('scoredSavesLeft', () => {
  const scored = version(2, { score: result(), scoreStatus: 'scored' });

  it('counts the free scored saves left once a version is scored', () => {
    expect(scoredSavesLeft([scored], meta())).toEqual({
      left: 19,
      resetsAt: '2027-01-01T00:00:00.000Z'
    });
    // an older score counts: the latest failed to score for want of the AI
    expect(
      scoredSavesLeft([version(3, { scoreStatus: 'ai_unavailable' }), scored], meta())?.left
    ).toBe(19);
  });

  it('never goes below none', () => {
    const spent = meta({
      scoreUsage: { used: 21, limit: 20, resetsAt: '2027-02-01T00:00:00.000Z' }
    });
    expect(scoredSavesLeft([scored], spent)).toEqual({
      left: 0,
      resetsAt: '2027-02-01T00:00:00.000Z'
    });
  });

  it('says nothing before a score, without the usage, or when a notice already does', () => {
    expect(scoredSavesLeft([], meta())).toBeNull();
    expect(scoredSavesLeft([version(1)], meta())).toBeNull();
    expect(scoredSavesLeft([scored], null)).toBeNull();
    expect(
      scoredSavesLeft([version(3, { scoreStatus: 'consent_required' }), scored], meta())
    ).toBeNull();
    expect(
      scoredSavesLeft([version(3, { scoreStatus: 'cap_reached' }), scored], meta())
    ).toBeNull();
  });
});
