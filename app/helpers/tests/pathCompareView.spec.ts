import { describe, expect, it } from 'vitest';
import {
  canCompareInDetail,
  comparePathForKey,
  comparePathKey,
  comparePathOf,
  comparePrefixOf,
  compareSideFacts,
  endTitlesMatch,
  freshComparePath,
  keptComparePaths,
  searchTreeRoutes,
  treeComparePath,
  treeSocsWithoutPay,
  weakerLabel
} from '../pathCompareView';
import { diveButtonState } from '../pathsView';
import type {
  CareerPathStepView,
  CareerPathView,
  UnlockedCareerPathTree
} from '~~/shared/utils/skills';

const step = (soc: string, pay: number | null, overlap = 0.4): CareerPathStepView => ({
  soc,
  title: `Job ${soc}`,
  groupTitle: `Group ${soc}`,
  overlap,
  typicalPay: pay,
  typicalPayNational: false,
  payChange: null,
  payChangePct: null
});

const view = (
  steps: CareerPathStepView[],
  label: CareerPathView['label'] = 'good'
): CareerPathView => ({
  steps,
  label,
  weakestOverlap: Math.min(...steps.map((s) => s.overlap)),
  endPay: steps.at(-1)?.typicalPay ?? null,
  gainOverUserPct: null
});

const TREE: UnlockedCareerPathTree = {
  j: {
    '2133': { t: 'IT system analyst', g: 'Analysts', p: 50_000, m: false, h: false },
    '1137': {
      t: 'Technology director',
      g: 'Directors',
      p: 98_000,
      m: false,
      h: true,
      q: [{ k: 'govuk_licence', n: 'A licence' }]
    },
    '2135': { t: 'Software tester', g: 'Testers', p: 40_000, m: false, h: false }
  },
  r: [
    { s: ['2133', '1137'], o: [0.4, 0.3], sc: 0.7 },
    { s: ['2135'], o: [0.5], sc: 0.5 }
  ],
  startPay: 45_000
};

describe('weakerLabel', () => {
  it('keeps the weaker rating', () => {
    expect(weakerLabel('strong', 'good')).toBe('good');
    expect(weakerLabel('possible', 'strong')).toBe('possible');
    expect(weakerLabel('good', 'good')).toBe('good');
  });
});

describe('comparePathOf and comparePrefixOf', () => {
  it('makes a tree path a side with one segment, its gain against their own pay', () => {
    const side = comparePathOf(null, view([step('2133', 50_000), step('1137', 98_000)]), 46_000);
    expect(side.socs).toEqual(['2133', '1137']);
    expect(side.segmentLengths).toEqual([2]);
    expect(side.view.endPay).toBe(98_000);
    expect(side.view.gainOverUserPct).toBeCloseTo(52 / 46);
  });

  it('joins a Keep going path to the moves before it, rated by its weakest part', () => {
    const prefix = comparePrefixOf(null, view([step('2133', 50_000, 0.6)], 'strong'));
    expect(prefix).toMatchObject({ socs: ['2133'], segmentLengths: [1], label: 'strong' });
    const deeper = comparePrefixOf(prefix, view([step('1137', 98_000, 0.2)], 'good'));
    expect(deeper).toMatchObject({ socs: ['2133', '1137'], segmentLengths: [1, 1], label: 'good' });
    const side = comparePathOf(deeper, view([step('9000', null, 0.5)], 'possible'), null);
    expect(side).toMatchObject({ socs: ['2133', '1137', '9000'], segmentLengths: [1, 1, 1] });
    expect(side.view).toMatchObject({
      label: 'possible',
      weakestOverlap: 0.2,
      endPay: null,
      gainOverUserPct: null
    });
    expect(side.view.steps.map((s) => s.soc)).toEqual(['2133', '1137', '9000']);
  });
});

describe('treeComparePath and freshComparePath', () => {
  it('prices a tree route with the pay the page has, and its hard requirements', () => {
    const side = treeComparePath(
      TREE,
      TREE.r[0]!,
      { '2133': { typicalPay: 51_000, national: false } },
      46_000
    );
    expect(side.segmentLengths).toEqual([2]);
    expect(side.view.steps[0]).toMatchObject({ typicalPay: 51_000 });
    expect(side.view.steps[1]).toMatchObject({
      typicalPay: null,
      hardRequirements: [expect.any(Object)]
    });
  });

  it('prices a tree route again once its pay arrives, and leaves a Keep going one as it is', () => {
    const picked = treeComparePath(TREE, TREE.r[0]!, {}, 46_000);
    const fresh = freshComparePath(
      picked,
      TREE,
      { '1137': { typicalPay: 99_000, national: true } },
      46_000
    );
    expect(fresh.view.endPay).toBe(99_000);
    const joined = { ...picked, segmentLengths: [1, 1] };
    expect(freshComparePath(joined, TREE, {}, 46_000)).toBe(joined);
    const gone = { ...picked, socs: ['9999'], segmentLengths: [1] };
    expect(freshComparePath(gone, TREE, {}, 46_000)).toBe(gone);
  });
});

describe('treeSocsWithoutPay', () => {
  it('asks only for the tree’s jobs still missing pay, each once', () => {
    const a = treeComparePath(TREE, TREE.r[0]!, {}, null);
    const hop = { socs: ['2133', '9000'], segmentLengths: [1, 1], view: view([]) };
    expect(
      treeSocsWithoutPay([a, hop, null], { '2133': { typicalPay: 1, national: false } }, TREE)
    ).toEqual(['1137']);
  });
});

describe('searchTreeRoutes', () => {
  it('finds routes by any job’s title or group, strongest first, leaving out the ones given', () => {
    expect(searchTreeRoutes(TREE, 'director', []).map((r) => r.s)).toEqual([['2133', '1137']]);
    expect(searchTreeRoutes(TREE, 'TESTER', []).map((r) => r.s)).toEqual([['2135']]);
    expect(searchTreeRoutes(TREE, 'analyst technology', []).map((r) => r.s)).toEqual([
      ['2133', '1137']
    ]);
    expect(searchTreeRoutes(TREE, 'director', ['2133>1137'])).toEqual([]);
    expect(searchTreeRoutes(TREE, '   ', [])).toEqual([]);
    expect(searchTreeRoutes(TREE, 'job', [], 1)).toEqual([]);
    expect(searchTreeRoutes(TREE, 's', [], 1)).toHaveLength(1);
  });
});

describe('compareSideFacts, endTitlesMatch and comparePathKey', () => {
  it('reads what "In short" needs from a side', () => {
    const side = treeComparePath(
      TREE,
      TREE.r[0]!,
      { '1137': { typicalPay: 98_000, national: false } },
      null
    );
    expect(compareSideFacts(side, { skills: [{ id: 'a', l: 'A' }], hasUnlisted: true })).toEqual({
      endPay: 98_000,
      skillCount: 1,
      hasUnlisted: true,
      needsLicence: true,
      moves: 2
    });
    expect(comparePathKey(side)).toBe('2133>1137');
  });

  it('tells when both sides end at the same job', () => {
    const a = treeComparePath(TREE, TREE.r[0]!, {}, null);
    const b = treeComparePath(TREE, TREE.r[1]!, {}, null);
    expect(endTitlesMatch(a, b)).toBe(false);
    expect(endTitlesMatch(a, a)).toBe(true);
    expect(endTitlesMatch(a, null)).toBe(false);
  });
});

describe('diveButtonState while a comparison is written (openspec paths-compare)', () => {
  it('shows every path as busy, never as its own plan being written', () => {
    const job = { socs: ['2133', '1137'], status: 'writing' as const, kind: 'compare' as const };
    expect(diveButtonState(['2133', '1137'], {}, job)).toEqual({ kind: 'busy' });
    expect(diveButtonState(['2133', '1137'], {}, { ...job, kind: 'dive' })).toEqual({
      kind: 'writing'
    });
  });
});

describe('comparePathForKey and keptComparePaths', () => {
  const extra = {
    socs: ['2135', '9000'],
    segmentLengths: [1, 1],
    view: view([step('2135', 40_000), step('9000', 60_000)])
  };
  const data = {
    tree: TREE,
    extraKeptPaths: [extra],
    userPay: 46_000,
    chosenPath: view([step('2135', null)]),
    keptPathKeys: ['2133>1137', '2135', '2135>9000', 'gone']
  };

  it('finds a tree route, else a kept Keep going route, else nothing', () => {
    expect(comparePathForKey(data, '2133>1137', {})?.segmentLengths).toEqual([2]);
    expect(comparePathForKey(data, '2135>9000', {})).toEqual({ ...extra, view: extra.view });
    expect(comparePathForKey(data, 'gone', {})).toBeNull();
  });

  it('lists the chosen path first, then each kept path once', () => {
    expect(keptComparePaths(data, {}).map((side) => side.socs.join('>'))).toEqual([
      '2135',
      '2133>1137',
      '2135>9000'
    ]);
    expect(keptComparePaths({ ...data, chosenPath: null, keptPathKeys: [] }, {})).toEqual([]);
  });
});

describe('canCompareInDetail', () => {
  it('offers the summary for two routes a plan could cover', () => {
    expect(canCompareInDetail({ socs: ['2133', '1137'] }, { socs: ['1131'] }, '2134')).toBe(true);
  });

  it('refuses a route that comes back to a job on it, or to their own, on either side', () => {
    expect(canCompareInDetail({ socs: ['2133', '1137', '2133'] }, { socs: ['1131'] }, '2134')).toBe(
      false
    );
    expect(canCompareInDetail({ socs: ['1131'] }, { socs: ['2133', '2134'] }, '2134')).toBe(false);
  });
});
