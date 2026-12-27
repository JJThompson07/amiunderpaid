import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ConsumerAccountProfile } from '../../../../shared/utils/consumerAccount';
import type { JobComparisonRequest } from '../jobComparisons';

vi.stubGlobal('createError', (input: { statusCode: number; statusMessage: string }) =>
  Object.assign(new Error(input.statusMessage), input)
);

const getGeoEconomics = vi.fn();
vi.mock('../../economics', () => ({ getGeoEconomics }));
const resolveRole = vi.fn();
vi.mock('../../engine/resolveRole', () => ({ resolveRole }));
const typicalPayFor = vi.fn();
vi.mock('../moneyAndPlace', () => ({ typicalPayFor }));
// a Reed or Jooble call from here would be a §9.9 breach: fail loudly if either is reached
vi.mock('../../reed', () => ({
  fetchReedData: (): never => {
    throw new Error('Reed must not be called');
  }
}));
vi.mock('../../jooble', () => ({
  fetchJoobleData: (): never => {
    throw new Error('Jooble must not be called');
  }
}));

const { MAX_COMPARISON_ITEMS, compareJobsForAccount, parseJobComparisonRequest } =
  await import('../jobComparisons');

const RENTS: Record<string, number> = {
  London: 2250,
  'South East': 1480,
  'North West': 1010,
  'Northern Ireland': 820
};

const account = (overrides: Partial<ConsumerAccountProfile> = {}): ConsumerAccountProfile =>
  ({
    uid: 'u1',
    country: 'uk',
    salary: 58000,
    location: 'London',
    locationGss: 'E12000007',
    homeLocation: 'South East',
    homeLocationGss: 'E12000008',
    liveWhereYouWork: false,
    studentLoan: 'plan2',
    pensionPct: 5,
    pensionMethod: 'salary_sacrifice',
    ...overrides
  }) as ConsumerAccountProfile;

const request = (overrides: Record<string, unknown> = {}): JobComparisonRequest =>
  parseJobComparisonRequest({
    country: 'UK',
    title: 'Software developer',
    items: [
      { id: 1, locationName: 'Manchester', salaryMin: 56000, salaryMax: 62000 },
      { id: 2, locationName: 'Reading', salaryMin: 55000, salaryMax: 60000 },
      { id: 3, locationName: 'Remote', salaryMin: 50000, salaryMax: 54000 },
      { id: 4, locationName: 'Hub Office 3', salaryMin: 52000, salaryMax: 57000 },
      { id: 5, locationName: 'Belfast', salaryMin: 0, salaryMax: 0 },
      { id: 6, locationName: 'Manchester', salaryMin: 40000, salaryMax: null }
    ],
    ...overrides
  });

beforeEach(() => {
  vi.clearAllMocks();
  getGeoEconomics.mockImplementation(async (name: string) =>
    RENTS[name] ? { rent: { average: RENTS[name], month: '2026-10' } } : { rent: null }
  );
  resolveRole.mockResolvedValue({ soc: '2134' });
  typicalPayFor.mockImplementation(async (_soc: string, gss: string) =>
    gss === 'N92000002'
      ? { annualPay: 52000, national: true }
      : { annualPay: 60000, national: false }
  );
});

describe('parseJobComparisonRequest', () => {
  it('accepts a well-formed request and normalises ids to strings', () => {
    const parsed = parseJobComparisonRequest({
      country: 'UK',
      title: ' Developer ',
      soc: '2134',
      socResolved: true,
      overrideSalary: 70000,
      items: [{ id: 7, locationName: 'Leeds', salaryMin: null, salaryMax: 50000 }]
    });
    expect(parsed).toEqual({
      country: 'UK',
      title: 'Developer',
      soc: '2134',
      socResolved: true,
      overrideSalary: 70000,
      items: [{ id: '7', locationName: 'Leeds', salaryMin: null, salaryMax: 50000 }]
    });
  });

  it('treats a missing place name as empty', () => {
    const parsed = parseJobComparisonRequest({
      country: 'UK',
      title: 'Developer',
      items: [{ id: 'a', salaryMax: 1 }]
    });
    expect(parsed.items[0]).toEqual({ id: 'a', locationName: '', salaryMin: null, salaryMax: 1 });
  });

  it.each([
    ['no body', null],
    ['a string body', 'x'],
    ['an unknown country', { country: 'FR', title: 'x', items: [] }],
    ['a long title', { country: 'UK', title: 'x'.repeat(201), items: [] }],
    ['a bad SOC code', { country: 'UK', title: 'x', soc: 'abcd', items: [] }],
    ['a zero typed salary', { country: 'UK', title: 'x', overrideSalary: 0, items: [] }],
    ['a huge salary', { country: 'UK', title: 'x', overrideSalary: 1e9, items: [] }],
    ['items not a list', { country: 'UK', title: 'x', items: {} }],
    [
      'too many items',
      {
        country: 'UK',
        title: 'x',
        items: Array.from({ length: MAX_COMPARISON_ITEMS + 1 }, (_, id) => ({ id }))
      }
    ],
    ['an item not an object', { country: 'UK', title: 'x', items: [5] }],
    ['an item with an object id', { country: 'UK', title: 'x', items: [{ id: {} }] }],
    ['an item with an empty id', { country: 'UK', title: 'x', items: [{ id: '  ' }] }],
    ['a negative salary', { country: 'UK', title: 'x', items: [{ id: 1, salaryMin: -1 }] }],
    ['no title and no code', { country: 'UK', title: '  ', items: [] }]
  ])('refuses %s with a 400', (_name, body) => {
    expect(() => parseJobComparisonRequest(body)).toThrow(
      expect.objectContaining({ statusCode: 400 })
    );
  });
});

describe('compareJobsForAccount', () => {
  it('says US searches are not supported yet, without reading anything', async () => {
    await expect(compareJobsForAccount(account(), request({ country: 'USA' }))).resolves.toEqual({
      supported: false
    });
    expect(resolveRole).not.toHaveBeenCalled();
  });

  it('is not supported yet for someone living in the US (openspec us-accounts-profile)', async () => {
    const jordan = account({
      country: 'usa',
      location: 'California',
      locationGss: 'US-CA',
      liveWhereYouWork: true
    });
    await expect(compareJobsForAccount(jordan, request())).resolves.toEqual({ supported: false });
    expect(typicalPayFor).not.toHaveBeenCalled();
    expect(getGeoEconomics).not.toHaveBeenCalled();
  });

  it('compares from home for someone living in the UK and working in the US', async () => {
    const sam = account({
      country: 'usa',
      salary: 78000,
      location: 'California',
      locationGss: 'US-CA',
      homeLocation: 'North West',
      homeLocationGss: 'E12000002'
    });
    const result = await compareJobsForAccount(sam, request());
    expect(typicalPayFor).not.toHaveBeenCalledWith(expect.anything(), 'US-CA');
    expect(typicalPayFor).toHaveBeenCalledWith('2134', 'E12000002');
    expect(getGeoEconomics).not.toHaveBeenCalledWith('California');
    expect(result).toMatchObject({
      supported: true,
      status: 'ready',
      you: { salary: 78000, workRegion: 'California', livingRegion: 'North West' }
    });
  });

  it('gives a status without a salary or a work region', async () => {
    await expect(compareJobsForAccount(account({ salary: null }), request())).resolves.toEqual({
      supported: true,
      status: 'missing_salary'
    });
    await expect(
      compareJobsForAccount(account({ location: null, locationGss: null }), request())
    ).resolves.toEqual({ supported: true, status: 'missing_place' });
    expect(getGeoEconomics).not.toHaveBeenCalled();
  });

  it('compares every advert, reading each region once', async () => {
    const result = await compareJobsForAccount(account(), request());
    expect(result).toMatchObject({
      supported: true,
      status: 'ready',
      resolvedSoc: '2134',
      you: { salary: 58000, workRegion: 'London', livingRegion: 'South East' }
    });
    if (!('comparisons' in result)) {
      throw new Error('expected comparisons');
    }
    const c = result.comparisons;
    expect(c['1']).toMatchObject({ placeKind: 'region', regionName: 'North West', isMove: true });
    expect(c['2']).toMatchObject({ regionName: 'South East', isMove: false });
    expect(c['3']).toMatchObject({ placeKind: 'remote', typicalRegionName: 'London' });
    expect(c['4']).toMatchObject({ placeKind: 'unresolved', afterRentReason: 'unplaced' });
    expect(c['5']).toBeNull();
    expect(c['6']).toMatchObject({ advertPay: 40000, payDiffAnnual: -18000 });
    // rents: South East (where they live) and the two advert regions, once each
    expect(getGeoEconomics.mock.calls.map(([name]) => name).sort()).toEqual([
      'North West',
      'Northern Ireland',
      'South East'
    ]);
    // typical pay: London (where they work) and the three advert regions, once each
    expect(typicalPayFor.mock.calls.map(([, gss]) => gss).sort()).toEqual([
      'E12000002',
      'E12000007',
      'E12000008',
      'N92000002'
    ]);
  });

  it('keeps an advert id of "__proto__" as a plain key', async () => {
    const result = await compareJobsForAccount(
      account(),
      request({
        items: [{ id: '__proto__', locationName: 'Leeds', salaryMin: 0, salaryMax: 60000 }]
      })
    );
    if (!('comparisons' in result)) {
      throw new Error('expected comparisons');
    }
    expect(Object.keys(result.comparisons)).toEqual(['__proto__']);
    expect(result.comparisons['__proto__']).toMatchObject({ advertPay: 60000 });
  });

  it('uses the UK-wide figure for Northern Ireland', async () => {
    const result = await compareJobsForAccount(
      account(),
      request({ items: [{ id: 1, locationName: 'Belfast', salaryMin: 0, salaryMax: 55000 }] })
    );
    expect(result).toMatchObject({
      comparisons: { '1': { typicalAnnual: 52000, typicalNational: true } }
    });
  });

  it('matches the searched title once, then reuses the answer', async () => {
    await compareJobsForAccount(account(), request());
    expect(resolveRole).toHaveBeenCalledWith({
      country: 'UK',
      title: 'Software developer',
      soc: undefined
    });
    resolveRole.mockClear();
    await compareJobsForAccount(account(), request({ soc: '2134', socResolved: true }));
    await compareJobsForAccount(account(), request({ soc: null, socResolved: true }));
    expect(resolveRole).not.toHaveBeenCalled();
  });

  it('checks a supplied code through resolveRole on the first call', async () => {
    await compareJobsForAccount(account(), request({ soc: '2136' }));
    expect(resolveRole).toHaveBeenCalledWith({
      country: 'UK',
      title: 'Software developer',
      soc: '2136'
    });
  });

  it('shows "no match" for typical pay when the search matched no job', async () => {
    resolveRole.mockResolvedValueOnce({ soc: null });
    const result = await compareJobsForAccount(account(), request());
    expect(typicalPayFor).not.toHaveBeenCalled();
    expect(result).toMatchObject({
      resolvedSoc: null,
      comparisons: { '1': { typicalReason: 'no_match' } }
    });
  });

  it('compares a typed salary instead of the saved one', async () => {
    const result = await compareJobsForAccount(account(), request({ overrideSalary: 70000 }));
    expect(result).toMatchObject({ comparisons: { '1': { payDiffAnnual: -8000 } } });
    expect(result).toMatchObject({ you: { salary: 70000 } });
  });

  it('names no separate home when they live where they work', async () => {
    const result = await compareJobsForAccount(account({ liveWhereYouWork: true }), request());
    expect(result).toMatchObject({ you: { workRegion: 'London', livingRegion: null } });
  });

  it('leaves after rent as "–" for a move when a rent figure is missing', async () => {
    getGeoEconomics.mockResolvedValue(null);
    const result = await compareJobsForAccount(account(), request());
    expect(result).toMatchObject({ comparisons: { '1': { afterRentReason: 'no_rent' } } });
  });
});
