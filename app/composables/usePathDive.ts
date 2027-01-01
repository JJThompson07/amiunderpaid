// The path dive's job in the browser (openspec paths-dive, design §4): "How do I get here?" starts
// it, and the toast in the layout follows it from page to page. The job lives in Firestore, so a
// reload or another device sees it: this reads `GET /api/account/paths/dive/status` once on load
// and every 2.5 s only while a plan is being written. When it turns ready, the paths page marks
// the path dived and the credits and reports load again, so nothing shows the old state.
// A detailed comparison summary (openspec paths-compare) runs in the same job slot and toast:
// when it's ready, the paths load again so both paths show as kept and the pair as bought.
import type { ComputedRef } from 'vue';
import { useCurrentUser, useFirebaseAuth } from 'vuefire';
import { cvErrorCount, cvErrorKey, cvErrorParams, cvErrorReason } from '~/helpers/cvErrorMessage';
import { freshIdToken } from '~/helpers/idToken';
import { extendDiveCostFor } from '~~/shared/utils/credits';
import {
  type PathCompareDetailResponse,
  type PathCompareRoute,
  pathCompareSecondsLeft
} from '~~/shared/utils/pathCompare';
import {
  type PathDiveDetailResponse,
  type PathDiveJobView,
  pathDiveSecondsLeft,
  type PathDiveStage,
  type PathDiveStatusResponse
} from '~~/shared/utils/pathDive';
import { useCareerPaths } from './useCareerPaths';
import { useConsumerCredits } from './useConsumerCredits';
import { useConsumerReports } from './useConsumerReports';

export const PATH_DIVE_POLL_MS = 2500;
/** The least time left the toast shows: a stage that runs over says "almost done", not zero. */
export const PATH_DIVE_MIN_SECONDS_LEFT = 5;

/** What starting a dive failed on, as the page words it. */
const DIVE_ERRORS: Record<string, string> = {
  'insufficient-credits': 'account.paths.errors.insufficient-credits',
  'email-verification-required': 'account.paths.errors.email-verification-required',
  'paths-locked': 'account.paths.errors.paths-locked',
  'price-changed': 'account.paths.errors.price-changed',
  'dive-in-progress': 'account.paths.errors.dive-in-progress',
  'dive-already-exists': 'account.paths.errors.dive-already-exists',
  'invalid-extension': 'account.paths.errors.invalid-extension',
  'compare-already-exists': 'account.paths.errors.compare-already-exists',
  'compare-not-found': 'account.paths.errors.compare-not-found'
};

export type StartCompareInput = {
  socCode?: string | null;
  a: PathCompareRoute;
  b: PathCompareRoute;
  /** A new version of the summary they have, at today's full price. */
  rewrite?: boolean;
};

export type StartDiveInput = {
  /** A tree from an older job group (its report); their current one when left out. */
  socCode?: string | null;
  socs: readonly string[];
  segmentLengths: readonly number[];
  /** A new version of the plan they have, at the full price of the moves it covers. */
  rewrite?: boolean;
  /**
   * How many moves from the start to plan (openspec paths-dive-length): the whole route when left
   * out. With `extend`, the longer plan the one they have grows to, for the gap in price; with
   * `rewrite`, the moves the plan covers, for its price.
   */
  plannedMoves?: number;
  extend?: boolean;
  /** An extension's moves planned now, for its gap price. */
  currentPlannedMoves?: number;
};

type JobState = { uid: string; job: PathDiveJobView | null } | null;

export type PathDiveApi = {
  /** Their dive job, the last one read; null before any, or for anyone but the user it was read for. */
  job: ComputedRef<PathDiveJobView | null>;
  /** The toast shows: a job not yet opened or closed, unless they hid it while it is written. */
  visible: ComputedRef<boolean>;
  /** Rough seconds left while writing, from the stage and the time since it started. */
  secondsLeft: ComputedRef<number | null>;
  loadStatus: () => Promise<void>;
  /** Starts a dive; a first one at the price shown, which the server checks again. */
  startDive: (input: StartDiveInput) => Promise<PathDiveJobView>;
  /**
   * Starts a detailed comparison summary of two paths (openspec paths-compare) at the price shown,
   * which the server checks again; the same toast follows it.
   */
  startCompare: (input: StartCompareInput) => Promise<PathDiveJobView>;
  /** One comparison with every version, free to open again. */
  loadComparison: (compareId: string) => Promise<PathCompareDetailResponse>;
  /** The version the comparison panel and the report show. */
  setCompareFavourite: (
    compareId: string,
    favouriteVersion: number
  ) => Promise<PathCompareDetailResponse>;
  /** Starts the failed job again: the same route (or pair), a rewrite if it was one. */
  retry: () => Promise<PathDiveJobView | null>;
  /** Hides the toast while the plan is written; the plan still finishes. */
  hide: () => void;
  /** The finished job's toast was opened or closed: it doesn't come back. */
  dismiss: () => Promise<void>;
  clearPathDive: () => void;
  /** One plan with every version, for the plan page. */
  loadDive: (diveId: string) => Promise<PathDiveDetailResponse>;
  /** The version the plan page, the report and its PDF show. */
  setFavourite: (diveId: string, favouriteVersion: number) => Promise<PathDiveDetailResponse>;
  /** A translated message for a start that was refused or failed. */
  errorMessage: (error: unknown) => string;
};

// one poll for the whole app, however many components use this (browser only)
let pollTimer: ReturnType<typeof setTimeout> | null = null;
const stopPolling = (): void => {
  if (pollTimer) {
    clearTimeout(pollTimer);
    pollTimer = null;
  }
};

export const usePathDive = (): PathDiveApi => {
  const auth = useFirebaseAuth();
  const user = useCurrentUser();
  const { t } = useI18n();
  const { costFor, loadCredits, toolCosts } = useConsumerCredits();
  const { markDived, loadCareerPaths } = useCareerPaths();
  const { clearReports } = useConsumerReports();
  const state = useState<JobState>('path-dive-job', () => null);
  // the job hidden while writing, for this visit only
  const hiddenJobId = useState<string | null>('path-dive-hidden', () => null);
  // when the last status came, for the time left (the server sends only when it started)
  const now = useState<number>('path-dive-now', () => Date.now());
  // bumped by every start, close and clear: an answer to a read made before one is out of date
  // and dropped, so a slow status or close can't put back the job a new start replaced
  const changes = useState<number>('path-dive-changes', () => 0);

  const job = computed(() =>
    state.value && state.value.uid === user.value?.uid ? state.value.job : null
  );

  const token = async (): Promise<string> => {
    await auth?.authStateReady();
    if (!user.value) {
      throw Object.assign(new Error('signed out'), { statusCode: 401 });
    }
    return freshIdToken(user.value);
  };

  const setJob = (next: PathDiveJobView | null): void => {
    const uid = user.value?.uid;
    if (!uid) {
      return;
    }
    const before = job.value;
    state.value = { uid, job: next };
    now.value = Date.now();
    // the plan is saved and charged: show it everywhere at once
    if (next?.status === 'ready' && before?.jobId === next.jobId && before.status === 'writing') {
      if (next.kind === 'compare') {
        // both paths are kept now and the pair is bought: read the paths again, in the background
        loadCareerPaths(true).catch(() => undefined);
      } else {
        markDived(
          next.socCode,
          next.socs,
          next.diveId,
          next.endJobTitle,
          next.plannedMoves,
          next.totalTime
        );
      }
      clearReports();
      loadCredits(true).catch(() => undefined);
    }
    if (next?.status === 'writing') {
      schedulePoll();
    } else {
      stopPolling();
    }
  };

  const loadStatus = async (): Promise<void> => {
    const asked = changes.value;
    const result = await $fetch<PathDiveStatusResponse>('/api/account/paths/dive/status', {
      headers: { Authorization: `Bearer ${await token()}` }
    });
    if (changes.value === asked) {
      setJob(result.job);
    }
  };

  function schedulePoll(): void {
    if (pollTimer || typeof window === 'undefined') {
      return;
    }
    pollTimer = setTimeout(() => {
      pollTimer = null;
      // a failed read tries again at the next tick; signing out stops it
      loadStatus().catch(() => {
        if (job.value?.status === 'writing') {
          schedulePoll();
        }
      });
    }, PATH_DIVE_POLL_MS);
  }

  /** The price the page showed: the gap for an extension, else the full price of the moves. */
  const expectedCostOf = (input: StartDiveInput, plannedMoves: number): number =>
    input.extend
      ? extendDiveCostFor(input.currentPlannedMoves ?? 0, plannedMoves, toolCosts.value)
      : costFor('define_your_path_dive', plannedMoves);

  /** What a refused start does on the page, for a plan or a comparison. */
  const afterRefusal = (error: unknown): void => {
    const reason = cvErrorReason(error);
    // short of credits: show the real balance so the page offers Top up; a new price: show it
    if (reason === 'insufficient-credits' || reason === 'price-changed') {
      loadCredits(true).catch(() => undefined);
    }
    // another job is running (a second tab): show it
    if (reason === 'dive-in-progress') {
      loadStatus().catch(() => undefined);
    }
  };

  const started = (next: PathDiveJobView): PathDiveJobView => {
    hiddenJobId.value = null;
    changes.value += 1;
    setJob(next);
    return next;
  };

  const startCompare = async (input: StartCompareInput): Promise<PathDiveJobView> => {
    try {
      const result = await $fetch<{ job: PathDiveJobView }>('/api/account/paths/compare', {
        method: 'POST',
        body: {
          ...(input.socCode && { socCode: input.socCode }),
          a: { socs: [...input.a.socs], segmentLengths: [...input.a.segmentLengths] },
          b: { socs: [...input.b.socs], segmentLengths: [...input.b.segmentLengths] },
          rewrite: input.rewrite === true,
          expectedCost: costFor('define_your_path_compare')
        },
        headers: { Authorization: `Bearer ${await token()}` }
      });
      return started(result.job);
    } catch (error) {
      afterRefusal(error);
      throw error;
    }
  };

  const startDive = async (input: StartDiveInput): Promise<PathDiveJobView> => {
    try {
      const plannedMoves = input.plannedMoves ?? input.socs.length;
      const result = await $fetch<{ job: PathDiveJobView }>('/api/account/paths/dive', {
        method: 'POST',
        body: {
          ...(input.socCode && { socCode: input.socCode }),
          socs: [...input.socs],
          segmentLengths: [...input.segmentLengths],
          rewrite: input.rewrite === true,
          // a rewrite is of the plan as it is: the server keeps its length
          ...(!input.rewrite && { plannedMoves }),
          ...(input.extend && { extend: true }),
          expectedCost: expectedCostOf(input, plannedMoves)
        },
        headers: { Authorization: `Bearer ${await token()}` }
      });
      return started(result.job);
    } catch (error) {
      afterRefusal(error);
      throw error;
    }
  };

  return {
    job,
    visible: computed(() => {
      const current = job.value;
      if (!current || current.dismissed) {
        return false;
      }
      return !(current.status === 'writing' && hiddenJobId.value === current.jobId);
    }),
    secondsLeft: computed(() => {
      const current = job.value;
      if (current?.status !== 'writing' || !current.stage) {
        return null;
      }
      const elapsed = (now.value - Date.parse(current.startedAt)) / 1000;
      // a comparison's own times; a plan's, only the moves this job writes (a part plan's, or an
      // extension's new ones)
      const moves = current.movesToWrite;
      const at = (stage: PathDiveStage): number =>
        current.kind === 'compare'
          ? pathCompareSecondsLeft(stage)
          : pathDiveSecondsLeft(stage, moves);
      return Math.max(
        PATH_DIVE_MIN_SECONDS_LEFT,
        Math.round(Math.min(at(current.stage), at('reading_cv') - elapsed))
      );
    }),
    loadStatus,
    startDive,
    startCompare,
    loadComparison: async (compareId: string): Promise<PathCompareDetailResponse> =>
      $fetch<PathCompareDetailResponse>(
        `/api/account/paths/compare/${encodeURIComponent(compareId)}`,
        { headers: { Authorization: `Bearer ${await token()}` } }
      ),
    setCompareFavourite: async (
      compareId: string,
      favouriteVersion: number
    ): Promise<PathCompareDetailResponse> => {
      const result = await $fetch<PathCompareDetailResponse>(
        `/api/account/paths/compare/${encodeURIComponent(compareId)}`,
        {
          method: 'PATCH',
          body: { favouriteVersion },
          headers: { Authorization: `Bearer ${await token()}` }
        }
      );
      // the report shows the favourite: read it again next time
      clearReports();
      return result;
    },
    loadDive: async (diveId: string): Promise<PathDiveDetailResponse> =>
      $fetch<PathDiveDetailResponse>(`/api/account/paths/dive/${encodeURIComponent(diveId)}`, {
        headers: { Authorization: `Bearer ${await token()}` }
      }),
    setFavourite: async (
      diveId: string,
      favouriteVersion: number
    ): Promise<PathDiveDetailResponse> => {
      const result = await $fetch<PathDiveDetailResponse>(
        `/api/account/paths/dive/${encodeURIComponent(diveId)}`,
        {
          method: 'PATCH',
          body: { favouriteVersion },
          headers: { Authorization: `Bearer ${await token()}` }
        }
      );
      // the report shows the favourite: read it again next time
      clearReports();
      return result;
    },
    retry: async (): Promise<PathDiveJobView | null> => {
      const current = job.value;
      if (current?.status !== 'failed') {
        return null;
      }
      if (current.kind === 'compare' && current.compare) {
        return startCompare({
          socCode: current.socCode,
          a: { socs: current.compare.socsA, segmentLengths: current.compare.segmentLengthsA },
          b: { socs: current.compare.socsB, segmentLengths: current.compare.segmentLengthsB },
          rewrite: current.isRewrite
        });
      }
      return startDive({
        socCode: current.socCode,
        socs: current.socs,
        segmentLengths: current.segmentLengths,
        rewrite: current.isRewrite,
        plannedMoves: current.plannedMoves,
        extend: current.isExtend,
        currentPlannedMoves: current.previousPlannedMoves ?? undefined
      });
    },
    hide: (): void => {
      hiddenJobId.value = job.value?.jobId ?? null;
    },
    dismiss: async (): Promise<void> => {
      const current = job.value;
      if (!current || current.status === 'writing') {
        return;
      }
      // closed at once; the server remembers it for the next page
      const asked = (changes.value += 1);
      setJob({ ...current, dismissed: true });
      const result = await $fetch<PathDiveStatusResponse>('/api/account/paths/dive/dismiss', {
        method: 'POST',
        headers: { Authorization: `Bearer ${await token()}` }
      });
      if (changes.value === asked) {
        setJob(result.job);
      }
    },
    clearPathDive: (): void => {
      changes.value += 1;
      stopPolling();
      state.value = null;
      hiddenJobId.value = null;
    },
    errorMessage: (error): string => {
      const reason = cvErrorReason(error);
      const known = reason && DIVE_ERRORS[reason];
      return known ? t(known, cvErrorParams(error), cvErrorCount(error)) : t(cvErrorKey(error));
    }
  };
};
