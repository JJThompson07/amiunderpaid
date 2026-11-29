import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { H3Event } from 'h3';

vi.stubGlobal('defineEventHandler', <T>(fn: T): T => fn);
const mockVerifyAdmin = vi.fn();
vi.stubGlobal('verifyAdmin', mockVerifyAdmin);

const { mockRunEconomicsSync } = vi.hoisted(() => ({ mockRunEconomicsSync: vi.fn() }));
vi.mock('../../../utils/economicsSync', () => ({ runEconomicsSync: mockRunEconomicsSync }));

type Handler = (event: H3Event) => Promise<unknown>;
const { default: handler } = (await import('../sync-economics.post')) as unknown as {
  default: Handler;
};

describe('admin sync-economics endpoint', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockVerifyAdmin.mockResolvedValue(undefined);
  });

  it('runs the sync and returns each source outcome', async () => {
    const summary = {
      results: [{ source: 'cpih', status: 'ok', month: '2026-10', count: 466 }],
      failed: 0
    };
    mockRunEconomicsSync.mockResolvedValue(summary);
    await expect(handler({} as H3Event)).resolves.toEqual(summary);
  });

  it('rejects non-admins before syncing', async () => {
    mockVerifyAdmin.mockRejectedValue(new Error('Forbidden'));
    await expect(handler({} as H3Event)).rejects.toThrow('Forbidden');
    expect(mockRunEconomicsSync).not.toHaveBeenCalled();
  });
});
