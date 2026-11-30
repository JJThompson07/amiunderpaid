import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { H3Event } from 'h3';

type FakeEvent = {
  params: Record<string, string>;
  status: number;
  headers: Record<string, string>;
};
const fakeEvent = (location?: string): FakeEvent => ({
  params: location === undefined ? {} : { location },
  status: 200,
  headers: {}
});
const asEvent = (e: FakeEvent): H3Event => e as unknown as H3Event;
vi.stubGlobal('getRouterParam', (e: FakeEvent, name: string) => e.params[name]);
vi.stubGlobal('setResponseStatus', (e: FakeEvent, status: number) => {
  e.status = status;
});
vi.stubGlobal('setResponseHeader', (e: FakeEvent, name: string, value: string) => {
  e.headers[name] = value;
});
vi.stubGlobal('useRuntimeConfig', () => ({}));

const getGeoEconomics = vi.fn();
vi.mock('../../../economics', () => ({ getGeoEconomics }));
vi.mock('../../../engine/computeBenchmark', () => ({ computeBenchmark: vi.fn() }));
vi.mock('../../../suggestions', () => ({ recordSuggestion: vi.fn() }));

const { geoEconomicsHandler } = await import('../geo');
const { SOURCES } = await import('../benchmark');
const context = { requestId: 'req_1', uid: 'u1', plan: 'free' as const, account: {} as never };

const location = {
  name: 'Warwick',
  gss: 'E07000222',
  level: 'lad',
  ctyuaGss: 'E10000031',
  regionGss: 'E12000005',
  regionName: 'West Midlands'
};
const cpih = { month: '2026-10', value: 140.1, annualChangePct: 3.1 };
const rent = {
  month: '2026-09',
  average: 1100,
  annualChangePct: 5,
  gss: 'E07000222',
  name: 'Warwick',
  level: 'lad'
};

describe('geoEconomicsHandler', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('returns the location, CPIH and rent with their sources', async () => {
    getGeoEconomics.mockResolvedValue({ location, cpih, rent, sources: [] });
    expect(await geoEconomicsHandler(asEvent(fakeEvent(' CV34 ')), context)).toEqual({
      data: {
        location: { name: 'Warwick', gss: 'E07000222', level: 'lad', region: 'West Midlands' },
        cpih,
        rent
      },
      meta: expect.objectContaining({ requestId: 'req_1', sources: [SOURCES.cpih, SOURCES.rents] })
    });
    expect(getGeoEconomics).toHaveBeenCalledWith('CV34');
  });

  it('lists no source for a missing section', async () => {
    getGeoEconomics.mockResolvedValue({ location, cpih: null, rent: null, sources: [] });
    const body = (await geoEconomicsHandler(asEvent(fakeEvent('Warwick')), context)) as {
      meta: { sources: unknown[] };
    };
    expect(body.meta.sources).toEqual([]);
  });

  it('404s an unrecognised location', async () => {
    getGeoEconomics.mockResolvedValue(null);
    const event = fakeEvent('atlantis');
    expect(await geoEconomicsHandler(asEvent(event), context)).toMatchObject({
      error: { code: 'not_found' }
    });
    expect(event.status).toBe(404);
  });

  it.each([undefined, ' ', 'x'.repeat(101)])('400s location %s', async (value) => {
    const event = fakeEvent(value);
    expect(await geoEconomicsHandler(asEvent(event), context)).toMatchObject({
      error: { code: 'invalid_request' }
    });
    expect(getGeoEconomics).not.toHaveBeenCalled();
  });
});
