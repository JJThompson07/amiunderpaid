import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { H3Event } from 'h3';
import { runIndustryTrendsSync } from '../../../utils/industryTrendsSync';

type SyncTrendsHandler = (event: H3Event) => ReturnType<typeof runIndustryTrendsSync>;

vi.stubGlobal('defineEventHandler', <T>(fn: T): T => fn);

const mockVerifyAdmin = vi.fn();
vi.stubGlobal('verifyAdmin', mockVerifyAdmin);

const mockReadBody = vi.fn();
vi.stubGlobal('readBody', mockReadBody);

vi.mock('../../../utils/industryTrendsSync', () => ({
  runIndustryTrendsSync: vi.fn()
}));

const summary = {
  results: [
    { country: 'gb', status: 'ok', skipped: false, latestMonth: '2026-09', industryCount: 19 }
  ],
  wrote: true,
  failed: 0
} as const;

describe('admin sync-trends endpoint', () => {
  let handler: SyncTrendsHandler;

  beforeEach(async (): Promise<void> => {
    vi.clearAllMocks();
    handler = (await import('../sync-trends.post')).default as unknown as SyncTrendsHandler;
    mockVerifyAdmin.mockResolvedValue(undefined);
    vi.mocked(runIndustryTrendsSync).mockResolvedValue(summary as never);
  });

  it.each([
    ['no force flag', {}, true],
    ['force: true', { force: true }, true],
    ['force: false', { force: false }, false],
    ['a non-boolean force', { force: 'no' }, true]
  ])('runs the sync with %s', async (_case, body, force) => {
    mockReadBody.mockResolvedValue(body);

    await expect(handler({} as H3Event)).resolves.toEqual(summary);
    expect(runIndustryTrendsSync).toHaveBeenCalledWith({ force });
  });

  it('forces the sync when the body is missing or invalid', async () => {
    mockReadBody.mockRejectedValue(new Error('no body'));

    await handler({} as H3Event);

    expect(runIndustryTrendsSync).toHaveBeenCalledWith({ force: true });
  });

  it.each([401, 403])('rejects a %i from verifyAdmin before syncing', async (statusCode) => {
    mockVerifyAdmin.mockRejectedValue(Object.assign(new Error('denied'), { statusCode }));

    await expect(handler({} as H3Event)).rejects.toMatchObject({ statusCode });
    expect(runIndustryTrendsSync).not.toHaveBeenCalled();
  });
});
