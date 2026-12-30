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
vi.stubGlobal('useI18n', () => ({ t: (key: string): string => `t:${key}` }));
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
    tree: { j: {}, r: [], startPay: 45000 },
    pays: { A: { typicalPay: 50000, national: false } },
    chosenPath: null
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
    await paths.unlockPaths();
    expect(fetchMock).toHaveBeenCalledWith('/api/account/paths/unlock', {
      method: 'POST',
      headers: { Authorization: 'Bearer id-token' }
    });
    expect(read.set).toHaveBeenCalledWith(UNLOCKED);
    expect(credits.setBalance).toHaveBeenCalledWith(9);
    expect(credits.loadCredits).toHaveBeenCalledWith(true);
  });

  it('refreshes the balance when short of credits, and passes other errors on', async () => {
    const paths = useCareerPaths();
    fetchMock.mockRejectedValueOnce(httpError(402, 'insufficient-credits'));
    await expect(paths.unlockPaths()).rejects.toMatchObject({ statusCode: 402 });
    expect(credits.loadCredits).toHaveBeenCalledWith(true);
    credits.loadCredits.mockClear();
    fetchMock.mockRejectedValueOnce(httpError(503));
    await expect(paths.unlockPaths()).rejects.toMatchObject({ statusCode: 503 });
    expect(credits.loadCredits).not.toHaveBeenCalled();
    fetchMock.mockResolvedValueOnce({ ...UNLOCKED });
    await paths.unlockPaths();
    expect(credits.setBalance).not.toHaveBeenCalled();
    user.value = null;
    await expect(paths.unlockPaths()).rejects.toMatchObject({ statusCode: 401 });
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
    // a save: its own words for an unexpected failure, the specific ones otherwise
    expect(paths.actionError(new Error('boom'), 'save')).toBe('t:account.paths.errors.save');
    expect(paths.actionError(httpError(429), 'save')).toBe(
      't:account.consumer.errors.rate-limited'
    );
    expect(paths.actionError(httpError(402, 'insufficient-credits'), 'save')).toBe(
      't:account.paths.errors.insufficient-credits'
    );
  });
});
