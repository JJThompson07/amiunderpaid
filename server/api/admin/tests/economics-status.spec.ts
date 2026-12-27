import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { H3Event } from 'h3';
import type { EconomicsSourceStatus } from '../economics-status.get';

vi.stubGlobal('defineEventHandler', <T>(fn: T): T => fn);
vi.stubGlobal('createError', (err: { statusCode?: number; statusMessage?: string }) =>
  Object.assign(new Error(err.statusMessage), { statusCode: err.statusCode })
);
const mockVerifyAdmin = vi.fn();
vi.stubGlobal('verifyAdmin', mockVerifyAdmin);
vi.mock('../../../utils/economicsSync', () => ({
  INDICATORS_COLLECTION: 'uk_economic_indicators'
}));
vi.mock('../../../utils/usEconomicsSync', () => ({
  US_INDICATORS_COLLECTION: 'us_economic_indicators'
}));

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

type Handler = (event: H3Event) => Promise<EconomicsSourceStatus[]>;
const { default: handler } = (await import('../economics-status.get')) as unknown as {
  default: Handler;
};
const timestamp = (iso: string): { toDate: () => Date } => ({ toDate: () => new Date(iso) });

describe('admin economics-status endpoint', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockVerifyAdmin.mockResolvedValue(undefined);
    fail = false;
    docs = {};
  });

  it("reports each source's month, last sync and last error", async () => {
    docs = {
      'uk_economic_indicators/cpih': {
        latest: { month: '2026-10', index: 144.6 },
        updatedAt: timestamp('2026-11-20T05:00:00.000Z'),
        lastError: null
      },
      'uk_economic_indicators/rents': {
        month: '2026-09',
        updatedAt: timestamp('2026-10-20T05:00:00.000Z'),
        lastError: 'Private rents parsed 12 areas (need 300).',
        lastErrorAt: timestamp('2026-11-20T05:01:00.000Z')
      },
      'uk_economic_indicators/house-prices': {
        month: '2026-09',
        updatedAt: timestamp('2026-11-20T05:00:30.000Z'),
        lastError: null
      },
      'us_economic_indicators/acs-housing': {
        year: 2025,
        updatedAt: timestamp('2026-12-20T05:00:00.000Z'),
        lastError: null
      },
      'us_economic_indicators/bls-cpi': {
        latestMonth: '2026-11',
        updatedAt: timestamp('2026-12-20T05:00:00.000Z'),
        lastError: null
      }
    };

    await expect(handler({} as H3Event)).resolves.toEqual([
      {
        source: 'cpih',
        month: '2026-10',
        updatedAt: '2026-11-20T05:00:00.000Z',
        lastError: null,
        lastErrorAt: null
      },
      {
        source: 'rents',
        month: '2026-09',
        updatedAt: '2026-10-20T05:00:00.000Z',
        lastError: 'Private rents parsed 12 areas (need 300).',
        lastErrorAt: '2026-11-20T05:01:00.000Z'
      },
      {
        source: 'house-prices',
        month: '2026-09',
        updatedAt: '2026-11-20T05:00:30.000Z',
        lastError: null,
        lastErrorAt: null
      },
      {
        source: 'us-housing',
        month: '2025',
        updatedAt: '2026-12-20T05:00:00.000Z',
        lastError: null,
        lastErrorAt: null
      },
      {
        source: 'us-cpi',
        month: '2026-11',
        updatedAt: '2026-12-20T05:00:00.000Z',
        lastError: null,
        lastErrorAt: null
      }
    ]);
  });

  it('reports nulls before the first sync', async () => {
    const rows = await handler({} as H3Event);
    expect(rows.map((row) => [row.source, row.month, row.updatedAt])).toEqual([
      ['cpih', null, null],
      ['rents', null, null],
      ['house-prices', null, null],
      ['us-housing', null, null],
      ['us-cpi', null, null]
    ]);
  });

  it('rejects non-admins before reading', async () => {
    mockVerifyAdmin.mockRejectedValue(new Error('Forbidden'));
    await expect(handler({} as H3Event)).rejects.toThrow('Forbidden');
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
