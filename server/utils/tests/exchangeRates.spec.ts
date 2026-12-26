// cspell:ignore eurofxref DENOM
import { beforeEach, describe, expect, it, vi } from 'vitest';

// a Firestore stand-in for one collection: where('date', '<=').orderBy('date', 'desc').limit(1),
// and batched sets. Snapshots hold copies of the documents as read.
type Doc = Record<string, unknown>;
type Snapshot = { docs: { data: () => Doc }[] };
const docs = new Map<string, Doc>();
const commits: number[] = [];
const newestOnOrBefore = async (value: string): Promise<Snapshot> => {
  const best = [...docs.values()]
    .filter((d) => (d.date as string) <= value)
    .sort((a, b) => (b.date as string).localeCompare(a.date as string))[0];
  return { docs: best ? [{ data: (): Doc => structuredClone(best) }] : [] };
};
const newBatch = (): {
  set: (ref: { id: string }, data: Doc) => void;
  commit: () => Promise<void>;
} => {
  const pending: [string, Doc][] = [];
  return {
    set: (ref, data): void => {
      pending.push([ref.id, data]);
    },
    commit: async (): Promise<void> => {
      commits.push(pending.length);
      for (const [id, data] of pending) {
        docs.set(id, structuredClone(data));
      }
    }
  };
};
const fakeDb = {
  collection: (): unknown => ({
    doc: (id: string): { id: string } => ({ id }),
    where: (_field: string, _op: string, value: string): unknown => ({
      orderBy: (): unknown => ({
        limit: (): unknown => ({ get: (): Promise<Snapshot> => newestOnOrBefore(value) })
      })
    })
  }),
  batch: newBatch
};
vi.mock('../firebase', () => ({ useAdminFirestore: (): typeof fakeDb => fakeDb }));

const fetchMock = vi.fn();
vi.stubGlobal('$fetch', fetchMock);
vi.stubGlobal('createError', (err: { statusCode: number; statusMessage: string }) =>
  Object.assign(new Error(err.statusMessage), err)
);

const {
  clearExchangeRateCache,
  ecbUrl,
  expectedLatestDate,
  getExchangeRateForDate,
  getLatestExchangeRate,
  rateDocId,
  syncExchangeRates
} = await import('../exchangeRates');

const HEADER = 'KEY,FREQ,CURRENCY,CURRENCY_DENOM,EXR_TYPE,EXR_SUFFIX,TIME_PERIOD,OBS_VALUE';
const csv = (...days: [string, number, number][]): string =>
  [
    HEADER,
    ...days.flatMap(([date, usd, gbp]) => [
      `EXR.D.USD.EUR.SP00.A,D,USD,EUR,SP00,A,${date},${usd}`,
      `EXR.D.GBP.EUR.SP00.A,D,GBP,EUR,SP00,A,${date},${gbp}`
    ])
  ].join('\n');
const store = (date: string, usdPerGbp: number): void => {
  docs.set(rateDocId(date), { date, usdPerGbp, usdPerEur: 1, gbpPerEur: 1, source: 'ECB' });
};
// Saturday 26 Dec 2026, after the ECB's publication time
const SAT = new Date('2026-12-26T18:00:00Z');

beforeEach(() => {
  docs.clear();
  commits.length = 0;
  fetchMock.mockReset();
  clearExchangeRateCache();
  vi.spyOn(console, 'warn').mockImplementation(() => undefined);
});

describe('expectedLatestDate', () => {
  it('is today after publication on a weekday, else the previous weekday', () => {
    expect(expectedLatestDate(new Date('2026-12-23T17:00:00Z'))).toBe('2026-12-23');
    expect(expectedLatestDate(new Date('2026-12-23T09:00:00Z'))).toBe('2026-12-22');
    expect(expectedLatestDate(SAT)).toBe('2026-12-25');
    expect(expectedLatestDate(new Date('2026-12-28T08:00:00Z'))).toBe('2026-12-25');
  });
});

describe('getExchangeRateForDate', () => {
  it('uses a stored rate that is current, without fetching', async () => {
    store('2026-12-25', 1.27);
    await expect(getLatestExchangeRate(SAT)).resolves.toEqual({
      usdPerGbp: 1.27,
      date: '2026-12-25'
    });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('fetches when the store is behind, stores the days, and resolves a holiday to the last rate', async () => {
    store('2026-12-18', 1.2);
    fetchMock.mockResolvedValue(
      csv(['2026-12-23', 1.0678, 0.8367], ['2026-12-24', 1.0695, 0.83718])
    );
    const rate = await getLatestExchangeRate(SAT);
    expect(rate).toEqual({ usdPerGbp: 1.0695 / 0.83718, date: '2026-12-24' });
    expect(fetchMock).toHaveBeenCalledWith(
      ecbUrl('2026-12-11', '2026-12-25'),
      expect.objectContaining({ timeout: 5000 })
    );
    expect(docs.get('eurofxref-2026-12-23')).toMatchObject({
      source: 'ECB',
      usdPerGbp: 1.0678 / 0.8367
    });
    // cached: a second call doesn't read or fetch again
    await getLatestExchangeRate(SAT);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('accepts a stored rate a few days before a past date (a weekend)', async () => {
    store('2026-06-12', 1.3);
    await expect(getExchangeRateForDate('2026-06-14', SAT)).resolves.toEqual({
      usdPerGbp: 1.3,
      date: '2026-06-12'
    });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("fetches a past weekday's own rate rather than an earlier stored one", async () => {
    // Friday is stored, Tuesday isn't: Tuesday's published rate is the one
    store('2026-06-12', 1.3);
    fetchMock.mockResolvedValue(csv(['2026-06-15', 1.15, 0.85], ['2026-06-16', 1.16, 0.85]));
    await expect(getExchangeRateForDate('2026-06-16', SAT)).resolves.toEqual({
      usdPerGbp: 1.16 / 0.85,
      date: '2026-06-16'
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('fetches a window ending on an old date the store does not cover', async () => {
    fetchMock.mockResolvedValue(csv(['2025-01-10', 1.03, 0.84]));
    await expect(getExchangeRateForDate('2025-01-12', SAT)).resolves.toEqual({
      usdPerGbp: 1.03 / 0.84,
      date: '2025-01-10'
    });
    expect(fetchMock).toHaveBeenCalledWith(ecbUrl('2024-12-29', '2025-01-12'), expect.anything());
  });

  it('keeps the stored rate when the fetch has nothing newer', async () => {
    store('2026-12-22', 1.25);
    fetchMock.mockResolvedValue(csv(['2026-12-21', 1.0, 0.8]));
    await expect(getLatestExchangeRate(SAT)).resolves.toEqual({
      usdPerGbp: 1.25,
      date: '2026-12-22'
    });
  });

  it('falls back to a stored rate up to 7 days old when the ECB fails', async () => {
    store('2026-12-21', 1.26);
    fetchMock.mockRejectedValue(new Error('timeout'));
    await expect(getLatestExchangeRate(SAT)).resolves.toEqual({
      usdPerGbp: 1.26,
      date: '2026-12-21'
    });
  });

  it('answers an opaque 503 when nothing recent enough is stored', async () => {
    store('2026-12-10', 1.26);
    fetchMock.mockRejectedValue(new Error('down'));
    await expect(getLatestExchangeRate(SAT)).rejects.toMatchObject({
      statusCode: 503,
      message: 'Exchange rate data temporarily unavailable.'
    });
    fetchMock.mockResolvedValue('not,a,csv');
    clearExchangeRateCache();
    docs.clear();
    await expect(getLatestExchangeRate(SAT)).rejects.toMatchObject({ statusCode: 503 });
  });

  it('ignores a stored document without the fields it reads', async () => {
    docs.set('eurofxref-2026-12-25', { date: '2026-12-25' });
    fetchMock.mockResolvedValue(csv(['2026-12-24', 1.07, 0.84]));
    await expect(getLatestExchangeRate(SAT)).resolves.toMatchObject({ date: '2026-12-24' });
  });
});

describe('syncExchangeRates', () => {
  it('stores the last 30 days and reports the newest', async () => {
    fetchMock.mockResolvedValue(
      csv(['2026-12-23', 1.0678, 0.8367], ['2026-12-24', 1.0695, 0.83718])
    );
    await expect(syncExchangeRates(SAT)).resolves.toEqual({ count: 2, latest: '2026-12-24' });
    expect(fetchMock).toHaveBeenCalledWith(ecbUrl('2026-11-26', '2026-12-26'), expect.anything());
    expect(commits).toEqual([2]);
  });

  it('throws when the response holds no rates', async () => {
    fetchMock.mockResolvedValue(HEADER);
    await expect(syncExchangeRates(SAT)).rejects.toThrow('No exchange rates');
  });

  it('reads past dates from the store without fetching', async () => {
    store('2020-01-01', 1.3);
    for (let i = 0; i < 205; i++) {
      store(`2020-01-${String((i % 28) + 1).padStart(2, '0')}`, 1.3);
    }
    fetchMock.mockResolvedValue(csv());
    for (let i = 1; i <= 28; i++) {
      await getExchangeRateForDate(`2020-01-${String(i).padStart(2, '0')}`, SAT);
    }
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
