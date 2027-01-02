import { beforeEach, describe, expect, it, vi } from 'vitest';
import { computed, ref, type Ref } from 'vue';
import { DEFAULT_PATH_FILTERS } from '~~/shared/utils/skills';
import type { CareerPathsResponse } from '~~/shared/utils/skills';

const read = {
  data: ref<CareerPathsResponse | null>(null),
  loaded: { value: false },
  loading: { value: false },
  load: vi.fn(),
  clear: vi.fn(),
  set: vi.fn((value: CareerPathsResponse) => {
    read.data.value = value;
  }),
  errorMessage: vi.fn()
};
const useAccountRead = vi.fn(() => read);
vi.mock('../useAccountRead', () => ({ useAccountRead }));
const credits = {
  loadCredits: vi.fn(async (): Promise<undefined> => undefined),
  setBalance: vi.fn()
};
vi.mock('../useConsumerCredits', () => ({
  useConsumerCredits: (): typeof credits => credits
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

// useState as Nuxt runs it: one value per key, made by the init the first time
const states = new Map<string, Ref<unknown>>();
vi.stubGlobal('useState', (key: string, init: () => unknown) => {
  if (!states.has(key)) {
    states.set(key, ref(init()));
  }
  return states.get(key);
});

const store = new Map<string, string>();
let blocked = false;
const storage = {
  getItem: vi.fn((key: string) => {
    if (blocked) {
      throw new Error('blocked');
    }
    return store.get(key) ?? null;
  }),
  setItem: vi.fn((key: string, value: string) => {
    if (blocked) {
      throw new Error('blocked');
    }
    store.set(key, value);
  })
};
vi.stubGlobal('window', { localStorage: storage });

const {
  PATH_DIRECTION_STORAGE_KEY,
  PATH_FILTERS_STORAGE_KEY,
  PATH_VIEW_STORAGE_KEY,
  useCareerPaths
} = await import('../useCareerPaths');

describe('useCareerPaths', () => {
  beforeEach(() => {
    states.clear();
    store.clear();
    blocked = false;
    vi.clearAllMocks();
    read.data.value = null;
    user.value = { uid: 'u1' };
  });

  it('reads the stored choices over defaults a server render sent in the payload', () => {
    // what a server render leaves: the defaults and an unset flag, with no init run here
    states.set('paths-view-mode', ref('web'));
    states.set('paths-web-direction', ref('down'));
    states.set('paths-view-synced', ref(false));
    store.set(PATH_VIEW_STORAGE_KEY, 'list');
    store.set(PATH_DIRECTION_STORAGE_KEY, 'across');
    const paths = useCareerPaths();
    expect(paths.viewMode.value).toBe('list');
    expect(paths.webDirection.value).toBe('across');
    // read once: a later change in this visit isn't undone by the next call
    paths.setViewMode('web');
    store.set(PATH_VIEW_STORAGE_KEY, 'list');
    expect(useCareerPaths().viewMode.value).toBe('web');
  });

  it('is the shared account read of GET /api/account/paths, under its own key', () => {
    const paths = useCareerPaths();
    expect(useAccountRead).toHaveBeenCalledWith('consumer-career-paths', '/api/account/paths');
    expect(paths).toMatchObject({
      careerPaths: read.data,
      loaded: read.loaded,
      loading: read.loading,
      loadCareerPaths: read.load,
      errorMessage: read.errorMessage
    });
    paths.clearCareerPaths();
    expect(read.clear).toHaveBeenCalled();
  });

  it('starts on the web, down, with nothing stored', () => {
    const paths = useCareerPaths();
    expect(paths.viewMode.value).toBe('web');
    expect(paths.webDirection.value).toBe('down');
  });

  it('remembers both choices and reads them back on the next visit', () => {
    const first = useCareerPaths();
    first.setViewMode('list');
    first.setWebDirection('across');
    expect(store.get(PATH_VIEW_STORAGE_KEY)).toBe('list');
    expect(store.get(PATH_DIRECTION_STORAGE_KEY)).toBe('across');
    // a second caller on the same page shares the choice
    expect(useCareerPaths().viewMode.value).toBe('list');
    states.clear();
    const next = useCareerPaths();
    expect(next.viewMode.value).toBe('list');
    expect(next.webDirection.value).toBe('across');
  });

  it('ignores a stored value it does not know', () => {
    store.set(PATH_VIEW_STORAGE_KEY, 'tree');
    store.set(PATH_DIRECTION_STORAGE_KEY, 'sideways');
    const paths = useCareerPaths();
    expect(paths.viewMode.value).toBe('web');
    expect(paths.webDirection.value).toBe('down');
  });

  it('still switches for the visit when storage is blocked', () => {
    blocked = true;
    const paths = useCareerPaths();
    expect(paths.viewMode.value).toBe('web');
    paths.setViewMode('list');
    paths.setWebDirection('across');
    expect(paths.viewMode.value).toBe('list');
    expect(paths.webDirection.value).toBe('across');
  });

  // --- 6d-2a (openspec paths-unlock) -----------------------------------------------------------

  const READY_BASE = {
    status: 'ready' as const,
    socCode: '2134',
    country: 'uk' as const,
    currency: 'GBP' as const,
    workAreaName: 'Leeds',
    jobTitle: 'Developer',
    jobGroupTitle: 'Programmers',
    userPay: 40000,
    paths: [],
    moreRoutes: 0,
    moreEndJobs: 0
  };
  const UNLOCKED: CareerPathsResponse = {
    ...READY_BASE,
    unlocked: true,
    freeFromTree: false,
    families: {},
    tree: { j: {}, r: [], startPay: 45000 },
    pays: { A: { typicalPay: 50000, national: false } },
    chosenPath: null,
    essentialSkills: { labels: {}, jobs: {} },
    cvMatchedSkillIds: null,
    keptPathKeys: [],
    keptCount: 0,
    dives: {},
    paidKeptKeys: [],
    extraKeptPaths: [],
    comparisons: {}
  };
  const CHOSEN = {
    steps: [],
    label: 'good' as const,
    weakestOverlap: 0.3,
    endPay: 1,
    gainOverUserPct: null
  };
  const httpError = (statusCode: number, reason?: string): Error =>
    Object.assign(new Error('x'), { statusCode, data: { data: { reason } } });

  it('marks a path dived when its plan is ready, on their current tree only (openspec paths-dive)', () => {
    const paths = useCareerPaths();
    read.data.value = { ...UNLOCKED, keptPathKeys: ['A>B', 'E'], keptCount: 2 };
    paths.markDived('2134', ['A', 'B'], '2134__A_B', 'Job B');
    paths.markDived('2134', ['C'], '2134__C', 'Job C');
    // a rewrite of a plan they have changes nothing
    paths.markDived('2134', ['A', 'B'], '2134__A_B', 'Job B');
    expect(read.data.value).toMatchObject({
      keptPathKeys: ['A>B', 'E', 'C'],
      // A>B was kept free and is kept by its plan now, outside the five; C was never in them
      keptCount: 1,
      dives: {
        'A>B': { diveId: '2134__A_B', endJobTitle: 'Job B', plannedMoves: 2, totalMoves: 2 },
        C: { diveId: '2134__C', endJobTitle: 'Job C', plannedMoves: 1, totalMoves: 1 }
      }
    });
    // a part plan, then extended (openspec paths-dive-length): how much it covers follows it
    paths.markDived('2134', ['F', 'G', 'H', 'I'], '2134__F_G_H_I', 'Job I', 3);
    expect(read.data.value).toMatchObject({
      dives: { 'F>G>H>I': { plannedMoves: 3, totalMoves: 4 } }
    });
    paths.markDived('2134', ['F', 'G', 'H', 'I'], '2134__F_G_H_I', 'Job I', 4);
    expect(read.data.value).toMatchObject({
      keptCount: 1,
      dives: { 'F>G>H>I': { plannedMoves: 4, totalMoves: 4 } }
    });
    // its favourite's rough time shows at once (openspec paths-compare); a rewrite that isn't the
    // favourite keeps the time shown; a path kept for a comparison is already outside the five
    paths.markDived('2134', ['C'], '2134__C', 'Job C', 1, '1 to 2 years');
    paths.markDived('2134', ['C'], '2134__C', 'Job C', 1, null);
    expect(read.data.value).toMatchObject({
      paidKeptKeys: ['A>B', 'C', 'F>G>H>I'],
      dives: { C: { totalTime: '1 to 2 years' } }
    });
    read.data.value = { ...UNLOCKED, keptPathKeys: ['K'], keptCount: 0, paidKeptKeys: ['K'] };
    paths.markDived('2134', ['K'], '2134__K', 'Job K');
    expect(read.data.value).toMatchObject({ keptCount: 0, paidKeptKeys: ['K'] });
    read.set.mockClear();
    paths.markDived('2136', ['D'], '2136__D', 'Job D');
    read.data.value = { ...READY_BASE, unlocked: false };
    paths.markDived('2134', ['D'], '2134__D', 'Job D');
    expect(read.set).not.toHaveBeenCalled();
  });

  it('drops Keep it for a replaced path that gets a plan, not for another', () => {
    const paths = useCareerPaths();
    read.data.value = { ...UNLOCKED };
    states.get('consumer-career-paths-previous-chosen')!.value = {
      ...CHOSEN,
      steps: [{ soc: 'A' }]
    };
    paths.markDived('2134', ['B'], '2134__B', 'Job B');
    expect(paths.previousChosenPath.value).not.toBeNull();
    paths.markDived('2134', ['A'], '2134__A', 'Job A');
    expect(paths.previousChosenPath.value).toBeNull();
  });

  it('words the dive’s refusals on the paths page', () => {
    const paths = useCareerPaths();
    expect(paths.actionError(httpError(409, 'cannot-remove-paid-path'))).toBe(
      't:account.paths.errors.cannot-remove-paid-path'
    );
    expect(paths.actionError(httpError(409, 'cannot-remove-dived-path'))).toBe(
      't:account.paths.errors.cannot-remove-dived-path'
    );
  });

  it('remembers the filters, reads them back once in the browser, and undoes the last change', () => {
    const paths = useCareerPaths();
    expect(paths.filters.value).toEqual(DEFAULT_PATH_FILTERS);
    paths.setFilters({ ...DEFAULT_PATH_FILTERS, noManagement: true });
    paths.setFilters({ ...DEFAULT_PATH_FILTERS, noManagement: true, maxPayCut: 0.2 });
    // tapping the pay cut already picked changes nothing, so the Undo stays
    paths.setFilters({ ...DEFAULT_PATH_FILTERS, noManagement: true, maxPayCut: 0.2 });
    expect(paths.previousFilters.value).toEqual({ ...DEFAULT_PATH_FILTERS, noManagement: true });
    expect(JSON.parse(store.get(PATH_FILTERS_STORAGE_KEY)!)).toMatchObject({ maxPayCut: 0.2 });
    paths.undoFilters();
    expect(paths.filters.value).toEqual({ ...DEFAULT_PATH_FILTERS, noManagement: true });
    expect(paths.previousFilters.value).toBeNull();
    paths.undoFilters();
    expect(paths.filters.value.noManagement).toBe(true);
    // a server render's payload, then the browser: the stored filters win
    states.clear();
    states.set('paths-filters', ref({ ...DEFAULT_PATH_FILTERS }));
    states.set('paths-view-synced', ref(false));
    expect(useCareerPaths().filters.value.noManagement).toBe(true);
    paths.clearFilters();
    expect(JSON.parse(store.get(PATH_FILTERS_STORAGE_KEY)!)).toEqual(DEFAULT_PATH_FILTERS);
  });

  it.each(['not json', JSON.stringify({ maxPayCut: 0.15, noManagement: 'yes' })])(
    'reads a broken stored filter value %s as all off',
    (value) => {
      store.set(PATH_FILTERS_STORAGE_KEY, value);
      expect(useCareerPaths().filters.value).toEqual(DEFAULT_PATH_FILTERS);
    }
  );

  it('fetches pay only for jobs it lacks, keeps it per user, and forgets it on a clear', async () => {
    read.data.value = UNLOCKED;
    const paths = useCareerPaths();
    expect(paths.pays.value).toEqual(
      UNLOCKED.status === 'ready' && UNLOCKED.unlocked && UNLOCKED.pays
    );
    fetchMock.mockResolvedValueOnce({ pays: { B: { typicalPay: 60000, national: true } } });
    await Promise.all([paths.loadPays(['A', 'B', 'B']), paths.loadPays(['B'])]);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock).toHaveBeenCalledWith('/api/account/paths/pay', {
      query: { socs: 'B' },
      headers: { Authorization: 'Bearer id-token' }
    });
    expect(paths.pays.value.B).toEqual({ typicalPay: 60000, national: true });
    await paths.loadPays(['A', 'B']);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    user.value = { uid: 'u2' };
    expect(paths.pays.value.B).toBeUndefined();
    user.value = { uid: 'u1' };
    paths.clearCareerPaths();
    expect(paths.pays.value.B).toBeUndefined();
  });

  it('drops pay that arrives after a clear, and shrugs off a failed fetch', async () => {
    read.data.value = UNLOCKED;
    const paths = useCareerPaths();
    let answer: (value: unknown) => void = () => undefined;
    fetchMock.mockReturnValueOnce(new Promise((resolve) => (answer = resolve)));
    const loading = paths.loadPays(['C']);
    await Promise.resolve();
    paths.clearCareerPaths();
    answer({ pays: { C: { typicalPay: 1, national: false } } });
    await loading;
    expect(paths.pays.value.C).toBeUndefined();
    fetchMock.mockRejectedValueOnce(new Error('down'));
    await expect(paths.loadPays(['C'])).resolves.toBeUndefined();
    user.value = null;
    await expect(paths.loadPays(['D'])).resolves.toBeUndefined();
  });

  it('unlocks, keeps the new paths and shows the new balance at once', async () => {
    const paths = useCareerPaths();
    fetchMock.mockResolvedValueOnce({ ...UNLOCKED, creditsBalance: 9, alreadyUnlocked: false });
    await paths.unlockPaths(1);
    // only the price the page showed: the server reads everything else from the account
    expect(fetchMock).toHaveBeenCalledWith('/api/account/paths/unlock', {
      method: 'POST',
      body: { expectedCost: 1 },
      headers: { Authorization: 'Bearer id-token' }
    });
    expect(read.set).toHaveBeenCalledWith(UNLOCKED);
    expect(credits.setBalance).toHaveBeenCalledWith(9);
    expect(credits.loadCredits).toHaveBeenCalledWith(true);
  });

  it('refreshes the balance when short of credits, and passes other errors on', async () => {
    const paths = useCareerPaths();
    fetchMock.mockRejectedValueOnce(httpError(402, 'insufficient-credits'));
    await expect(paths.unlockPaths(1)).rejects.toMatchObject({ statusCode: 402 });
    expect(credits.loadCredits).toHaveBeenCalledWith(true);
    credits.loadCredits.mockClear();
    // a new price: reloaded, so the panel shows it
    fetchMock.mockRejectedValueOnce(httpError(409, 'price-changed'));
    await expect(paths.unlockPaths(1)).rejects.toMatchObject({ statusCode: 409 });
    expect(credits.loadCredits).toHaveBeenCalledWith(true);
    credits.loadCredits.mockClear();
    fetchMock.mockRejectedValueOnce(httpError(503));
    await expect(paths.unlockPaths(1)).rejects.toMatchObject({ statusCode: 503 });
    expect(credits.loadCredits).not.toHaveBeenCalled();
    fetchMock.mockResolvedValueOnce({ ...UNLOCKED });
    await paths.unlockPaths(1);
    expect(credits.setBalance).not.toHaveBeenCalled();
    user.value = null;
    await expect(paths.unlockPaths(1)).rejects.toMatchObject({ statusCode: 401 });
  });

  it('saves and clears the chosen path on the unlocked paths, keeping its pay', async () => {
    read.data.value = UNLOCKED;
    const paths = useCareerPaths();
    fetchMock.mockResolvedValueOnce({
      chosenPath: CHOSEN,
      pays: { Z: { typicalPay: 70000, national: false } }
    });
    await expect(paths.saveChosenPath(['Z'])).resolves.toEqual(CHOSEN);
    expect(fetchMock).toHaveBeenCalledWith('/api/account/paths/chosen', {
      method: 'POST',
      body: { socs: ['Z'] },
      headers: { Authorization: 'Bearer id-token' }
    });
    expect(read.data.value).toMatchObject({ chosenPath: CHOSEN });
    expect(paths.pays.value.Z).toEqual({ typicalPay: 70000, national: false });
    fetchMock.mockResolvedValueOnce({ chosenPath: null, pays: {} });
    await paths.clearChosenPath();
    expect(fetchMock).toHaveBeenLastCalledWith('/api/account/paths/chosen', {
      method: 'POST',
      body: { clear: true },
      headers: { Authorization: 'Bearer id-token' }
    });
    expect(read.data.value).toMatchObject({ chosenPath: null });
    // nothing unlocked to put it on: the answer alone
    read.data.value = { status: 'missing_job_group' };
    fetchMock.mockResolvedValueOnce({ chosenPath: CHOSEN, pays: {} });
    await paths.saveChosenPath(['Z']);
    expect(read.data.value).toEqual({ status: 'missing_job_group' });
  });

  it('words its errors for the paths page, falling back to the shared messages', () => {
    const paths = useCareerPaths();
    expect(paths.actionError(httpError(402, 'insufficient-credits'))).toBe(
      't:account.paths.errors.insufficient-credits'
    );
    expect(paths.actionError(httpError(403, 'paths-locked'))).toBe(
      't:account.paths.errors.paths-locked'
    );
    expect(paths.actionError(httpError(429))).toBe('t:account.consumer.errors.rate-limited');
    expect(
      paths.actionError({ statusCode: 409, data: { data: { reason: 'price-changed', cost: 2 } } })
    ).toBe('t:account.paths.errors.price-changed:{"cost":2}');
    // a save: its own words for an unexpected failure, the specific ones otherwise
    expect(paths.actionError(new Error('boom'), 'save')).toBe('t:account.paths.errors.save');
    expect(paths.actionError(httpError(429), 'save')).toBe(
      't:account.consumer.errors.rate-limited'
    );
    expect(paths.actionError(httpError(402, 'insufficient-credits'), 'save')).toBe(
      't:account.paths.errors.insufficient-credits'
    );
  });

  // --- 6d-2b (openspec paths-gaps-and-report) ---------------------------------------------------

  const pathOf = (socs: string[]): typeof CHOSEN & { steps: { soc: string }[] } =>
    ({ ...CHOSEN, steps: socs.map((soc) => ({ soc })) }) as never;

  it('asks Keep going once per job, per user, until a clear', async () => {
    const paths = useCareerPaths();
    const answer = { status: 'no_links', soc: '2133', title: 'Analysts' };
    fetchMock.mockResolvedValue(answer);
    await expect(paths.keepGoing('2133')).resolves.toEqual(answer);
    await paths.keepGoing('2133');
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock).toHaveBeenCalledWith('/api/account/paths/keep-going', {
      query: { soc: '2133' },
      headers: { Authorization: 'Bearer id-token' }
    });
    await paths.keepGoing('2135');
    expect(fetchMock).toHaveBeenCalledTimes(2);
    user.value = { uid: 'u2' };
    await paths.keepGoing('2133');
    expect(fetchMock).toHaveBeenCalledTimes(3);
    paths.clearCareerPaths();
    await paths.keepGoing('2133');
    expect(fetchMock).toHaveBeenCalledTimes(4);
  });

  it('knows every job’s skills the page has, the tree’s and each Keep going answer’s (paths-compare)', async () => {
    const paths = useCareerPaths();
    expect(paths.knownEssentialSkills.value).toEqual({ labels: {}, jobs: {} });
    read.data.value = {
      ...UNLOCKED,
      essentialSkills: { labels: { a: 'Code' }, jobs: { '2133': ['a'] } }
    };
    fetchMock
      .mockResolvedValueOnce({
        status: 'ready',
        soc: '2133',
        title: 'Analysts',
        basePay: null,
        mayBeTopOfPath: false,
        paths: [],
        essentialSkills: { labels: { b: 'Lead' }, jobs: { '1150': ['b'] } }
      })
      .mockResolvedValueOnce({ status: 'no_links', soc: '1150', title: 'X' });
    await paths.keepGoing('2133');
    await paths.keepGoing('1150');
    expect(paths.knownEssentialSkills.value).toEqual({
      labels: { a: 'Code', b: 'Lead' },
      jobs: { '2133': ['a'], '1150': ['b'] }
    });
    // another user's answers never count
    user.value = { uid: 'u2' };
    expect(paths.knownEssentialSkills.value.jobs).toEqual({ '2133': ['a'] });
  });

  it('drops a Keep going answer that arrives after a clear, and keeps none signed out', async () => {
    const paths = useCareerPaths();
    let resolve: (value: unknown) => void = () => undefined;
    fetchMock.mockReturnValueOnce(new Promise((done) => (resolve = done)));
    const asked = paths.keepGoing('2133');
    await Promise.resolve();
    paths.clearCareerPaths();
    resolve({ status: 'no_links', soc: '2133', title: 'A' });
    await asked;
    fetchMock.mockResolvedValue({ status: 'no_links', soc: '2133', title: 'B' });
    await expect(paths.keepGoing('2133')).resolves.toMatchObject({ title: 'B' });
    user.value = null;
    await expect(paths.keepGoing('2133')).rejects.toMatchObject({ statusCode: 401 });
  });

  it('keeps and removes paths on the current tree, keeping the page in step', async () => {
    read.data.value = UNLOCKED;
    const paths = useCareerPaths();
    fetchMock.mockResolvedValueOnce({ socCode: '2134', keptPathKeys: ['Z'], keptCount: 1 });
    await paths.keepPath(['Z']);
    expect(fetchMock).toHaveBeenCalledWith('/api/account/paths/kept', {
      method: 'POST',
      body: { socs: ['Z'] },
      headers: { Authorization: 'Bearer id-token' }
    });
    expect(read.data.value).toMatchObject({ keptPathKeys: ['Z'], keptCount: 1 });
    fetchMock.mockResolvedValueOnce({ socCode: '2134', keptPathKeys: [], keptCount: 0 });
    await paths.removeKeptPath(null, ['Z']);
    expect(fetchMock).toHaveBeenLastCalledWith('/api/account/paths/kept', {
      method: 'POST',
      body: { remove: ['Z'] },
      headers: { Authorization: 'Bearer id-token' }
    });
    expect(read.data.value).toMatchObject({ keptCount: 0 });
    read.data.value = { status: 'missing_job_group' };
    fetchMock.mockResolvedValueOnce({ socCode: '2134', keptPathKeys: ['Z'], keptCount: 1 });
    await paths.keepPath(['Z']);
    expect(read.data.value).toEqual({ status: 'missing_job_group' });
  });

  it('loads the paths again after a removal from a report, which names its tree', async () => {
    read.data.value = UNLOCKED;
    const paths = useCareerPaths();
    fetchMock.mockResolvedValueOnce({ socCode: '2136', keptPathKeys: [], keptCount: 0 });
    await paths.removeKeptPath('2136', ['Z']);
    expect(fetchMock).toHaveBeenCalledWith('/api/account/paths/kept', {
      method: 'POST',
      body: { socCode: '2136', remove: ['Z'] },
      headers: { Authorization: 'Bearer id-token' }
    });
    expect(read.clear).toHaveBeenCalled();
  });

  it('offers Keep it for a replaced chosen path, unless it is kept, and forgets it', async () => {
    read.data.value = { ...UNLOCKED, chosenPath: pathOf(['A']) };
    const paths = useCareerPaths();
    fetchMock.mockResolvedValueOnce({ chosenPath: pathOf(['B']), pays: {} });
    await paths.saveChosenPath(['B']);
    expect(paths.previousChosenPath.value?.steps).toEqual([{ soc: 'A' }]);
    // keeping it takes the offer away
    fetchMock.mockResolvedValueOnce({ socCode: '2134', keptPathKeys: ['A'], keptCount: 1 });
    await paths.keepPath(['A']);
    expect(paths.previousChosenPath.value).toBeNull();
    // a kept path isn't offered again; choosing the same path offers nothing
    fetchMock.mockResolvedValueOnce({ chosenPath: pathOf(['C']), pays: {} });
    read.data.value = { ...UNLOCKED, chosenPath: pathOf(['A']), keptPathKeys: ['A'] };
    await paths.saveChosenPath(['C']);
    expect(paths.previousChosenPath.value).toBeNull();
    fetchMock.mockResolvedValueOnce({ chosenPath: pathOf(['C']), pays: {} });
    await paths.saveChosenPath(['C']);
    expect(paths.previousChosenPath.value).toBeNull();
    // keeping another path leaves the offer; dismissing and clearing forget it
    read.data.value = { ...UNLOCKED, chosenPath: pathOf(['D']) };
    fetchMock.mockResolvedValueOnce({ chosenPath: pathOf(['E']), pays: {} });
    await paths.saveChosenPath(['E']);
    fetchMock.mockResolvedValueOnce({ socCode: '2134', keptPathKeys: ['X'], keptCount: 1 });
    await paths.keepPath(['X']);
    expect(paths.previousChosenPath.value).not.toBeNull();
    paths.dismissPreviousChosenPath();
    expect(paths.previousChosenPath.value).toBeNull();
    read.data.value = { ...UNLOCKED, chosenPath: pathOf(['D']) };
    fetchMock.mockResolvedValueOnce({ chosenPath: pathOf(['E']), pays: {} });
    await paths.saveChosenPath(['E']);
    paths.clearCareerPaths();
    expect(paths.previousChosenPath.value).toBeNull();
  });

  it('words the cap on kept paths', () => {
    expect(useCareerPaths().actionError(httpError(409, 'kept-paths-limit'))).toBe(
      't:account.paths.errors.kept-paths-limit'
    );
  });
});
