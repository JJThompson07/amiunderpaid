import { computed, ref, type Ref, watch } from 'vue';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { AdvertComparison } from '../../../shared/utils/jobComparison';
import type { JobListing } from '../../../shared/utils/market-data';

type FakeUser = {
  uid: string;
  emailVerified: boolean;
  getIdToken: ReturnType<typeof vi.fn>;
  getIdTokenResult: ReturnType<typeof vi.fn>;
};
const fakeUser = (): FakeUser => ({
  uid: 'u1',
  emailVerified: true,
  getIdToken: vi.fn(async () => 'id-token'),
  getIdTokenResult: vi.fn(async () => ({ token: 'id-token', claims: { email_verified: true } }))
});
const user: { value: FakeUser | null } = { value: null };
const auth = { authStateReady: vi.fn(async () => undefined) };
vi.mock('vuefire', () => ({
  useCurrentUser: (): typeof user => user,
  useFirebaseAuth: (): typeof auth => auth
}));

const fetchMock = vi.fn();
vi.stubGlobal('$fetch', fetchMock);
let enabled = true;
vi.stubGlobal('useRuntimeConfig', () => ({ public: { consumerAccountsEnabled: enabled } }));
vi.stubGlobal('useSiteFetchHeaders', () => ({}));
vi.stubGlobal('ref', ref);
vi.stubGlobal('computed', computed);
vi.stubGlobal('watch', watch);

const { useJobComparisons } = await import('../useJobComparisons');

const listing = (id: number, extra: Partial<JobListing> = {}): JobListing =>
  ({
    id,
    title: `Job ${id}`,
    location: { display_name: 'Leeds', area: ['Leeds'] },
    salary_min: 50000,
    salary_max: 60000,
    ...extra
  }) as JobListing;

const comparison = (overrides: Partial<AdvertComparison>): AdvertComparison => ({
  placeKind: 'region',
  regionGss: 'E12000003',
  regionName: 'Yorkshire and The Humber',
  isMove: true,
  advertPay: 60000,
  takeHomeDiffMonthly: 100,
  payDiffAnnual: 2000,
  afterRentDiffMonthly: 300,
  afterRentReason: null,
  typicalAnnual: 55000,
  typicalNational: false,
  typicalRegionName: 'Yorkshire and The Humber',
  typicalDiffAnnual: 5000,
  typicalReason: null,
  ...overrides
});

const READY = {
  supported: true,
  status: 'ready',
  resolvedSoc: '2134',
  you: { salary: 58000, workRegion: 'London', livingRegion: 'South East' },
  comparisons: {
    '1': comparison({ payDiffAnnual: 2000, afterRentDiffMonthly: 300 }),
    '2': comparison({ payDiffAnnual: 9000, afterRentDiffMonthly: 100, isMove: false }),
    '3': null,
    '4': comparison({ payDiffAnnual: -1000, afterRentDiffMonthly: -50 })
  }
};

type Setup = {
  api: ReturnType<typeof useJobComparisons>;
  exact: Ref<JobListing[]>;
  similar: Ref<JobListing[]>;
};
const setup = (overrides: Record<string, unknown> = {}): Setup => {
  const exact = ref([listing(1), listing(2), listing(3, { salary_min: 0, salary_max: 0 })]);
  const similar = ref([listing(4), listing(1)]);
  const api = useJobComparisons({
    country: () => 'uk',
    title: () => ' Software developer ',
    soc: () => undefined,
    exact: () => exact.value,
    similar: () => similar.value,
    ...overrides
  });
  return { api, exact, similar };
};

beforeEach(() => {
  vi.clearAllMocks();
  enabled = true;
  user.value = fakeUser();
  fetchMock.mockResolvedValue(READY);
});

describe('useJobComparisons', () => {
  it('stays off when signed out, switched off or not UK, without calling the server', async () => {
    user.value = null;
    const signedOut = setup();
    await signedOut.api.reload();
    expect(signedOut.api.status.value).toBe('off');

    user.value = fakeUser();
    enabled = false;
    const off = setup();
    await off.api.reload();
    expect(off.api.status.value).toBe('off');

    enabled = true;
    const usa = setup({ country: () => 'usa' });
    await usa.api.reload();
    expect(usa.api.status.value).toBe('off');
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('posts each advert once, with the login and the site headers, then shows comparisons', async () => {
    const { api } = setup();
    await api.reload();
    expect(fetchMock).toHaveBeenCalledWith('/api/account/job-comparisons', {
      method: 'POST',
      headers: { Authorization: 'Bearer id-token' },
      body: {
        country: 'UK',
        title: 'Software developer',
        soc: null,
        socResolved: false,
        overrideSalary: null,
        items: [
          { id: '1', locationName: 'Leeds', salaryMin: 50000, salaryMax: 60000 },
          { id: '2', locationName: 'Leeds', salaryMin: 50000, salaryMax: 60000 },
          { id: '3', locationName: 'Leeds', salaryMin: null, salaryMax: null },
          { id: '4', locationName: 'Leeds', salaryMin: 50000, salaryMax: 60000 }
        ]
      }
    });
    expect(api.status.value).toBe('ready');
    expect(api.active.value).toBe(true);
    expect(api.comparisonFor(listing(2))?.payDiffAnnual).toBe(9000);
    expect(api.comparisonFor(listing(3))).toBeNull();
    expect(api.baseline.value).toEqual(READY.you);
  });

  it('sends the page match back on later calls, so the title is matched once', async () => {
    const { api } = setup();
    await api.reload();
    await api.reload();
    expect(fetchMock.mock.calls[1]![1].body).toMatchObject({ soc: '2134', socResolved: true });
  });

  it('passes a valid code from the jobs response on the first call', async () => {
    const { api } = setup({ soc: () => '2136' });
    await api.reload();
    expect(fetchMock.mock.calls[0]![1].body).toMatchObject({ soc: '2136', socResolved: false });
    const bad = setup({ soc: () => 'abc' });
    await bad.api.reload();
    expect(fetchMock.mock.calls[1]![1].body).toMatchObject({ soc: null });
  });

  it('matches again when the page picks another occupation for the same title', async () => {
    let soc = '2134';
    const { api } = setup({ soc: () => soc });
    await api.reload();
    await api.reload();
    expect(fetchMock.mock.calls[1]![1].body).toMatchObject({ soc: '2134', socResolved: true });
    soc = '2136';
    await api.reload();
    expect(fetchMock.mock.calls[2]![1].body).toMatchObject({ soc: '2136', socResolved: false });
  });

  it('keeps one odd advert from getting the whole request refused', async () => {
    const odd = listing(9, {
      salary_min: 50000,
      salary_max: 50_000_000,
      location: { display_name: 'x'.repeat(300), area: [] }
    } as Partial<JobListing>);
    const { api } = setup({ exact: () => [odd], similar: () => [] });
    await api.reload();
    expect(fetchMock.mock.calls[0]![1].body.items).toEqual([
      { id: '9', locationName: 'x'.repeat(200), salaryMin: 50000, salaryMax: null }
    ]);
  });

  it('keeps the last figures on the cards while a new figure is compared', async () => {
    const { api } = setup();
    await api.reload();
    let answer: (value: unknown) => void = () => undefined;
    fetchMock.mockImplementationOnce(() => new Promise((resolve) => (answer = resolve)));
    const pending = api.reload();
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
    expect(api.status.value).toBe('loading');
    expect(api.active.value).toBe(true);
    expect(api.comparisonFor(listing(2))?.payDiffAnnual).toBe(9000);
    answer(READY);
    await pending;
    expect(api.status.value).toBe('ready');
  });

  it('clears the figures when it fails, so none show stale', async () => {
    const { api } = setup();
    await api.reload();
    fetchMock.mockRejectedValueOnce(new Error('503'));
    await api.reload();
    expect(api.active.value).toBe(false);
    expect(api.baseline.value).toBeNull();
    expect(api.comparisonFor(listing(2))).toBeNull();
  });

  it('sends a figure typed for the visit', async () => {
    const { api } = setup({ overrideSalary: () => 70000 });
    await api.reload();
    expect(fetchMock.mock.calls[0]![1].body.overrideSalary).toBe(70000);
  });

  it('filters and sorts each group on its own, with salary-less adverts last', async () => {
    const { api } = setup();
    await api.reload();
    expect(api.exact.value.map((item) => item.listing.id)).toEqual([1, 2, 3]);
    api.sortMode.value = 'biggest_rise';
    expect(api.exact.value.map((item) => item.listing.id)).toEqual([2, 1, 3]);
    expect(api.similar.value.map((item) => item.listing.id)).toEqual([1, 4]);
    api.filter.value = 'pays_more';
    expect(api.exact.value.map((item) => item.listing.id)).toEqual([2, 1]);
    expect(api.similar.value.map((item) => item.listing.id)).toEqual([1]);
  });

  it('sums up both groups together', async () => {
    const { api } = setup();
    await api.reload();
    expect(api.summary.value.total).toBe(5);
    expect(api.summary.value.biggestPayRise).toBe(9000);
    expect(api.summary.value.mostAfterRent?.listing.id).toBe(1);
  });

  it('works with no similar group', async () => {
    const { api } = setup({ similar: undefined });
    await api.reload();
    expect(api.similar.value).toEqual([]);
    expect(api.summary.value.total).toBe(3);
  });

  it('stays off with no adverts, and for an account with no salary', async () => {
    const empty = setup({ exact: () => [], similar: () => [] });
    await empty.api.reload();
    expect(empty.api.status.value).toBe('off');
    fetchMock.mockResolvedValueOnce({ supported: true, status: 'missing_salary' });
    const noSalary = setup();
    await noSalary.api.reload();
    expect(noSalary.api.status.value).toBe('off');
    expect(noSalary.api.comparisonFor(listing(1))).toBeNull();
  });

  it('stays off when the user signs out while the call waits', async () => {
    const { api } = setup();
    auth.authStateReady.mockImplementationOnce(async () => {
      user.value = null;
    });
    await api.reload();
    expect(api.status.value).toBe('off');
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('shows the adverts as usual when the call fails', async () => {
    fetchMock.mockRejectedValueOnce(new Error('503'));
    const { api } = setup();
    await api.reload();
    expect(api.status.value).toBe('error');
    expect(api.active.value).toBe(false);
  });

  it('ignores an answer overtaken by a newer call', async () => {
    let resolveFirst: (value: unknown) => void = () => undefined;
    fetchMock.mockImplementationOnce(() => new Promise((resolve) => (resolveFirst = resolve)));
    const { api } = setup();
    const first = api.reload();
    await api.reload();
    resolveFirst({ supported: false });
    await first;
    expect(api.status.value).toBe('ready');
  });

  it('ignores a failure overtaken by a newer call', async () => {
    let rejectFirst: (error: unknown) => void = () => undefined;
    fetchMock.mockImplementationOnce(() => new Promise((_, reject) => (rejectFirst = reject)));
    const { api } = setup();
    const first = api.reload();
    await api.reload();
    rejectFirst(new Error('late'));
    await first;
    expect(api.status.value).toBe('ready');
  });
});
