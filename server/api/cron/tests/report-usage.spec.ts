import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { H3Event } from 'h3';
import type { UsageReportSummary } from '../../../utils/api/reportUsage';

type CronHandler = (event: H3Event) => Promise<UsageReportSummary>;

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

const { mockResendSend, mockReportUsage } = vi.hoisted(() => ({
  mockResendSend: vi.fn(),
  mockReportUsage: vi.fn()
}));
vi.mock('resend', () => ({
  Resend: class Resend {
    emails = { send: mockResendSend };
  }
}));
vi.mock('../../../utils/api/reportUsage', () => ({ reportUsage: mockReportUsage }));
vi.mock('../../../utils/api/billing', () => ({ getStripe: (): string => 'STRIPE' }));
vi.mock('../../../utils/api/redis', () => ({ getRedis: (): string => 'REDIS' }));
vi.mock('../../../utils/firebase', () => ({ useAdminFirestore: (): string => 'DB' }));

const { default: cronHandler } = (await import('../report-usage.get')) as unknown as {
  default: CronHandler;
};

const clean: UsageReportSummary = {
  months: ['2026-12'],
  accounts: 2,
  sent: 1,
  failures: [],
  fallbackDocsDeleted: 0
};
const failed: UsageReportSummary = {
  ...clean,
  failures: [{ uid: 'u1', month: '2026-12', error: 'Stripe down' }]
};

const event = {} as H3Event;
const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);

beforeEach(() => {
  vi.clearAllMocks();
  mockConfig.cronSecret = 'cron-secret-123';
  mockConfig.resendApiKey = 're_test_123';
  getHeaderMock.mockReturnValue('Bearer cron-secret-123');
  mockResendSend.mockResolvedValue({});
});

describe('GET /api/cron/report-usage', () => {
  it('401s without the cron secret, reporting nothing', async () => {
    getHeaderMock.mockReturnValue('Bearer wrong-secret-12');
    await expect(cronHandler(event)).rejects.toMatchObject({ statusCode: 401 });
    expect(mockReportUsage).not.toHaveBeenCalled();
  });

  it('reports with the real stores and returns the summary, emailing nothing on success', async () => {
    mockReportUsage.mockResolvedValue(clean);
    expect(await cronHandler(event)).toBe(clean);
    expect(mockReportUsage).toHaveBeenCalledWith({
      db: 'DB',
      redis: 'REDIS',
      stripe: 'STRIPE',
      now: expect.any(Number)
    });
    expect(mockResendSend).not.toHaveBeenCalled();
  });

  it('logs and emails the failures', async () => {
    mockReportUsage.mockResolvedValue(failed);
    await cronHandler(event);
    expect(error).toHaveBeenCalledWith('🚨 API usage report had 1 failure(s)', failed.failures);
    expect(mockResendSend).toHaveBeenCalledWith(
      expect.objectContaining({
        to: 'support@amiunderpaid.com',
        subject: '⚠️ API usage report: 1 failure(s)',
        text: expect.stringContaining('- u1 2026-12: Stripe down')
      })
    );
  });

  it('writes a month-less failure without a stray month', async () => {
    mockReportUsage.mockResolvedValue({
      ...clean,
      failures: [{ uid: '*', month: null, error: 'getAll failed' }]
    });
    await cronHandler(event);
    expect(mockResendSend.mock.calls[0]![0].text).toContain('- * : getAll failed');
  });

  it('logs instead when no email key is configured', async () => {
    mockConfig.resendApiKey = undefined;
    mockReportUsage.mockResolvedValue(failed);
    await cronHandler(event);
    expect(mockResendSend).not.toHaveBeenCalled();
    expect(error).toHaveBeenCalledWith(expect.stringContaining('no Resend key, alert not sent'));
  });

  it('survives a failed alert email', async () => {
    mockReportUsage.mockResolvedValue(failed);
    mockResendSend.mockRejectedValue(new Error('resend down'));
    await expect(cronHandler(event)).resolves.toBe(failed);
    expect(error).toHaveBeenCalledWith(expect.stringContaining('alert failed: resend down'));
  });

  it('logs the alert when Resend answers with an error instead of throwing', async () => {
    mockReportUsage.mockResolvedValue(failed);
    mockResendSend.mockResolvedValue({ data: null, error: { message: 'domain not verified' } });
    await expect(cronHandler(event)).resolves.toBe(failed);
    expect(error).toHaveBeenCalledWith(expect.stringContaining('domain not verified'));
  });
});
