import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { H3Event } from 'h3';

type CronHandler = (event: H3Event) => Promise<Record<string, unknown>>;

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

const { mockResendSend, mockSync } = vi.hoisted(() => ({
  mockResendSend: vi.fn(),
  mockSync: vi.fn()
}));
vi.mock('resend', () => ({
  Resend: class Resend {
    emails = { send: mockResendSend };
  }
}));
vi.mock('../../../utils/exchangeRates', () => ({ syncExchangeRates: mockSync }));

const { default: cron } = (await import('../sync-exchange-rates.get')) as unknown as {
  default: CronHandler;
};
const event = {} as H3Event;

describe('cron/sync-exchange-rates', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    mockConfig.cronSecret = 'cron-secret-123';
    mockConfig.resendApiKey = 're_test_123';
    getHeaderMock.mockReturnValue('Bearer cron-secret-123');
    mockResendSend.mockResolvedValue({ id: 'email-1' });
    mockSync.mockResolvedValue({ count: 21, latest: '2026-12-24' });
  });

  it('answers 401 without the right secret, and 500 with none set, before syncing', async () => {
    getHeaderMock.mockReturnValue('Bearer wrong-secret-12');
    await expect(cron(event)).rejects.toMatchObject({ statusCode: 401 });
    mockConfig.cronSecret = undefined;
    await expect(cron(event)).rejects.toMatchObject({ statusCode: 500 });
    expect(mockSync).not.toHaveBeenCalled();
  });

  it('syncs and sends no email on success', async () => {
    await expect(cron(event)).resolves.toEqual({ status: 'ok', count: 21, latest: '2026-12-24' });
    expect(mockResendSend).not.toHaveBeenCalled();
  });

  it('logs and emails a failure, redacting credentials, without failing the run', async () => {
    mockSync.mockRejectedValueOnce(new Error('fetch failed ?api_key=secret'));
    const result = await cron(event);
    expect(result.status).toBe('error');
    expect(String(result.error)).not.toContain('secret');
    expect(mockResendSend).toHaveBeenCalledWith(
      expect.objectContaining({ subject: '⚠️ Exchange rate sync failed' })
    );
  });

  it('logs loudly without a Resend key, and survives a failed email', async () => {
    mockSync.mockRejectedValue('plain');
    mockConfig.resendApiKey = undefined;
    await cron(event);
    expect(mockResendSend).not.toHaveBeenCalled();
    mockConfig.resendApiKey = 're_test_123';
    mockResendSend.mockRejectedValueOnce(new Error('resend down'));
    await expect(cron(event)).resolves.toMatchObject({ status: 'error' });
  });

  it('logs the alert when Resend answers with an error rather than throwing', async () => {
    mockSync.mockRejectedValue(new Error('ECB down'));
    mockResendSend.mockResolvedValueOnce({ data: null, error: { message: 'bad sender' } });
    const log = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    await expect(cron(event)).resolves.toMatchObject({ status: 'error' });
    expect(log).toHaveBeenCalledWith(expect.stringContaining('alert failed: bad sender'));
    log.mockRestore();
  });
});
