// Define Your Path (openspec define-your-path, Phase 6b): the signed-in user's five strongest
// career paths and the locked counts, from `GET /api/account/paths`, cleared with the pay cards
// whenever the profile or salary changes. The per-user state and loading are `useAccountRead`'s.
// 6c (openspec paths-web) adds the two choices the page remembers on this device: the web or the
// list, and on a phone whether the web runs down or across (CODE_STANDARDS §9.8: a choice they
// made, so no consent; the privacy policy lists it).
// 6d-2a (openspec paths-unlock) adds the 1-credit unlock, saving the chosen path, the five filters
// (remembered on this device like the view) and pay for the jobs that come into view, fetched only
// for the jobs that have none yet, so the page never prices the whole tree at once.
// 6d-2b (openspec paths-gaps-and-report) adds Keep going from an end job (asked once per job and
// kept until the next clear), keeping up to 5 paths, and the chosen path a new one replaced, for
// the "Keep it" offer.
// 6d-3 (openspec paths-dive) adds each dived path's plan, kept outside the free five, and marks a
// path dived as soon as its plan is ready, without reloading the tree.
import type { ComputedRef, Ref } from 'vue';
import { useCurrentUser, useFirebaseAuth } from 'vuefire';
import { cvErrorCount, cvErrorKey, cvErrorParams, cvErrorReason } from '~/helpers/cvErrorMessage';
import { freshIdToken } from '~/helpers/idToken';
import { readBrowserStorage, readStoredOption, writeBrowserStorage } from '~/helpers/utility';
import {
  type CareerPathsResponse,
  type CareerPathView,
  DEFAULT_PATH_FILTERS,
  type EssentialSkillsSlice,
  type KeepGoingResponse,
  mergeEssentialSkills,
  parsePathFilters,
  PATH_FILTER_KEYS,
  type PathPays,
  type PathTreeFilters,
  routeKey
} from '~~/shared/utils/skills';
import { useAccountRead } from './useAccountRead';
import { useConsumerCredits } from './useConsumerCredits';

export const PATH_VIEW_STORAGE_KEY = 'paths_view_mode';
export const PATH_DIRECTION_STORAGE_KEY = 'paths_web_direction';
export const PATH_FILTERS_STORAGE_KEY = 'paths_filters';
export const PATH_VIEW_MODES = ['web', 'list'] as const;
export const PATH_WEB_DIRECTIONS = ['down', 'across'] as const;
export type PathViewMode = (typeof PATH_VIEW_MODES)[number];
export type PathWebDirection = (typeof PATH_WEB_DIRECTIONS)[number];

/** What a paths action failed on, as the page words it. */
const ACTION_ERRORS: Record<string, string> = {
  'insufficient-credits': 'account.paths.errors.insufficient-credits',
  'email-verification-required': 'account.paths.errors.email-verification-required',
  'paths-locked': 'account.paths.errors.paths-locked',
  'kept-paths-limit': 'account.paths.errors.kept-paths-limit',
  'price-changed': 'account.paths.errors.price-changed',
  // the path dive (openspec paths-dive)
  'cannot-remove-dived-path': 'account.paths.errors.cannot-remove-dived-path',
  'dive-in-progress': 'account.paths.errors.dive-in-progress',
  'dive-already-exists': 'account.paths.errors.dive-already-exists',
  // comparing two paths (openspec paths-compare)
  'cannot-remove-paid-path': 'account.paths.errors.cannot-remove-paid-path'
};

type KeptResult = { socCode: string; keptPathKeys: string[]; keptCount: number };
type KeepGoingCache = { uid: string; generation: number; bySoc: Record<string, KeepGoingResponse> };

type ExtraPays = { uid: string; generation: number; pays: PathPays } | null;

export type CareerPathsApi = {
  /** Null until loaded, and for anyone but the user it was loaded for. */
  careerPaths: ComputedRef<CareerPathsResponse | null>;
  loaded: ComputedRef<boolean>;
  loading: Ref<boolean>;
  loadCareerPaths: (force?: boolean) => Promise<CareerPathsResponse>;
  clearCareerPaths: () => void;
  errorMessage: (error: unknown) => string;
  /** The web or the list, the web first; remembered on this device. */
  viewMode: Readonly<Ref<PathViewMode>>;
  setViewMode: (mode: PathViewMode) => void;
  /** On a phone, the web down (the default) or across; desktop is always across. */
  webDirection: Readonly<Ref<PathWebDirection>>;
  setWebDirection: (direction: PathWebDirection) => void;
  /** The five filters, all off at first; remembered on this device. */
  filters: Readonly<Ref<PathTreeFilters>>;
  /** The filters before the last change, for Undo; null once undone or cleared. */
  previousFilters: Readonly<Ref<PathTreeFilters | null>>;
  setFilters: (next: PathTreeFilters) => void;
  undoFilters: () => void;
  clearFilters: () => void;
  /** Typical pay for the jobs priced so far: the response's, then those fetched as they show. */
  pays: ComputedRef<PathPays>;
  /** Fetches pay for jobs on the unlocked tree that have none yet; a failure leaves them without. */
  loadPays: (socs: readonly string[]) => Promise<void>;
  /**
   * Unlocks the job group's paths at the price the page showed (`expectedCost`), or free from a
   * tree they paid for. A higher price is refused (openspec ai-usage-tracking).
   */
  unlockPaths: (expectedCost: number) => Promise<void>;
  /** Saves the chosen path on the unlocked tree, replacing any before it. */
  saveChosenPath: (socs: readonly string[]) => Promise<CareerPathView | null>;
  clearChosenPath: () => Promise<void>;
  /** A translated message for an unlock, save or pay error; a save's unknown error says so. */
  actionError: (error: unknown, action?: 'save') => string;
  /** Keep going from an end job: its own top paths, asked once per job until the next clear. */
  keepGoing: (soc: string) => Promise<KeepGoingResponse>;
  /**
   * Every job's essential skills the page has: the tree's and each Keep going answer's, so a
   * comparison of a Keep going route shows its later moves' real gaps (openspec paths-compare).
   */
  knownEssentialSkills: ComputedRef<EssentialSkillsSlice>;
  /** Keeps a path on their current tree (up to 5); keeping one twice changes nothing. */
  keepPath: (socs: readonly string[]) => Promise<KeptResult>;
  /** Removes a kept path, from their current tree or the older one `socCode` names. */
  removeKeptPath: (socCode: string | null, socs: readonly string[]) => Promise<KeptResult>;
  /** The chosen path a new choice just replaced, for "Keep it"; forgotten when dismissed. */
  previousChosenPath: Readonly<Ref<CareerPathView | null>>;
  dismissPreviousChosenPath: () => void;
  /** A plan just finished for this whole route on their current tree: it is kept and dived now. */
  markDived: (
    socCode: string,
    socs: readonly string[],
    diveId: string,
    endJobTitle: string,
    /** The moves its plan covers now (openspec paths-dive-length); the whole route when left out. */
    plannedMoves?: number,
    /** Its favourite's rough time, when this plan became the favourite (openspec paths-compare). */
    totalTime?: string | null
  ) => void;
};

export const useCareerPaths = (): CareerPathsApi => {
  const read = useAccountRead<CareerPathsResponse>('consumer-career-paths', '/api/account/paths');
  const auth = useFirebaseAuth();
  const user = useCurrentUser();
  const { t } = useI18n();
  const { loadCredits, setBalance } = useConsumerCredits();
  const viewMode = useState<PathViewMode>('paths-view-mode', () => 'web');
  const webDirection = useState<PathWebDirection>('paths-web-direction', () => 'down');
  const filters = useState<PathTreeFilters>('paths-filters', () => ({ ...DEFAULT_PATH_FILTERS }));
  const previousFilters = useState<PathTreeFilters | null>('paths-filters-previous', () => null);
  const extra = useState<ExtraPays>('consumer-career-paths-pays', () => null);
  const keepGoingCache = useState<KeepGoingCache | null>(
    'consumer-career-paths-keep-going',
    () => null
  );
  const previousChosenPath = useState<CareerPathView | null>(
    'consumer-career-paths-previous-chosen',
    () => null
  );
  // counts clears, so pay asked for before one is never kept after it
  const generation = useState<number>('consumer-career-paths-pays-generation', () => 0);
  // The stored choices are read once in the browser, not in useState's init: the layout's header
  // links call this during every server render, and a value made there (the default, as the server
  // has no storage) comes to the browser in the page's payload, where useState skips its init. So
  // a visitor who arrived on another page would lose their choice when moving to /account/paths.
  // Only the browser sets the flag, so the payload always carries false.
  const synced = useState<boolean>('paths-view-synced', () => false);
  if (typeof window !== 'undefined' && !synced.value) {
    synced.value = true;
    viewMode.value = readStoredOption(PATH_VIEW_STORAGE_KEY, PATH_VIEW_MODES, 'web');
    webDirection.value = readStoredOption(PATH_DIRECTION_STORAGE_KEY, PATH_WEB_DIRECTIONS, 'down');
    filters.value = readStoredFilters();
  }

  const storeFilters = (next: PathTreeFilters): void => {
    filters.value = next;
    writeBrowserStorage(PATH_FILTERS_STORAGE_KEY, JSON.stringify(next));
  };

  const pays = computed<PathPays>(() => {
    const data = read.data.value;
    const base = data?.status === 'ready' && data.unlocked ? data.pays : {};
    const more =
      extra.value &&
      extra.value.uid === user.value?.uid &&
      extra.value.generation === generation.value
        ? extra.value.pays
        : {};
    return { ...base, ...more };
  });

  const knownEssentialSkills = computed<EssentialSkillsSlice>(() => {
    const data = read.data.value;
    const base: EssentialSkillsSlice =
      data?.status === 'ready' && data.unlocked ? data.essentialSkills : { labels: {}, jobs: {} };
    const cache = keepGoingCache.value;
    const answers =
      cache && cache.uid === user.value?.uid && cache.generation === generation.value
        ? Object.values(cache.bySoc)
        : [];
    return answers.reduce(
      (all, answer) =>
        answer.status === 'ready' ? mergeEssentialSkills(all, answer.essentialSkills) : all,
      base
    );
  });

  const addPays = (more: PathPays): void => {
    const uid = user.value?.uid;
    if (!uid) {
      return;
    }
    const kept = extra.value?.uid === uid && extra.value.generation === generation.value;
    extra.value = {
      uid,
      generation: generation.value,
      pays: { ...(kept ? extra.value!.pays : {}), ...more }
    };
  };

  const token = async (): Promise<string> => {
    await auth?.authStateReady();
    if (!user.value) {
      throw Object.assign(new Error('signed out'), { statusCode: 401 });
    }
    return freshIdToken(user.value);
  };

  // the header pill and History follow the balance; a failed refresh keeps the old figure
  const refreshCredits = (): void => {
    loadCredits(true).catch(() => undefined);
  };

  const clearCareerPaths = (): void => {
    generation.value += 1;
    extra.value = null;
    keepGoingCache.value = null;
    previousChosenPath.value = null;
    read.clear();
  };

  const keepGoing = async (soc: string): Promise<KeepGoingResponse> => {
    const uid = user.value?.uid;
    const cache = keepGoingCache.value;
    const fresh = cache && cache.uid === uid && cache.generation === generation.value;
    if (fresh && cache.bySoc[soc]) {
      return cache.bySoc[soc];
    }
    const asked = generation.value;
    const result = await $fetch<KeepGoingResponse>('/api/account/paths/keep-going', {
      query: { soc },
      headers: { Authorization: `Bearer ${await token()}` }
    });
    if (uid && generation.value === asked) {
      const keep = keepGoingCache.value;
      const bySoc = keep && keep.uid === uid && keep.generation === asked ? keep.bySoc : {};
      keepGoingCache.value = { uid, generation: asked, bySoc: { ...bySoc, [soc]: result } };
    }
    return result;
  };

  const postKept = async (
    body: { socs: string[] } | { socCode?: string; remove: string[] }
  ): Promise<KeptResult> => {
    const result = await $fetch<KeptResult>('/api/account/paths/kept', {
      method: 'POST',
      body,
      headers: { Authorization: `Bearer ${await token()}` }
    });
    const data = read.data.value;
    if ('socCode' in body) {
      // from a report, which names its tree: it may be this one, so the paths load again
      read.clear();
    } else if (data?.status === 'ready' && data.unlocked) {
      read.set({ ...data, keptPathKeys: result.keptPathKeys, keptCount: result.keptCount });
    }
    return result;
  };

  // jobs being fetched now, so a second reveal of the same jobs doesn't ask twice
  const pending = new Set<string>();
  const loadPays = async (socs: readonly string[]): Promise<void> => {
    const wanted = [...new Set(socs)].filter((soc) => !pays.value[soc] && !pending.has(soc));
    if (!wanted.length) {
      return;
    }
    wanted.forEach((soc) => pending.add(soc));
    const asked = generation.value;
    try {
      const result = await $fetch<{ pays: PathPays }>('/api/account/paths/pay', {
        query: { socs: wanted.join(',') },
        headers: { Authorization: `Bearer ${await token()}` }
      });
      if (generation.value === asked) {
        addPays(result.pays);
      }
    } catch {
      // the steps show "No typical pay figure" until the next reveal asks again
    } finally {
      wanted.forEach((soc) => pending.delete(soc));
    }
  };

  const unlockPaths = async (expectedCost: number): Promise<void> => {
    let result: CareerPathsResponse & { creditsBalance?: number; alreadyUnlocked?: boolean };
    try {
      // the server reads the job group from the account; the body is only the price shown. An
      // unknown result: comparing Nitro's typed routes with the response type overflows
      const answer: unknown = await $fetch('/api/account/paths/unlock', {
        method: 'POST',
        body: { expectedCost },
        headers: { Authorization: `Bearer ${await token()}` }
      });
      result = answer as typeof result;
    } catch (error) {
      const reason = cvErrorReason(error);
      // short of credits: show the real balance so the panel offers Top up; a new price: show it
      if (reason === 'insufficient-credits' || reason === 'price-changed') {
        refreshCredits();
      }
      throw error;
    }
    const { creditsBalance, alreadyUnlocked: _, ...paths } = result;
    read.set(paths);
    if (typeof creditsBalance === 'number') {
      setBalance(creditsBalance);
      refreshCredits();
    }
  };

  const postChosen = async (
    body: { socs: string[] } | { clear: true }
  ): Promise<CareerPathView | null> => {
    const result = await $fetch<{ chosenPath: CareerPathView | null; pays: PathPays }>(
      '/api/account/paths/chosen',
      { method: 'POST', body, headers: { Authorization: `Bearer ${await token()}` } }
    );
    const data = read.data.value;
    if (data?.status === 'ready' && data.unlocked) {
      const before = data.chosenPath;
      const key = (path: CareerPathView | null): string =>
        path?.steps.map((step) => step.soc).join('>') ?? '';
      // "Keep it" for the path a new choice replaced, unless it is kept already
      previousChosenPath.value =
        before && result.chosenPath && key(before) !== key(result.chosenPath)
          ? data.keptPathKeys.includes(key(before))
            ? null
            : before
          : null;
      read.set({ ...data, chosenPath: result.chosenPath });
    }
    addPays(result.pays);
    return result.chosenPath;
  };

  return {
    careerPaths: read.data,
    loaded: read.loaded,
    loading: read.loading,
    loadCareerPaths: read.load,
    clearCareerPaths,
    errorMessage: read.errorMessage,
    viewMode,
    setViewMode: (mode): void => {
      viewMode.value = mode;
      writeBrowserStorage(PATH_VIEW_STORAGE_KEY, mode);
    },
    webDirection,
    setWebDirection: (direction): void => {
      webDirection.value = direction;
      writeBrowserStorage(PATH_DIRECTION_STORAGE_KEY, direction);
    },
    filters,
    previousFilters,
    setFilters: (next): void => {
      // a tap that changes nothing (the pay-cut already picked) keeps the Undo there is
      if (PATH_FILTER_KEYS.every((key) => next[key] === filters.value[key])) {
        return;
      }
      previousFilters.value = { ...filters.value };
      storeFilters({ ...next });
    },
    undoFilters: (): void => {
      if (previousFilters.value) {
        storeFilters(previousFilters.value);
        previousFilters.value = null;
      }
    },
    clearFilters: (): void => {
      previousFilters.value = null;
      storeFilters({ ...DEFAULT_PATH_FILTERS });
    },
    pays,
    loadPays,
    unlockPaths,
    saveChosenPath: (socs) => postChosen({ socs: [...socs] }),
    clearChosenPath: async (): Promise<void> => {
      await postChosen({ clear: true });
    },
    keepGoing,
    knownEssentialSkills,
    keepPath: async (socs): Promise<KeptResult> => {
      const result = await postKept({ socs: [...socs] });
      const kept = previousChosenPath.value?.steps.map((step) => step.soc).join('>');
      if (kept && result.keptPathKeys.includes(kept)) {
        previousChosenPath.value = null;
      }
      return result;
    },
    removeKeptPath: (socCode, socs) => postKept({ ...(socCode && { socCode }), remove: [...socs] }),
    previousChosenPath,
    dismissPreviousChosenPath: (): void => {
      previousChosenPath.value = null;
    },
    markDived: (
      socCode,
      socs,
      diveId,
      endJobTitle,
      plannedMoves = socs.length,
      totalTime = null
    ): void => {
      const data = read.data.value;
      // another tree's plan (from an older report) leaves this page as it is
      if (data?.status !== 'ready' || !data.unlocked || data.socCode !== socCode) {
        return;
      }
      const key = routeKey(socs);
      // a path kept free is kept by its plan now, as the server moves it: a slot of the five frees
      const freedSlot = data.keptPathKeys.includes(key) && !data.paidKeptKeys.includes(key);
      read.set({
        ...data,
        keptPathKeys: data.keptPathKeys.includes(key)
          ? data.keptPathKeys
          : [...data.keptPathKeys, key],
        keptCount: freedSlot ? Math.max(0, data.keptCount - 1) : data.keptCount,
        paidKeptKeys: data.paidKeptKeys.includes(key)
          ? data.paidKeptKeys
          : [...data.paidKeptKeys, key],
        dives: {
          ...data.dives,
          [key]: {
            diveId,
            endJobTitle,
            plannedMoves,
            totalMoves: socs.length,
            // a rewrite that isn't the favourite keeps the time shown
            totalTime: totalTime ?? data.dives[key]?.totalTime ?? null
          }
        }
      });
      // the path they replaced is kept by its plan now: Keep it has nothing left to do
      if (
        previousChosenPath.value &&
        routeKey(previousChosenPath.value.steps.map((s) => s.soc)) === key
      ) {
        previousChosenPath.value = null;
      }
    },
    actionError: (error, action): string => {
      const reason = cvErrorReason(error);
      const known = reason && ACTION_ERRORS[reason];
      if (known) {
        return t(known, cvErrorParams(error), cvErrorCount(error));
      }
      // a save keeps the specific answers (too many tries, offline) and says what failed otherwise
      const key = cvErrorKey(error);
      return t(
        action === 'save' && key === 'account.consumer.errors.unexpected'
          ? 'account.paths.errors.save'
          : key
      );
    }
  };
};

/** The remembered filters, or all off when there are none or they can't be read. */
const readStoredFilters = (): PathTreeFilters => {
  const stored = readBrowserStorage(PATH_FILTERS_STORAGE_KEY);
  if (!stored) {
    return { ...DEFAULT_PATH_FILTERS };
  }
  try {
    return parsePathFilters(JSON.parse(stored));
  } catch {
    return { ...DEFAULT_PATH_FILTERS };
  }
};
