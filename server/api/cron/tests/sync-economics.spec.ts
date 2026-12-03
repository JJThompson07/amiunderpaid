import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { H3Event } from 'h3';
import type { EconomicsSyncSummary } from '../../../utils/economicsSync';

type CronHandler = (event: H3Event) => Promise<EconomicsSyncSummary>;

const mockConfig: { cronSecret: string | undefined; resendApiKey: string | undefined } = {
  cronSecret: 'cron-secret-123',
  resendApiKey: 're_test_123'
};
const getHeaderMock = vi.fn();

vi.stubGlobal('defineEventHandler', (fn: CronHandler) => fn);
vi.stubGlobal('useRuntimeConfig', () => mockConfig);
vi.stubGlobal('getHeader', getHeaderMock);
vi.stubGlobal('createError', (err: { statusCode?: number; statusMessage?: string }) =>
  Object.assign(new Error(err.statusMessage), { statusCode: err.statusCode })
);

const { mockResendSend, mockRunEconomicsSync } = vi.hoisted(() => ({
  mockResendSend: vi.fn(),
  mockRunEconomicsSync: vi.fn()
}));
vi.mock('resend', () => ({
  Resend: class Resend {
    emails = { send: mockResendSend };
  }
}));
vi.mock('../../../utils/economicsSync', () => ({ runEconomicsSync: mockRunEconomicsSync }));

const { default: cronHandler } = (await import('../sync-economics.get')) as unknown as {
  default: CronHandler;
};

const allOk: EconomicsSyncSummary = {
  results: [
    { source: 'cpih', status: 'ok', month: '2026-10', count: 466 },
    { source: 'rents', status: 'ok', month: '2026-10', count: 349 },
    { source: 'house-prices', status: 'ok', month: '2026-09', count: 405 }
  ],
  failed: 0
};
const rentsFailed: EconomicsSyncSummary = {
  results: [
    { source: 'cpih', status: 'ok', month: '2026-10', count: 466 },
    { source: 'rents', status: 'error', error: 'Private rents parsed 12 areas (need 300).' },
    { source: 'house-prices', status: 'ok', month: '2026-09', count: 405 }
  ],
  failed: 1
};

describe('cron/sync-economics', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockConfig.cronSecret = 'cron-secret-123';
    mockConfig.resendApiKey = 're_test_123';
    getHeaderMock.mockReturnValue('Bearer cron-secret-123');
    mockResendSend.mockResolvedValue({ id: 'email-1' });
    mockRunEconomicsSync.mockResolvedValue(allOk);
  });

  it('responds 401 without the correct secret and fetches nothing', async () => {
    getHeaderMock.mockReturnValue('Bearer wrong-secret-12');
    await expect(cronHandler({} as H3Event)).rejects.toMatchObject({ statusCode: 401 });
    expect(mockRunEconomicsSync).not.toHaveBeenCalled();
  });

  it('runs every source and emails a success summary', async () => {
    await expect(cronHandler({} as H3Event)).resolves.toEqual(allOk);
    expect(mockResendSend).toHaveBeenCalledWith(
      expect.objectContaining({
        to: 'support@amiunderpaid.com',
        subject: 'Economics sync: all sources updated',
        text: expect.stringContaining('- Private rents: updated to 2026-10 (349 areas)')
      })
    );
    expect(mockResendSend.mock.calls[0]![0].text).toContain(
      '- House prices: updated to 2026-09 (405 areas)'
    );
  });

  it('reports a failed source in the log and the email, without failing the run', async () => {
    mockRunEconomicsSync.mockResolvedValue(rentsFailed);
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);

    await expect(cronHandler({} as H3Event)).resolves.toEqual(rentsFailed);

    expect(error).toHaveBeenCalledWith('🚨 Economics sync had 1 failure(s)', [
      rentsFailed.results[1]
    ]);
    const email = mockResendSend.mock.calls[0]![0];
    expect(email.subject).toBe('⚠️ Economics sync: 1 of 3 sources failed');
    expect(email.text).toContain('- CPIH: updated to 2026-10 (466 months)');
    expect(email.text).toContain(
      '- Private rents: FAILED, last good data kept. Private rents parsed 12 areas (need 300).'
    );
    error.mockRestore();
  });

  it.each([
    ['an Error', new Error('resend down https://example.test/?api_key=secret-1')],
    ['a non-Error', 'resend down https://example.test/?api_key=secret-1']
  ])(
    'does not fail the run when the email fails with %s, and logs it redacted',
    async (_case, failure) => {
      mockResendSend.mockRejectedValue(failure);
      const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);

      await expect(cronHandler({} as H3Event)).resolves.toEqual(allOk);
      expect(error).toHaveBeenCalledWith(
        'Failed to send economics sync summary email',
        expect.stringContaining('resend down')
      );
      expect(JSON.stringify(error.mock.calls)).not.toContain('secret-1');
      error.mockRestore();
    }
  );

  it('skips the email, loudly, without a Resend key', async () => {
    mockConfig.resendApiKey = undefined;
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);

    await expect(cronHandler({} as H3Event)).resolves.toEqual(allOk);
    expect(mockResendSend).not.toHaveBeenCalled();
    expect(error).toHaveBeenCalledWith(
      '🚨 No RESEND_API_KEY configured; economics sync summary was not emailed.'
    );
    error.mockRestore();
  });
});
