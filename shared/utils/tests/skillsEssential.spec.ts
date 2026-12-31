// The essential-skills summary parts, skill gaps and Keep going's top-of-path check
// (openspec paths-gaps-and-report).
import { describe, expect, it } from 'vitest';
import {
  isKeepGoingTopOfPath,
  MAX_KEPT_PATHS,
  mergeEssentialSkills,
  pathSkillGaps,
  sliceEssentialSkills,
  type SocSkillEntry,
  socSkillsEssentialPartDocId,
  splitEssentialSkillsParts,
  stepSkillGaps,
  SUMMARY_SKILLS_PART_MAX_BYTES
} from '../skills';

const skill = (skillId: string, importance: SocSkillEntry['importance']): SocSkillEntry => ({
  skillId,
  label: `label ${skillId}`,
  weight: importance === 'essential' ? 1 : 0.5,
  essentialShare: importance === 'essential' ? 1 : 0,
  importance
});

describe('socSkillsEssentialPartDocId', () => {
  it('names a part after the country summary doc', () => {
    expect(socSkillsEssentialPartDocId('uk', 0)).toBe('uk-summary-esco-v1.2.1-skills-0');
    expect(socSkillsEssentialPartDocId('usa', 5, 'v1.2.0')).toBe(
      'usa-summary-esco-v1.2.0-skills-5'
    );
  });

  it('refuses a part that is not a whole number from 0', () => {
    expect(() => socSkillsEssentialPartDocId('uk', -1)).toThrow('Invalid essential skills part');
    expect(() => socSkillsEssentialPartDocId('uk', 1.5)).toThrow('Invalid essential skills part');
  });
});

describe('splitEssentialSkillsParts', () => {
  const docs = [
    { soc: '2134', skills: [skill('a', 'essential'), skill('b', 'desirable')] },
    { soc: '2133', skills: [skill('a', 'essential'), skill('c', 'essential')] },
    { soc: '5443', skills: [] }
  ];

  it('keeps only essential skills, in job-code order, every job included', () => {
    const parts = splitEssentialSkillsParts(docs, 'uk', '2026-12-31T00:00:00.000Z');

    expect(parts).toEqual([
      {
        id: 'uk-summary-esco-v1.2.1-skills-0',
        data: {
          country: 'uk',
          escoVersion: 'v1.2.1',
          part: 0,
          jobs: {
            '2133': [
              { id: 'a', l: 'label a' },
              { id: 'c', l: 'label c' }
            ],
            '2134': [{ id: 'a', l: 'label a' }],
            '5443': []
          },
          importedAt: '2026-12-31T00:00:00.000Z'
        }
      }
    ]);
  });

  it('starts a new part before one would go over the byte cap', () => {
    const many = Array.from({ length: 30 }, (_, index) => ({
      soc: String(1000 + index),
      skills: Array.from({ length: 20 }, (_unused, n) =>
        skill(`skill-${String(index)}-${String(n)}`, 'essential')
      )
    }));

    const parts = splitEssentialSkillsParts(many, 'uk', 'now', 'v1.2.1', 4_000);

    expect(parts.length).toBeGreaterThan(1);
    for (const part of parts) {
      expect(JSON.stringify(part.data.jobs).length).toBeLessThanOrEqual(4_000);
    }
    expect(parts.map((part) => part.data.part)).toEqual(parts.map((_, index) => index));
    expect(parts.flatMap((part) => Object.keys(part.data.jobs))).toEqual(
      many.map((doc) => doc.soc)
    );
  });

  it('refuses one job whose skills alone are over the cap', () => {
    expect(() => splitEssentialSkillsParts(docs, 'uk', 'now', 'v1.2.1', 10)).toThrow(
      "SOC 2133's essential skills"
    );
  });

  it('writes no part for no jobs, and caps parts at 300 KB by default', () => {
    expect(splitEssentialSkillsParts([], 'usa', 'now')).toEqual([]);
    expect(SUMMARY_SKILLS_PART_MAX_BYTES).toBe(300_000);
  });
});

describe('sliceEssentialSkills and mergeEssentialSkills', () => {
  const all = {
    '2134': [{ id: 'a', l: 'A' }],
    '2133': [
      { id: 'a', l: 'A' },
      { id: 'c', l: 'C' }
    ]
  };

  it('keeps each label once and each asked-for job, skipping jobs with no entry', () => {
    expect(sliceEssentialSkills(all, ['2134', '2133', '2134', '9999'])).toEqual({
      labels: { a: 'A', c: 'C' },
      jobs: { '2134': ['a'], '2133': ['a', 'c'] }
    });
  });

  it('merges two slices without changing either', () => {
    const first = sliceEssentialSkills(all, ['2134']);
    const second = { labels: { d: 'D' }, jobs: { '1137': ['d'] } };

    expect(mergeEssentialSkills(first, second)).toEqual({
      labels: { a: 'A', d: 'D' },
      jobs: { '2134': ['a'], '1137': ['d'] }
    });
    expect(first.jobs).toEqual({ '2134': ['a'] });
  });
});

describe('stepSkillGaps', () => {
  // 2134's 12 essential skills against 2133's 13, sharing 2: 11 gaps (6d decisions' worked check)
  const own = Array.from({ length: 12 }, (_, n) => `p${String(n)}`);
  const next = ['p0', 'p1', ...Array.from({ length: 11 }, (_, n) => `n${String(n)}`)];
  const skills = {
    labels: Object.fromEntries([...own, ...next].map((id) => [id, `Label ${id}`])),
    jobs: { '2134': own, '2133': next, '9999': [] }
  };

  it('without a scored CV, lists what the next job needs that the one before does not list', () => {
    const result = stepSkillGaps('2134', '2133', skills, null);

    expect(result.mode).toBe('job');
    expect(result.gaps).toHaveLength(11);
    expect(result.gaps[0]).toEqual({ id: 'n0', l: 'Label n0' });
    expect(result.noListedSkills).toBe(false);
    expect(stepSkillGaps('2134', '2133', skills, [])).toMatchObject({ mode: 'job' });
  });

  it('with a scored CV, lists the next job skills the CV did not show', () => {
    const result = stepSkillGaps('2134', '2133', skills, ['p0', 'n0', 'n1']);

    expect(result.mode).toBe('cv');
    expect(result.gaps.map((gap) => gap.id)).toEqual(['p1', ...next.slice(4)]);
  });

  it('says when a job has no skills listed, and copes with an unknown job before', () => {
    expect(stepSkillGaps('2134', '9999', skills, null)).toEqual({
      mode: 'job',
      gaps: [],
      noListedSkills: true
    });
    expect(stepSkillGaps('1234', '2133', skills, null).gaps).toHaveLength(13);
    expect(stepSkillGaps(null, '2133', skills, null).gaps).toHaveLength(13);
  });

  it('falls back to the skill id when a label is missing', () => {
    expect(stepSkillGaps(null, 'x', { labels: {}, jobs: { x: ['z'] } }, null).gaps).toEqual([
      { id: 'z', l: 'z' }
    ]);
  });
});

describe('isKeepGoingTopOfPath', () => {
  it('flags a job whose top paths all pay less or have no pay (1137 IT directors)', () => {
    expect(
      isKeepGoingTopOfPath(98127, [
        { endPay: 64000, nationalGainPct: -0.34 },
        { endPay: null, nationalGainPct: -0.54 },
        { endPay: null, nationalGainPct: null }
      ])
    ).toBe(true);
  });

  it('does not flag a job with a path that pays more, or with nothing to go on', () => {
    expect(
      isKeepGoingTopOfPath(40000, [
        { endPay: 30000, nationalGainPct: null },
        { endPay: 50000, nationalGainPct: null }
      ])
    ).toBe(false);
    expect(isKeepGoingTopOfPath(null, [{ endPay: 50000, nationalGainPct: 0.2 }])).toBe(false);
    expect(isKeepGoingTopOfPath(40000, [{ endPay: null, nationalGainPct: null }])).toBe(false);
    expect(isKeepGoingTopOfPath(40000, [{ endPay: 40000, nationalGainPct: null }])).toBe(false);
    expect(isKeepGoingTopOfPath(40000, [])).toBe(false);
  });

  it('uses the stored national change when the base pay is unknown', () => {
    expect(isKeepGoingTopOfPath(null, [{ endPay: 30000, nationalGainPct: -0.1 }])).toBe(true);
  });
});

describe('MAX_KEPT_PATHS', () => {
  it('is 5 per tree', () => {
    expect(MAX_KEPT_PATHS).toBe(5);
  });
});

describe('pathSkillGaps', () => {
  const skills = {
    labels: { a: 'A', b: 'B', c: 'C' },
    jobs: { '2134': ['a'], '2133': ['a', 'b'], '2136': ['b', 'c'] }
  };
  const steps = [
    { soc: '2133', title: 'Analysts' },
    { soc: '2136', title: 'Engineers' }
  ];

  it('measures each move from the job before it, starting from their own', () => {
    expect(pathSkillGaps({ soc: '2134', title: 'Programmers' }, steps, skills, null)).toEqual([
      { mode: 'job', gaps: [{ id: 'b', l: 'B' }], noListedSkills: false, fromTitle: 'Programmers' },
      { mode: 'job', gaps: [{ id: 'c', l: 'C' }], noListedSkills: false, fromTitle: 'Analysts' }
    ]);
  });

  it('measures every move against their CV when it showed skills', () => {
    expect(
      pathSkillGaps({ soc: '2134', title: 'Programmers' }, steps, skills, ['b']).map((step) =>
        step.gaps.map((gap) => gap.id)
      )
    ).toEqual([['a'], ['c']]);
  });
});
