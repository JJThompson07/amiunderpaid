import { beforeEach, describe, expect, it, vi } from 'vitest';
import { computed, ref, type Ref } from 'vue';
import type { ComparePath } from '~~/shared/utils/pathCompare';
import type { CareerPathsResponse } from '~~/shared/utils/skills';

const careerPaths = ref<CareerPathsResponse | null>(null);
vi.mock('../useCareerPaths', () => ({
  useCareerPaths: (): { careerPaths: typeof careerPaths } => ({ careerPaths })
}));
vi.stubGlobal('computed', computed);
const states = new Map<string, Ref<unknown>>();
vi.stubGlobal('useState', (key: string, init: () => unknown) => {
  if (!states.has(key)) {
    states.set(key, ref(init()));
  }
  return states.get(key);
});

const { usePathCompare } = await import('../usePathCompare');

const side = (...socs: string[]): ComparePath => ({
  socs,
  segmentLengths: [socs.length],
  view: {
    steps: socs.map((soc) => ({
      soc,
      title: `Job ${soc}`,
      groupTitle: '',
      overlap: 0.4,
      typicalPay: null,
      typicalPayNational: false,
      payChange: null,
      payChangePct: null
    })),
    label: 'good',
    weakestOverlap: 0.4,
    endPay: null,
    gainOverUserPct: null
  }
});

const withChosen = (chosen: ComparePath | null): void => {
  careerPaths.value = {
    status: 'ready',
    unlocked: true,
    chosenPath: chosen?.view ?? null
  } as unknown as CareerPathsResponse;
};

beforeEach(() => {
  states.clear();
  careerPaths.value = null;
});

describe('usePathCompare (openspec paths-compare)', () => {
  it('puts their chosen path on A and the path asked about on B', () => {
    withChosen(side('1'));
    const compare = usePathCompare();
    expect(compare.open.value).toBe(false);
    compare.openCompare(side('2', '3'));
    expect(compare.open.value).toBe(true);
    expect(compare.a.value?.socs).toEqual(['1']);
    expect(compare.b.value?.socs).toEqual(['2', '3']);
    expect(compare.picking.value).toBeNull();
  });

  it('opens the picker for B with no chosen path, or from the chosen path itself', () => {
    const compare = usePathCompare();
    compare.openCompare(side('2'));
    expect(compare.a.value?.socs).toEqual(['2']);
    expect(compare.b.value).toBeNull();
    expect(compare.picking.value).toBe('b');
    withChosen(side('1'));
    compare.openCompare(side('1'));
    expect(compare.a.value?.socs).toEqual(['1']);
    expect(compare.picking.value).toBe('b');
  });

  it('swaps a side, never to the path on the other side, and closes', () => {
    withChosen(side('1'));
    const compare = usePathCompare();
    compare.openCompare(side('2'));
    compare.startPicking('a');
    expect(compare.picking.value).toBe('a');
    compare.choose('a', side('2'));
    expect(compare.a.value?.socs).toEqual(['1']);
    expect(compare.picking.value).toBe('a');
    compare.choose('a', side('4'));
    expect(compare.a.value?.socs).toEqual(['4']);
    expect(compare.picking.value).toBeNull();
    compare.startPicking('b');
    compare.stopPicking();
    expect(compare.picking.value).toBeNull();
    // shared across every caller on the page
    expect(usePathCompare().a.value?.socs).toEqual(['4']);
    compare.close();
    expect(compare.open.value).toBe(false);
    expect(compare.a.value).toBeNull();
  });

  it('opens a saved pair as it was asked for', () => {
    const compare = usePathCompare();
    compare.openPair(side('5'), side('6'));
    expect(compare.a.value?.socs).toEqual(['5']);
    expect(compare.b.value?.socs).toEqual(['6']);
    expect(compare.picking.value).toBeNull();
  });

  it('keeps picking B until one is chosen: there is no comparison to go back to', () => {
    const compare = usePathCompare();
    compare.openCompare(side('1'));
    expect(compare.picking.value).toBe('b');
    compare.stopPicking();
    expect(compare.picking.value).toBe('b');
  });

  it('does nothing to a closed panel', () => {
    const compare = usePathCompare();
    compare.startPicking('a');
    compare.stopPicking();
    compare.choose('b', side('2'));
    expect(compare.open.value).toBe(false);
  });
});
