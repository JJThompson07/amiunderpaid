import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { computed, ref, type Ref } from 'vue';
import { DEFAULT_TOOL_COSTS } from '~~/shared/utils/credits';
import type { PathDiveJobView } from '~~/shared/utils/pathDive';

const credits = {
  costFor: vi.fn((): number => 1),
  loadCredits: vi.fn(async (): Promise<undefined> => undefined),
  toolCosts: computed(() => DEFAULT_TOOL_COSTS)
};
vi.mock('../useConsumerCredits', () => ({
  useConsumerCredits: (): typeof credits => credits
}));
const markDived = vi.fn();
const loadCareerPaths = vi.fn(async (): Promise<undefined> => undefined);
vi.mock('../useCareerPaths', () => ({
  useCareerPaths: (): { markDived: typeof markDived; loadCareerPaths: typeof loadCareerPaths } => ({
    markDived,
    loadCareerPaths
  })
}));
const clearReports = vi.fn();
vi.mock('../useConsumerReports', () => ({
  useConsumerReports: (): { clearReports: typeof clearReports } => ({ clearReports })
}));
const user = ref<{ uid: string } | null>({ uid: 'u1' });
vi.mock('vuefire', () => ({
  useCurrentUser: (): typeof user => user,
  useFirebaseAuth: (): { authStateReady: () => Promise<undefined> } => ({
    authStateReady: async (): Promise<undefined> => undefined
  })
}));
vi.mock('~/helpers/idToken', () => ({ freshIdToken: async (): Promise<string> => 'id-token' }));
vi.stubGlobal('useI18n', () => ({
  t: (key: string, params?: Record<string, unknown>): string =>
    params && Object.keys(params).length ? `t:${key}:${JSON.stringify(params)}` : `t:${key}`
}));
vi.stubGlobal('computed', computed);
const fetchMock = vi.fn();
vi.stubGlobal('$fetch', fetchMock);
const states = new Map<string, Ref<unknown>>();
vi.stubGlobal('useState', (key: string, init: () => unknown) => {
  if (!states.has(key)) {
    states.set(key, ref(init()));
  }
  return states.get(key);
});

const { PATH_DIVE_MIN_SECONDS_LEFT, PATH_DIVE_POLL_MS, usePathDive } =
  await import('../usePathDive');

const NOW = Date.parse('2026-12-31T12:00:00.000Z');
const job = (extra: Partial<PathDiveJobView> = {}): PathDiveJobView => ({
  jobId: 'j1',
  socCode: '2134',
  socs: ['2133', '1137'],
  segmentLengths: [2],
  diveId: '2134__2133_1137',
  endJobTitle: 'Job 1137',
  isRewrite: false,
  isExtend: false,
  plannedMoves: 2,
  previousPlannedMoves: null,
  movesToWrite: 2,
  status: 'writing',
  stage: 'reading_cv',
  usesCvProfile: null,
  errorReason: null,
  startedAt: new Date(NOW).toISOString(),
  dismissed: false,
  kind: 'dive',
  compare: null,
  totalTime: null,
  ...extra
});
const auth = { headers: { Authorization: 'Bearer id-token' } };
const httpError = (reason: string, extra: Record<string, unknown> = {}): Error =>
  Object.assign(new Error(reason), { data: { data: { reason, ...extra } } });

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
  states.clear();
  vi.clearAllMocks();
  // queued answers a test left unused don't reach the next
  fetchMock.mockReset();
  user.value = { uid: 'u1' };
  credits.costFor.mockReturnValue(1);
});

afterEach(() => {
  usePathDive().clearPathDive();
  vi.useRealTimers();
});

describe('usePathDive (openspec paths-dive)', () => {
  it('reads the job once, and polls only while the plan is written', async () => {
    fetchMock.mockResolvedValueOnce({ job: job() });
    const dive = usePathDive();
    await dive.loadStatus();
    expect(fetchMock).toHaveBeenCalledWith('/api/account/paths/dive/status', auth);
    expect(dive.job.value?.status).toBe('writing');
    expect(dive.visible.value).toBe(true);

    fetchMock.mockResolvedValueOnce({ job: job({ stage: 'writing_actions' }) });
    await vi.advanceTimersByTimeAsync(PATH_DIVE_POLL_MS);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(dive.job.value?.stage).toBe('writing_actions');

    fetchMock.mockResolvedValueOnce({ job: job({ status: 'ready', stage: null }) });
    await vi.advanceTimersByTimeAsync(PATH_DIVE_POLL_MS);
    expect(dive.job.value?.status).toBe('ready');
    // ready: the path is dived on the page, and the balance and reports load again
    expect(markDived).toHaveBeenCalledWith(
      '2134',
      ['2133', '1137'],
      '2134__2133_1137',
      'Job 1137',
      2,
      null
    );
    expect(loadCareerPaths).not.toHaveBeenCalled();
    expect(clearReports).toHaveBeenCalled();
    expect(credits.loadCredits).toHaveBeenCalledWith(true);
    await vi.advanceTimersByTimeAsync(PATH_DIVE_POLL_MS * 3);
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  it('marks nothing for a plan that was ready before it was read', async () => {
    fetchMock.mockResolvedValueOnce({ job: job({ status: 'ready', stage: null }) });
    const dive = usePathDive();
    await dive.loadStatus();
    expect(markDived).not.toHaveBeenCalled();
    expect(dive.visible.value).toBe(true);
  });

  it('keeps polling after a failed read while the plan is written', async () => {
    fetchMock.mockResolvedValueOnce({ job: job() });
    const dive = usePathDive();
    await dive.loadStatus();
    fetchMock.mockRejectedValueOnce(new Error('offline'));
    await vi.advanceTimersByTimeAsync(PATH_DIVE_POLL_MS);
    fetchMock.mockResolvedValueOnce({ job: job({ status: 'failed', stage: null }) });
    await vi.advanceTimersByTimeAsync(PATH_DIVE_POLL_MS);
    expect(dive.job.value?.status).toBe('failed');
  });

  it('starts a dive at the price shown, sending the whole route', async () => {
    fetchMock.mockResolvedValueOnce({ job: job() });
    const dive = usePathDive();
    await expect(
      dive.startDive({ socs: ['2133', '1137', '1150'], segmentLengths: [2, 1] })
    ).resolves.toMatchObject({ jobId: 'j1' });
    expect(fetchMock).toHaveBeenCalledWith('/api/account/paths/dive', {
      method: 'POST',
      body: {
        socs: ['2133', '1137', '1150'],
        segmentLengths: [2, 1],
        rewrite: false,
        plannedMoves: 3,
        expectedCost: 1
      },
      ...auth
    });
    expect(credits.costFor).toHaveBeenCalledWith('define_your_path_dive', 3);
  });

  it('plans the first moves chosen at their price (openspec paths-dive-length)', async () => {
    credits.costFor.mockReturnValue(2);
    fetchMock.mockResolvedValueOnce({ job: job() });
    const socs = ['2133', '1137', '1150', '1151', '1152'];
    await usePathDive().startDive({ socs, segmentLengths: [2, 3], plannedMoves: 3 });
    expect(fetchMock.mock.calls[0]![1]).toMatchObject({
      body: { socs, plannedMoves: 3, expectedCost: 2 }
    });
    expect(fetchMock.mock.calls[0]![1].body).not.toHaveProperty('extend');
    expect(credits.costFor).toHaveBeenCalledWith('define_your_path_dive', 3);
  });

  it('extends a plan for the gap in price, and rewrites one at its length’s full price', async () => {
    fetchMock.mockResolvedValue({ job: job() });
    const socs = Array.from({ length: 12 }, (_, index) => `${2100 + index}`);
    const dive = usePathDive();
    // 5 moves cost 2, 12 cost 4: the gap is 2
    await dive.startDive({
      socs,
      segmentLengths: [3, 3, 3, 3],
      plannedMoves: 12,
      extend: true,
      currentPlannedMoves: 5
    });
    expect(fetchMock.mock.calls[0]![1]).toMatchObject({
      body: { plannedMoves: 12, extend: true, rewrite: false, expectedCost: 2 }
    });
    credits.costFor.mockReturnValue(3);
    await dive.startDive({ socs, segmentLengths: [3, 3, 3, 3], rewrite: true, plannedMoves: 10 });
    const rewrite = fetchMock.mock.calls[1]![1].body as Record<string, unknown>;
    expect(credits.costFor).toHaveBeenCalledWith('define_your_path_dive', 10);
    expect(rewrite).toMatchObject({ rewrite: true, expectedCost: 3 });
    // the server keeps the plan's own length
    expect(rewrite).not.toHaveProperty('plannedMoves');
  });

  it('sends an older tree’s job group and a rewrite when asked', async () => {
    fetchMock.mockResolvedValueOnce({ job: job({ isRewrite: true }) });
    await usePathDive().startDive({
      socCode: '2136',
      socs: ['2133'],
      segmentLengths: [1],
      rewrite: true
    });
    expect(fetchMock.mock.calls[0]![1]).toMatchObject({
      body: { socCode: '2136', rewrite: true }
    });
  });

  it.each([
    ['insufficient-credits', 'credits'],
    ['price-changed', 'credits'],
    ['dive-in-progress', 'status'],
    ['paths-locked', 'nothing']
  ])('on a %s refusal, loads the %s again and passes the error on', async (reason, reloads) => {
    fetchMock.mockRejectedValueOnce(httpError(reason));
    fetchMock.mockResolvedValueOnce({ job: job({ jobId: 'other' }) });
    const dive = usePathDive();
    await expect(dive.startDive({ socs: ['2133'], segmentLengths: [1] })).rejects.toThrow(reason);
    await vi.advanceTimersByTimeAsync(0);
    expect(credits.loadCredits).toHaveBeenCalledTimes(reloads === 'credits' ? 1 : 0);
    expect(fetchMock).toHaveBeenCalledTimes(reloads === 'status' ? 2 : 1);
  });

  it('words each refusal, a new price with its count, and anything else by status', () => {
    const dive = usePathDive();
    expect(dive.errorMessage(httpError('price-changed', { cost: 2 }))).toBe(
      't:account.paths.errors.price-changed:{"cost":2}'
    );
    expect(dive.errorMessage(httpError('dive-in-progress'))).toBe(
      't:account.paths.errors.dive-in-progress'
    );
    expect(dive.errorMessage(Object.assign(new Error('x'), { statusCode: 429 }))).toBe(
      't:account.consumer.errors.rate-limited'
    );
  });

  it('hides the toast while writing without stopping it, and shows it again when ready', async () => {
    fetchMock.mockResolvedValueOnce({ job: job() });
    const dive = usePathDive();
    await dive.loadStatus();
    dive.hide();
    expect(dive.visible.value).toBe(false);
    fetchMock.mockResolvedValueOnce({ job: job({ status: 'ready', stage: null }) });
    await vi.advanceTimersByTimeAsync(PATH_DIVE_POLL_MS);
    expect(dive.visible.value).toBe(true);
  });

  it('closes a finished job at once and lets the server remember it', async () => {
    fetchMock.mockResolvedValueOnce({ job: job({ status: 'ready', stage: null }) });
    const dive = usePathDive();
    await dive.loadStatus();
    let answer: (value: unknown) => void = () => undefined;
    fetchMock.mockReturnValueOnce(new Promise((resolve) => (answer = resolve)));
    const closing = dive.dismiss();
    await vi.advanceTimersByTimeAsync(0);
    expect(dive.visible.value).toBe(false);
    answer({ job: job({ status: 'ready', stage: null, dismissed: true }) });
    await closing;
    expect(fetchMock).toHaveBeenLastCalledWith('/api/account/paths/dive/dismiss', {
      method: 'POST',
      ...auth
    });
  });

  it('keeps a plan started while a close or a status read was still answering', async () => {
    fetchMock.mockResolvedValueOnce({ job: job({ status: 'ready', stage: null }) });
    const dive = usePathDive();
    await dive.loadStatus();
    // they close the finished toast and start another plan before the close answers
    let answerClose: (value: unknown) => void = () => undefined;
    fetchMock.mockReturnValueOnce(new Promise((resolve) => (answerClose = resolve)));
    const closing = dive.dismiss();
    await vi.advanceTimersByTimeAsync(0);
    fetchMock.mockResolvedValueOnce({ job: job({ jobId: 'j2' }) });
    await dive.startDive({ socs: ['2133'], segmentLengths: [1] });
    answerClose({ job: job({ status: 'ready', stage: null, dismissed: true }) });
    await closing;
    expect(dive.job.value).toMatchObject({ jobId: 'j2', status: 'writing' });

    // a status read that was asked before a new start is out of date when it answers
    let answerStatus: (value: unknown) => void = () => undefined;
    fetchMock.mockReturnValueOnce(new Promise((resolve) => (answerStatus = resolve)));
    const reading = dive.loadStatus();
    await vi.advanceTimersByTimeAsync(0);
    dive.clearPathDive();
    answerStatus({ job: job({ jobId: 'j1', status: 'ready', stage: null }) });
    await reading;
    expect(dive.job.value).toBeNull();
  });

  it('never dismisses a job still writing, or none', async () => {
    const dive = usePathDive();
    await dive.dismiss();
    fetchMock.mockResolvedValueOnce({ job: job() });
    await dive.loadStatus();
    await dive.dismiss();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('tries a failed dive again on the same route, a rewrite as a rewrite', async () => {
    const dive = usePathDive();
    await expect(dive.retry()).resolves.toBeNull();
    fetchMock.mockResolvedValueOnce({
      job: job({ status: 'failed', stage: null, isRewrite: true, socCode: '2136' })
    });
    await dive.loadStatus();
    fetchMock.mockResolvedValueOnce({ job: job({ jobId: 'j2' }) });
    await expect(dive.retry()).resolves.toMatchObject({ jobId: 'j2' });
    expect(fetchMock.mock.calls[1]![1]).toMatchObject({
      body: { socCode: '2136', socs: ['2133', '1137'], segmentLengths: [2], rewrite: true }
    });
  });

  it('tries a failed extension again as an extension, for the same gap', async () => {
    const socs = Array.from({ length: 6 }, (_, index) => `${2100 + index}`);
    const dive = usePathDive();
    fetchMock.mockResolvedValueOnce({
      job: job({
        status: 'failed',
        stage: null,
        socs,
        segmentLengths: [3, 3],
        isExtend: true,
        plannedMoves: 6,
        previousPlannedMoves: 5,
        movesToWrite: 1
      })
    });
    await dive.loadStatus();
    fetchMock.mockResolvedValueOnce({ job: job({ jobId: 'j2' }) });
    await dive.retry();
    // 5 moves cost 2, 6 cost 3
    expect(fetchMock.mock.calls[1]![1]).toMatchObject({
      body: { socs, plannedMoves: 6, extend: true, expectedCost: 1 }
    });
  });

  it('counts the time left down from the start, never past the stage’s own, never to zero', async () => {
    const dive = usePathDive();
    expect(dive.secondsLeft.value).toBeNull();
    // two moves: 20 s + 4 s a move to write, and a little to read first
    fetchMock.mockResolvedValueOnce({ job: job() });
    await dive.loadStatus();
    expect(dive.secondsLeft.value).toBe(33);
    vi.setSystemTime(NOW + 10_000);
    fetchMock.mockResolvedValueOnce({ job: job({ stage: 'writing_actions' }) });
    await vi.advanceTimersByTimeAsync(PATH_DIVE_POLL_MS);
    expect(dive.secondsLeft.value).toBe(21);
    vi.setSystemTime(NOW + 600_000);
    fetchMock.mockResolvedValueOnce({ job: job({ stage: 'checking_over' }) });
    await vi.advanceTimersByTimeAsync(PATH_DIVE_POLL_MS);
    expect(dive.secondsLeft.value).toBe(PATH_DIVE_MIN_SECONDS_LEFT);
  });

  it('gives a longer plan longer to write, counting only the moves it writes', async () => {
    const socs = Array.from({ length: 15 }, (_, index) => `${2100 + index}`);
    fetchMock.mockResolvedValueOnce({ job: job({ socs, plannedMoves: 15, movesToWrite: 15 }) });
    const dive = usePathDive();
    await dive.loadStatus();
    expect(dive.secondsLeft.value).toBe(85);
    // an extension from 13 to 15 moves writes 2: as long as a 2-move plan
    fetchMock.mockResolvedValueOnce({
      job: job({ jobId: 'j2', socs, isExtend: true, previousPlannedMoves: 13, movesToWrite: 2 })
    });
    await dive.loadStatus();
    expect(dive.secondsLeft.value).toBe(33);
  });

  it('shows another user nothing, and is cleared on sign-out', async () => {
    fetchMock.mockResolvedValueOnce({ job: job() });
    const dive = usePathDive();
    await dive.loadStatus();
    user.value = { uid: 'u2' };
    expect(dive.job.value).toBeNull();
    user.value = { uid: 'u1' };
    dive.clearPathDive();
    expect(dive.job.value).toBeNull();
    await vi.advanceTimersByTimeAsync(PATH_DIVE_POLL_MS);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('reads one plan, and saves its favourite version for the report too', async () => {
    const detail = { id: '2134__2133_1137', favouriteVersion: 2 };
    fetchMock.mockResolvedValueOnce(detail).mockResolvedValueOnce(detail);
    const dive = usePathDive();
    await expect(dive.loadDive('2134__2133_1137')).resolves.toBe(detail);
    expect(fetchMock).toHaveBeenLastCalledWith('/api/account/paths/dive/2134__2133_1137', auth);
    expect(clearReports).not.toHaveBeenCalled();
    await expect(dive.setFavourite('2134__2133_1137', 2)).resolves.toBe(detail);
    expect(fetchMock).toHaveBeenLastCalledWith('/api/account/paths/dive/2134__2133_1137', {
      method: 'PATCH',
      body: { favouriteVersion: 2 },
      ...auth
    });
    expect(clearReports).toHaveBeenCalledOnce();
  });

  describe('a detailed comparison summary (openspec paths-compare)', () => {
    const COMPARE = {
      socsA: ['2133', '1137'],
      segmentLengthsA: [2],
      socsB: ['2133', '1137', '1150'],
      segmentLengthsB: [2, 1],
      endTitleA: 'Job 1137',
      endTitleB: 'Job 1150'
    };
    const compareJob = (extra: Partial<PathDiveJobView> = {}): PathDiveJobView =>
      job({ kind: 'compare', compare: COMPARE, diveId: 'c1', ...extra });

    it('starts one at the price shown, sending both whole routes', async () => {
      fetchMock.mockResolvedValueOnce({ job: compareJob() });
      const dive = usePathDive();
      await expect(
        dive.startCompare({
          socCode: '2136',
          a: { socs: COMPARE.socsA, segmentLengths: COMPARE.segmentLengthsA },
          b: { socs: COMPARE.socsB, segmentLengths: COMPARE.segmentLengthsB }
        })
      ).resolves.toMatchObject({ kind: 'compare' });
      expect(fetchMock).toHaveBeenCalledWith('/api/account/paths/compare', {
        method: 'POST',
        body: {
          socCode: '2136',
          a: { socs: ['2133', '1137'], segmentLengths: [2] },
          b: { socs: ['2133', '1137', '1150'], segmentLengths: [2, 1] },
          rewrite: false,
          expectedCost: 1
        },
        ...auth
      });
      expect(credits.costFor).toHaveBeenCalledWith('define_your_path_compare');
      expect(dive.job.value?.kind).toBe('compare');
    });

    it('shows the balance again when refused for credits, and the running job when busy', async () => {
      const dive = usePathDive();
      const route = { socs: ['1'], segmentLengths: [1] };
      fetchMock.mockRejectedValueOnce(httpError('insufficient-credits'));
      await expect(dive.startCompare({ a: route, b: route })).rejects.toThrow();
      expect(credits.loadCredits).toHaveBeenCalledWith(true);
      fetchMock.mockRejectedValueOnce(httpError('dive-in-progress'));
      fetchMock.mockResolvedValueOnce({ job: job() });
      await expect(dive.startCompare({ a: route, b: route, rewrite: true })).rejects.toThrow();
      await vi.advanceTimersByTimeAsync(0);
      expect(fetchMock).toHaveBeenLastCalledWith('/api/account/paths/dive/status', auth);
      expect(dive.errorMessage(httpError('compare-already-exists'))).toBe(
        't:account.paths.errors.compare-already-exists'
      );
    });

    it('reads the paths again when it is ready, instead of marking a plan', async () => {
      fetchMock.mockResolvedValueOnce({ job: compareJob() });
      const dive = usePathDive();
      await dive.loadStatus();
      fetchMock.mockResolvedValueOnce({ job: compareJob({ status: 'ready', stage: null }) });
      await vi.advanceTimersByTimeAsync(PATH_DIVE_POLL_MS);
      expect(loadCareerPaths).toHaveBeenCalledWith(true);
      expect(markDived).not.toHaveBeenCalled();
      expect(clearReports).toHaveBeenCalled();
    });

    it('counts down its own, shorter time', async () => {
      fetchMock.mockResolvedValueOnce({ job: compareJob() });
      const dive = usePathDive();
      await dive.loadStatus();
      expect(dive.secondsLeft.value).toBe(12);
    });

    it('tries a failed one again with the same pair, a rewrite as a rewrite', async () => {
      fetchMock.mockResolvedValueOnce({
        job: compareJob({ status: 'failed', stage: null, isRewrite: true, socCode: '2136' })
      });
      const dive = usePathDive();
      await dive.loadStatus();
      fetchMock.mockResolvedValueOnce({ job: compareJob({ jobId: 'j2' }) });
      await dive.retry();
      expect(fetchMock.mock.calls[1]![0]).toBe('/api/account/paths/compare');
      expect(fetchMock.mock.calls[1]![1]).toMatchObject({
        body: {
          socCode: '2136',
          a: { socs: COMPARE.socsA },
          b: { socs: COMPARE.socsB, segmentLengths: [2, 1] },
          rewrite: true
        }
      });
    });

    it('reads one, and saves its favourite version for the report too', async () => {
      const detail = { id: 'a b', favouriteVersion: 2 };
      fetchMock.mockResolvedValueOnce(detail).mockResolvedValueOnce(detail);
      const dive = usePathDive();
      await expect(dive.loadComparison('a b')).resolves.toBe(detail);
      expect(fetchMock).toHaveBeenLastCalledWith('/api/account/paths/compare/a%20b', auth);
      await expect(dive.setCompareFavourite('a b', 2)).resolves.toBe(detail);
      expect(fetchMock).toHaveBeenLastCalledWith('/api/account/paths/compare/a%20b', {
        method: 'PATCH',
        body: { favouriteVersion: 2 },
        ...auth
      });
      expect(clearReports).toHaveBeenCalledOnce();
    });
  });

  it('needs a signed-in user', async () => {
    user.value = null;
    await expect(usePathDive().loadStatus()).rejects.toMatchObject({ statusCode: 401 });
  });
});
