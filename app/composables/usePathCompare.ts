// The comparison panel's state (openspec paths-compare, Phase 6e): which two paths are open as A
// and B, and which side the picker is choosing for. A Compare button anywhere on the paths page
// (a list row, the web's selected path, a Keep going route several lists deep, the chosen path
// panel) opens it here, so no event has to climb back up through the nested lists. Their chosen
// path goes first (6e decisions); with none, or from the chosen path itself, they pick B. The
// comparison is a live view: nothing here is stored or sent.
import type { ComputedRef, Ref } from 'vue';
import type { ComparePath, CompareSide } from '~~/shared/utils/pathCompare';
import { routeKey } from '~~/shared/utils/skills';
import { useCareerPaths } from './useCareerPaths';

type CompareState = {
  a: ComparePath | null;
  b: ComparePath | null;
  /** The side the picker is choosing for; null when it's closed. */
  picking: CompareSide | null;
};

export type PathCompareApi = {
  /** The panel shows. */
  open: ComputedRef<boolean>;
  a: ComputedRef<ComparePath | null>;
  b: ComputedRef<ComparePath | null>;
  picking: Readonly<Ref<CompareSide | null>>;
  /** Opens the panel on `path`: against their chosen path, or picking B when there's none. */
  openCompare: (path: ComparePath) => void;
  /** Opens the panel on a saved pair, as it was first asked for (the toast's link). */
  openPair: (a: ComparePath, b: ComparePath) => void;
  /** Opens the picker for one side. */
  startPicking: (side: CompareSide) => void;
  stopPicking: () => void;
  /** Puts `path` on `side`; never the path on the other side. */
  choose: (side: CompareSide, path: ComparePath) => void;
  close: () => void;
};

const keyOf = (path: ComparePath | null): string | null => (path ? routeKey(path.socs) : null);

export const usePathCompare = (): PathCompareApi => {
  const { careerPaths } = useCareerPaths();
  const state = useState<CompareState | null>('paths-compare', () => null);
  const picking = computed(() => state.value?.picking ?? null);

  /** Their chosen path as a side: a tree route, so one segment. */
  const chosenSide = (): ComparePath | null => {
    const data = careerPaths.value;
    const chosen = data?.status === 'ready' && data.unlocked ? data.chosenPath : null;
    return chosen
      ? {
          socs: chosen.steps.map((step) => step.soc),
          segmentLengths: [chosen.steps.length],
          view: chosen
        }
      : null;
  };

  return {
    open: computed(() => state.value !== null),
    a: computed(() => state.value?.a ?? null),
    b: computed(() => state.value?.b ?? null),
    picking,
    openCompare: (path): void => {
      const chosen = chosenSide();
      state.value =
        chosen && keyOf(chosen) !== keyOf(path)
          ? { a: chosen, b: path, picking: null }
          : { a: path, b: null, picking: 'b' };
    },
    openPair: (a, b): void => {
      state.value = { a, b, picking: null };
    },
    startPicking: (side): void => {
      if (state.value) {
        state.value = { ...state.value, picking: side };
      }
    },
    // B has to be chosen before there's a comparison to go back to (agy run 3)
    stopPicking: (): void => {
      if (state.value?.b) {
        state.value = { ...state.value, picking: null };
      }
    },
    choose: (side, path): void => {
      const current = state.value;
      if (!current) {
        return;
      }
      const other = side === 'a' ? current.b : current.a;
      if (keyOf(other) === keyOf(path)) {
        return;
      }
      state.value = { ...current, [side]: path, picking: null };
    },
    close: (): void => {
      state.value = null;
    }
  };
};
