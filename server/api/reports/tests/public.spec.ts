import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { H3Event } from 'h3';

type FakeEvent = { headers: Record<string, string>; params: Record<string, string> };
const fakeEvent = (params: Record<string, string> = {}): FakeEvent => ({ headers: {}, params });
const asEvent = (e: FakeEvent): H3Event => e as unknown as H3Event;

let enabled: unknown = true;
vi.stubGlobal('useRuntimeConfig', () => ({ public: { consumerAccountsEnabled: enabled } }));
vi.stubGlobal('setResponseHeader', (e: FakeEvent, name: string, value: string) => {
  e.headers[name] = value;
});
vi.stubGlobal('getRouterParam', (e: FakeEvent, name: string) => e.params[name]);
vi.stubGlobal(
  'createError',
  (input: { statusCode: number; statusMessage: string; data?: unknown }) =>
    Object.assign(new Error(input.statusMessage), input)
);

const limitConsumerByIp = vi.fn();
const requireConsumer = vi.fn();
vi.mock('../../../utils/consumer/account', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  defineConsumerHandler: <T>(fn: T): T => fn,
  limitConsumerByIp,
  requireConsumer
}));
const resolvePublicReport = vi.fn();
vi.mock('../../../utils/reports/store', () => ({ resolvePublicReport }));
vi.mock('../../../utils/firebase', () => ({ useAdminFirestore: vi.fn() }));

type Handler = { default: (e: H3Event) => Promise<unknown> };
const read = ((await import('../public/[id].get')) as Handler).default;

const VIEW = { toolId: 'cv_score', total: 77, areas: [] };
const ID = 'k7Qx2mVb9TzL4pWnk7Qx2m';

beforeEach(() => {
  vi.clearAllMocks();
  enabled = true;
  resolvePublicReport.mockResolvedValue(VIEW);
});

describe('GET /api/reports/public/[id]', () => {
  it('answers 404 with the switch off, before the limit', async () => {
    enabled = false;
    await expect(read(asEvent(fakeEvent({ id: ID })))).rejects.toMatchObject({ statusCode: 404 });
    expect(limitConsumerByIp).not.toHaveBeenCalled();
  });

  it('serves the public view without a login, never cached or indexed', async () => {
    const event = fakeEvent({ id: ID });
    await expect(read(asEvent(event))).resolves.toEqual(VIEW);
    expect(requireConsumer).not.toHaveBeenCalled();
    expect(limitConsumerByIp).toHaveBeenCalledWith(expect.anything(), 'publicReportRead');
    expect(resolvePublicReport).toHaveBeenCalledWith(ID);
    expect(event.headers).toMatchObject({
      'Cache-Control': 'private, no-store',
      'X-Robots-Tag': 'noindex, nofollow'
    });
  });

  it('answers one opaque 404 for a link that is off, gone or malformed', async () => {
    resolvePublicReport.mockResolvedValue(null);
    const event = fakeEvent();
    await expect(read(asEvent(event))).rejects.toMatchObject({
      statusCode: 404,
      statusMessage: 'Report not available.'
    });
    expect(resolvePublicReport).toHaveBeenCalledWith('');
    expect(event.headers['X-Robots-Tag']).toBe('noindex, nofollow');
  });

  it('stops at the per-IP limit before any lookup', async () => {
    limitConsumerByIp.mockRejectedValue(Object.assign(new Error('x'), { statusCode: 429 }));
    await expect(read(asEvent(fakeEvent({ id: ID })))).rejects.toMatchObject({ statusCode: 429 });
    expect(resolvePublicReport).not.toHaveBeenCalled();
  });
});
