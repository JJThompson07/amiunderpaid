import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { H3Event } from 'h3';
import type { TrendsSourceStatus } from '../sync-trends-status.get';

vi.stubGlobal('defineEventHandler', <T>(fn: T): T => fn);
vi.stubGlobal('createError', (err: { statusCode?: number; statusMessage?: string }) =>
  Object.assign(new Error(err.statusMessage), { statusCode: err.statusCode })
);
const mockVerifyAdmin = vi.fn();
vi.stubGlobal('verifyAdmin', mockVerifyAdmin);

let docs: Record<string, Record<string, unknown>> = {};
let fail = false;
const getAll = vi.fn(async (...refs: { path: string }[]): Promise<unknown[]> => {
  if (fail) {
    throw new Error('firestore down');
  }
  return refs.map((ref) => ({ exists: ref.path in docs, data: () => docs[ref.path] }));
});
vi.stubGlobal('useAdminFirestore', () => ({
  collection: (name: string): unknown => ({
    doc: (id: string): { path: string } => ({ path: `${name}/${id}` })
  }),
  getAll
}));

type Handler = (event: H3Event) => Promise<TrendsSourceStatus[]>;
const { default: handler } = (await import('../sync-trends-status.get')) as unknown as {
  default: Handler;
};
const timestamp = (iso: string): { toDate: () => Date } => ({ toDate: () => new Date(iso) });

describe('admin sync-trends-status endpoint', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockVerifyAdmin.mockResolvedValue(undefined);
    fail = false;
    docs = {};
  });

  it("reports each country's meta doc", async () => {
    docs = {
      'industry_trends_meta/gb': {
        source: 'ons_awe',
        country: 'gb',
        seasonallyAdjusted: false,
        latestMonth: '2026-09',
        industryCount: 19,
        lastSyncedAt: timestamp('2026-11-18T06:00:00.000Z'),
        lastCheckedAt: timestamp('2026-11-29T06:00:00.000Z'),
        lastError: null
      },
      'industry_trends_meta/us': {
        latestMonth: '2026-10',
        lastCheckedAt: timestamp('2026-11-29T06:00:01.000Z'),
        lastError: 'BLS response is missing series CES8000000011.'
      }
    };

    await expect(handler({} as H3Event)).resolves.toEqual([
      {
        country: 'gb',
        source: 'ons_awe',
        seasonallyAdjusted: false,
        latestMonth: '2026-09',
        industryCount: 19,
        lastSyncedAt: '2026-11-18T06:00:00.000Z',
        lastCheckedAt: '2026-11-29T06:00:00.000Z',
        lastError: null
      },
      {
        country: 'us',
        source: null,
        seasonallyAdjusted: null,
        latestMonth: '2026-10',
        industryCount: null,
        lastSyncedAt: null,
        lastCheckedAt: '2026-11-29T06:00:01.000Z',
        lastError: 'BLS response is missing series CES8000000011.'
      }
    ]);
  });

  it('reports nulls before the first sync', async () => {
    const rows = await handler({} as H3Event);
    expect(rows.map((row) => [row.country, row.latestMonth, row.lastSyncedAt])).toEqual([
      ['gb', null, null],
      ['us', null, null]
    ]);
  });

  it.each([401, 403])('rejects a %i from verifyAdmin before reading', async (statusCode) => {
    mockVerifyAdmin.mockRejectedValue(Object.assign(new Error('denied'), { statusCode }));
    await expect(handler({} as H3Event)).rejects.toMatchObject({ statusCode });
    expect(getAll).not.toHaveBeenCalled();
  });

  it('fails with an opaque 500 when Firestore fails', async () => {
    fail = true;
    await expect(handler({} as H3Event)).rejects.toMatchObject({
      statusCode: 500,
      message: 'Failed to load sync status.'
    });
  });
});
