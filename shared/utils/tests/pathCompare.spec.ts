import { describe, expect, it } from 'vitest';
import {
  buildPathComparisonSummary,
  comparePairKey,
  type ComparisonSideFacts,
  orientComparisonResult,
  parsePathCompareId,
  parsePathCompareRequest,
  parsePathCompareResult,
  PATH_COMPARE_SCHEMA,
  pathCompareId,
  type PathCompareResult,
  pathCompareSecondsLeft,
  pathNeedsLicence,
  pathSkillsToBuild,
  splitComparisonSkills
} from '../pathCompare';
import type { EssentialSkillsSlice } from '../skills';

const isSoc = (value: unknown): value is string =>
  typeof value === 'string' && /^\d{4}$/.test(value);

const skills: EssentialSkillsSlice = {
  labels: { s1: 'one', s2: 'two', s3: 'three', s4: 'four', s5: 'five' },
  jobs: { '1000': ['s1'], '2000': ['s1', 's2', 's3'], '3000': ['s2', 's3', 's4'], '4000': [] }
};

describe('pathSkillsToBuild', () => {
  it('counts each skill once across the moves, against the job before without a CV', () => {
    const result = pathSkillsToBuild(
      { soc: '1000', title: 'Start' },
      [
        { soc: '2000', title: 'Two' },
        { soc: '3000', title: 'Three' }
      ],
      skills,
      null
    );
    expect(result.skills.map((skill) => skill.id)).toEqual(['s2', 's3', 's4']);
    expect(result.hasUnlisted).toBe(false);
    expect(result.mode).toBe('job');
  });

  it('reads against their CV skills, and notes a job with none listed', () => {
    const result = pathSkillsToBuild(
      { soc: '1000', title: 'Start' },
      [
        { soc: '2000', title: 'Two' },
        { soc: '4000', title: 'Four' }
      ],
      skills,
      ['s2']
    );
    expect(result.skills.map((skill) => skill.id)).toEqual(['s1', 's3']);
    expect(result.hasUnlisted).toBe(true);
    expect(result.mode).toBe('cv');
  });
});

describe('splitComparisonSkills', () => {
  it('splits the two paths skills into only A, both and only B, keeping the counts', () => {
    const split = splitComparisonSkills(
      [
        { id: 's1', l: 'one' },
        { id: 's2', l: 'two' }
      ],
      [
        { id: 's2', l: 'two' },
        { id: 's3', l: 'three' },
        { id: 's4', l: 'four' }
      ]
    );
    expect(split).toEqual({
      countA: 2,
      countB: 3,
      onlyA: [{ id: 's1', l: 'one' }],
      shared: [{ id: 's2', l: 'two' }],
      onlyB: [
        { id: 's3', l: 'three' },
        { id: 's4', l: 'four' }
      ]
    });
  });
});

const facts = (over: Partial<ComparisonSideFacts> = {}): ComparisonSideFacts => ({
  endPay: 50_000,
  skillCount: 5,
  hasUnlisted: false,
  needsLicence: false,
  moves: 2,
  ...over
});

describe('buildPathComparisonSummary', () => {
  it('says which pays more at the end, and by how much', () => {
    expect(
      buildPathComparisonSummary(facts({ endPay: 98_000 }), facts({ endPay: 61_000 }))[0]
    ).toEqual({ key: 'pay-more', job: 'a', amount: 37_000 });
    expect(buildPathComparisonSummary(facts({ endPay: 40_000 }), facts())[0]).toEqual({
      key: 'pay-more',
      job: 'b',
      amount: 10_000
    });
  });

  it('calls end pay within 500 the same, and names the side with a figure', () => {
    expect(buildPathComparisonSummary(facts({ endPay: 50_400 }), facts())[0]).toEqual({
      key: 'pay-same'
    });
    expect(buildPathComparisonSummary(facts({ endPay: null }), facts())[0]).toEqual({
      key: 'pay-one-known',
      job: 'b',
      other: 'a'
    });
    expect(buildPathComparisonSummary(facts(), facts({ endPay: null }))[0]).toEqual({
      key: 'pay-one-known',
      job: 'a',
      other: 'b'
    });
  });

  it('leaves out the pay when neither figure is known', () => {
    const summary = buildPathComparisonSummary(facts({ endPay: null }), facts({ endPay: null }));
    expect(summary).toEqual([{ key: 'same-skills', count: 5 }]);
  });

  it('compares the skills to build and the licences', () => {
    const second = (a: Partial<ComparisonSideFacts>, b: Partial<ComparisonSideFacts>): unknown =>
      buildPathComparisonSummary(facts(a), facts(b))[1];
    expect(second({ skillCount: 8 }, { skillCount: 5 })).toEqual({
      key: 'fewer-skills',
      job: 'b',
      count: 3
    });
    expect(second({ skillCount: 8, needsLicence: true }, { skillCount: 5 })).toEqual({
      key: 'fewer-skills-no-licence',
      job: 'b',
      count: 3
    });
    expect(second({ skillCount: 3, needsLicence: true }, { skillCount: 5 })).toEqual({
      key: 'fewer-skills-other-licence',
      job: 'a',
      other: 'b',
      count: 2
    });
    expect(second({}, { needsLicence: true })).toEqual({
      key: 'same-skills-no-licence',
      job: 'a',
      count: 5
    });
    expect(second({}, {})).toEqual({ key: 'same-skills', count: 5 });
  });

  it('never compares skill counts when a job has none listed', () => {
    const second = (a: Partial<ComparisonSideFacts>, b: Partial<ComparisonSideFacts>): unknown =>
      buildPathComparisonSummary(facts(a), facts(b))[1];
    expect(second({ hasUnlisted: true, needsLicence: true }, {})).toEqual({
      key: 'one-no-licence',
      job: 'b'
    });
    expect(second({ hasUnlisted: true, moves: 4 }, { moves: 2 })).toEqual({
      key: 'fewer-moves',
      job: 'b',
      count: 2
    });
    expect(second({}, { hasUnlisted: true })).toEqual({ key: 'unlisted-skills' });
  });
});

describe('pathNeedsLicence', () => {
  it('is true when any move has a hard requirement', () => {
    const step = { soc: '1', title: 't', groupTitle: 'g', overlap: 1, typicalPay: null };
    const base = { typicalPayNational: false, payChange: null, payChangePct: null };
    expect(pathNeedsLicence({ steps: [{ ...step, ...base }] })).toBe(false);
    expect(
      pathNeedsLicence({
        steps: [{ ...step, ...base, hardRequirements: [{ k: 'govuk_licence', n: 'SIA' }] }]
      })
    ).toBe(true);
  });
});

describe('comparison ids', () => {
  it('gives a pair the same key and id whichever side each path is on', () => {
    expect(comparePairKey('2000>3000', '1000')).toBe(comparePairKey('1000', '2000>3000'));
    expect(comparePairKey('2000>3000', '1000')).toBe('1000||2000>3000');
    const id = pathCompareId('9000', ['2000', '3000'], ['1000']);
    expect(id).toBe(pathCompareId('9000', ['1000'], ['2000', '3000']));
    expect(id).toBe('9000__1000__2000_3000');
  });

  it('reads an id back, and refuses anything that is not one', () => {
    expect(parsePathCompareId('9000__1000__2000_3000', isSoc)).toEqual({
      socCode: '9000',
      first: ['1000'],
      second: ['2000', '3000']
    });
    for (const bad of [
      null,
      42,
      '9000__1000',
      '9000__1000__1000',
      '9000__2000__1000',
      '9000__1000__2000__3000',
      'x__1000__2000',
      '9000__1000__20x0',
      // longer than a route can be
      `9000__1000__${Array.from({ length: 16 }, (_, i) => String(2000 + i)).join('_')}`
    ]) {
      expect(parsePathCompareId(bad, isSoc)).toBeNull();
    }
  });
});

const result: PathCompareResult = {
  betterFit: 'a',
  verdictHeadline: 'Technology director suits you better, for now.',
  verdictDetail: 'Your CV already shows most of what it needs.',
  pathA: { tradeOffs: ['Longer route', 'Bigger skill jump'], risksAndChecks: ['Few roles', 'Ask'] },
  pathB: { tradeOffs: ['Lower ceiling', 'Pay dip'], risksAndChecks: ['Certificates', 'Check'] }
};

describe('parsePathCompareResult', () => {
  it('accepts an answer that fits, trimming its text', () => {
    expect(
      parsePathCompareResult({ ...result, verdictHeadline: `  ${result.verdictHeadline}  ` })
    ).toEqual(result);
    expect(parsePathCompareResult({ ...result, betterFit: 'either' })?.betterFit).toBe('either');
  });

  it('refuses an answer that does not fit the schema', () => {
    const bad: unknown[] = [
      null,
      [],
      'text',
      { ...result, extra: true },
      { ...result, betterFit: 'c' },
      { ...result, betterFit: 1 },
      { ...result, verdictHeadline: '   ' },
      { ...result, verdictHeadline: 'x'.repeat(201) },
      { ...result, verdictDetail: 7 },
      { ...result, pathA: { tradeOffs: ['one'], risksAndChecks: ['a', 'b'] } },
      { ...result, pathA: { tradeOffs: ['1', '2', '3', '4', '5'], risksAndChecks: ['a', 'b'] } },
      { ...result, pathB: { tradeOffs: 'no', risksAndChecks: ['a', 'b'] } },
      { ...result, pathB: { tradeOffs: ['a', ''], risksAndChecks: ['a', 'b'] } },
      { ...result, pathB: { tradeOffs: ['a', 'b'] } }
    ];
    const { pathA: _, ...missing } = result;
    bad.push(missing);
    for (const value of bad) {
      expect(parsePathCompareResult(value)).toBeNull();
    }
  });

  it('matches its schema: every property required and no others', () => {
    expect(PATH_COMPARE_SCHEMA).toMatchObject({
      additionalProperties: false,
      required: ['betterFit', 'verdictHeadline', 'verdictDetail', 'pathA', 'pathB']
    });
  });
});

describe('orientComparisonResult', () => {
  it('leaves a summary alone in the order it was asked for', () => {
    expect(orientComparisonResult(result, '1000', '1000')).toBe(result);
  });

  it('swaps the sides and the verdict when viewed the other way round', () => {
    const turned = orientComparisonResult(result, '1000', '2000');
    expect(turned.betterFit).toBe('b');
    expect(turned.pathA).toBe(result.pathB);
    expect(turned.pathB).toBe(result.pathA);
    expect(orientComparisonResult({ ...result, betterFit: 'b' }, 'x', 'y').betterFit).toBe('a');
    expect(orientComparisonResult({ ...result, betterFit: 'either' }, 'x', 'y').betterFit).toBe(
      'either'
    );
  });
});

describe('parsePathCompareRequest', () => {
  const body = {
    a: { socs: ['2000', '3000'], segmentLengths: [2] },
    b: { socs: ['1000'], segmentLengths: [1] },
    expectedCost: 1
  };

  it('accepts two routes, a tree route and a Keep going one', () => {
    expect(parsePathCompareRequest(body, isSoc)).toEqual({
      socCode: null,
      a: { socs: ['2000', '3000'], segmentLengths: [2] },
      b: { socs: ['1000'], segmentLengths: [1] },
      expectedCost: 1,
      rewrite: false
    });
    expect(
      parsePathCompareRequest(
        {
          ...body,
          socCode: '9000',
          rewrite: true,
          a: { socs: ['2000', '3000', '4000'], segmentLengths: [2, 1] }
        },
        isSoc
      )
    ).toMatchObject({ socCode: '9000', rewrite: true, a: { segmentLengths: [2, 1] } });
  });

  it('refuses a path compared with itself, or a body that is off', () => {
    for (const bad of [
      null,
      [],
      { ...body, b: body.a },
      { ...body, a: null },
      { ...body, b: 'x' },
      { ...body, a: { socs: ['2000'], segmentLengths: [2] } },
      { ...body, b: { socs: ['nope'], segmentLengths: [1] } },
      { ...body, rewrite: 'yes' },
      { ...body, socCode: 'x' }
    ]) {
      expect(parsePathCompareRequest(bad, isSoc)).toBeNull();
    }
  });
});

describe('pathCompareSecondsLeft', () => {
  it('counts down through the stages', () => {
    expect(pathCompareSecondsLeft('reading_cv')).toBeGreaterThan(
      pathCompareSecondsLeft('writing_actions')
    );
    expect(pathCompareSecondsLeft('checking_over')).toBeLessThan(5);
    expect(pathCompareSecondsLeft('checking_skills')).toBe(10);
  });
});
