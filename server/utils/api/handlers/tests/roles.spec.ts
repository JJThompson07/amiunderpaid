import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { H3Event } from 'h3';

type FakeEvent = {
  query: Record<string, unknown>;
  status: number;
  headers: Record<string, string>;
};
const fakeEvent = (query: Record<string, unknown>): FakeEvent => ({
  query,
  status: 200,
  headers: {}
});
const asEvent = (e: FakeEvent): H3Event => e as unknown as H3Event;
vi.stubGlobal('setResponseStatus', (e: FakeEvent, status: number) => {
  e.status = status;
});
vi.stubGlobal('setResponseHeader', (e: FakeEvent, name: string, value: string) => {
  e.headers[name] = value;
});

const searchRoles = vi.fn();
vi.mock('../../../engine/resolveRole', () => ({ searchRoles }));

const { rolesSearchHandler, SOC_SOURCE } = await import('../roles');
const context = {
  requestId: 'req_1',
  uid: 'u1',
  plan: 'free' as const,
  account: {} as never,
  params: {}
};
const call = (e: FakeEvent): ReturnType<typeof rolesSearchHandler> =>
  rolesSearchHandler(asEvent(e), { ...context, params: e.query });

describe('rolesSearchHandler', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it.each([{}, { q: '  ' }, { q: 'x'.repeat(101) }, { q: ['a', 'b'] }])(
    '400s %o without searching',
    async (query) => {
      const event = fakeEvent(query);
      expect(await call(event)).toMatchObject({
        error: { code: 'invalid_request', details: { param: 'q' } }
      });
      expect(event.status).toBe(400);
      expect(searchRoles).not.toHaveBeenCalled();
    }
  );

  it('returns the ranked candidates with the SOC source', async () => {
    const candidates = [
      { soc: '2231', title: 'Nurses', group: 'Nurses', method: 'synonym', confidence: 0.95 }
    ];
    searchRoles.mockResolvedValue(candidates);
    expect(await call(fakeEvent({ q: ' nurse ' }))).toEqual({
      data: { candidates },
      meta: {
        requestId: 'req_1',
        version: expect.any(String),
        dataYear: null,
        sources: [SOC_SOURCE]
      }
    });
    expect(searchRoles).toHaveBeenCalledWith('nurse');
  });

  it('lets a search failure propagate to the pipeline (503)', async () => {
    searchRoles.mockRejectedValue(new Error('down'));
    await expect(call(fakeEvent({ q: 'nurse' }))).rejects.toThrow();
  });
});
