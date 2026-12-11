import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { H3Event } from 'h3';
import type { PrewarmSummary } from '../../../utils/prewarm';

type CronHandler = (event: H3Event) => Promise<PrewarmSummary>;

const mockConfig: {
  cronSecret: string | undefined;
  resendApiKey: string | undefined;
  reedPrewarmCallBudget: number | string | undefined;
} = { cronSecret: 'cron-secret-123', resendApiKey: 're_test_123', reedPrewarmCallBudget: 300 };
const getHeaderMock = vi.fn();

vi.stubGlobal('defineEventHandler', (fn: CronHandler) => fn);
vi.stubGlobal('useRuntimeConfig', () => mockConfig);
vi.stubGlobal('getHeader', getHeaderMock);
vi.stubGlobal('createError', (err: { statusCode?: number; statusMessage?: string }) =>
  Object.assign(new Error(err.statusMessage), { statusCode: err.statusCode })
);

const { mockResendSend, mockPrewarm, mockGetReedUsage } = vi.hoisted(() => ({
  mockResendSend: vi.fn(),
  mockPrewarm: vi.fn(),
  mockGetReedUsage: vi.fn()
}));

vi.mock('resend', () => ({
  Resend: class Resend {
    emails = { send: mockResendSend };
  }
}));
vi.mock('../../../utils/prewarm', () => ({ prewarm: mockPrewarm }));
vi.mock('../../../utils/providerQuota', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  getReedUsage: mockGetReedUsage
}));

const summary: PrewarmSummary = {
  ranked: 88,
  refreshed: 40,
  skippedFresh: 30,
  failed: 0,
  callsSpent: 80,
  stopped: 'done',
  failures: []
};
const usage = {
  docId: 'reed-2026-11',
  day: '30',
  today: 120,
  month: 3000,
  dailyCap: 1000,
  monthlyCap: 30000,
  reserve: 50
};

let cronHandler: CronHandler;
let logSpy: ReturnType<typeof vi.spyOn>;
let errorSpy: ReturnType<typeof vi.spyOn>;

describe('cron/prewarm-live', () => {
  beforeEach(async () => {
    vi.clearAllMocks();
    mockConfig.cronSecret = 'cron-secret-123';
    mockConfig.resendApiKey = 're_test_123';
    mockConfig.reedPrewarmCallBudget = 300;
    getHeaderMock.mockReturnValue('Bearer cron-secret-123');
    mockPrewarm.mockResolvedValue(summary);
    mockGetReedUsage.mockResolvedValue(usage);
    mockResendSend.mockResolvedValue({ id: 'email-1' });
    logSpy = vi.spyOn(console, 'log').mockImplementation(() => undefined);
    errorSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    cronHandler ??= (await import('../prewarm-live.get')).default;
  });

  it('401s without the right CRON_SECRET and makes no provider calls', async () => {
    getHeaderMock.mockReturnValue('Bearer wrong');

    await expect(cronHandler({} as H3Event)).rejects.toMatchObject({ statusCode: 401 });
    expect(mockPrewarm).not.toHaveBeenCalled();
  });

  it('emails a redacted crash alert and 500s when the pre-warm throws', async () => {
    mockPrewarm.mockRejectedValue(new Error('GET https://x/?api_key=hunter2 failed'));

    await expect(cronHandler({} as H3Event)).rejects.toMatchObject({ statusCode: 500 });

    expect(mockResendSend).toHaveBeenCalledTimes(1);
    const [email] = mockResendSend.mock.calls[0]!;
    expect(email.subject).toBe('🚨 Live pre-warm crashed');
    expect(email.text).not.toContain('hunter2');
    expect(errorSpy).toHaveBeenCalled();
  });

  it('still 500s on a crash with no Resend key, or when the alert email fails', async () => {
    mockPrewarm.mockRejectedValue('boom');
    mockResendSend.mockRejectedValue(new Error('resend down'));
    await expect(cronHandler({} as H3Event)).rejects.toMatchObject({ statusCode: 500 });

    mockConfig.resendApiKey = undefined;
    mockResendSend.mockClear();
    await expect(cronHandler({} as H3Event)).rejects.toMatchObject({ statusCode: 500 });
    expect(mockResendSend).not.toHaveBeenCalled();
  });

  it('runs within the configured budget and emails the summary with Reed usage', async () => {
    mockConfig.reedPrewarmCallBudget = '200';

    expect(await cronHandler({} as H3Event)).toEqual(summary);

    expect(mockPrewarm).toHaveBeenCalledWith(200);
    const email = mockResendSend.mock.calls[0]![0];
    expect(email).toMatchObject({
      from: 'alerts@amiunderpaid.com',
      to: 'support@amiunderpaid.com',
      subject: 'Live pre-warm: 40 refreshed, 80 Reed calls'
    });
    expect(email.text).toContain('Reed calls spent: 80 of 200');
    expect(email.text).toContain('Stopped because every ranked search was checked.');
    expect(email.text).toContain('today 120 of 1000, this month 3000 of 30000 (reserve 50)');
    expect(logSpy).toHaveBeenCalledWith(expect.stringContaining('Refreshed: 40'));
  });

  it('flags failures in the subject and lists them', async () => {
    mockPrewarm.mockResolvedValue({
      ...summary,
      failed: 2,
      stopped: 'quota',
      failures: ['nurse / UK: 500', 'chef / leeds: timeout']
    });

    await cronHandler({} as H3Event);

    const email = mockResendSend.mock.calls[0]![0];
    expect(email.subject).toBe('⚠️ Live pre-warm: 40 refreshed, 2 failed');
    expect(email.text).toContain('the Reed daily or monthly budget refused');
    expect(email.text).toContain('- chef / leeds: timeout');
  });

  it('still reports when usage cannot be read, and reads a blank budget as the default', async () => {
    mockGetReedUsage.mockRejectedValue(new Error('down'));
    // Nitro applies a blank NUXT_REED_PREWARM_CALL_BUDGET as "", not as unset
    mockConfig.reedPrewarmCallBudget = '';

    await cronHandler({} as H3Event);

    expect(mockPrewarm).toHaveBeenCalledWith(300);
    expect(mockResendSend.mock.calls[0]![0].text).toContain('Reed usage: could not be read.');
  });

  it('does not fail the run when the email fails', async () => {
    mockResendSend.mockRejectedValue(new Error('POST https://x/?api_key=hunter2 failed'));

    await expect(cronHandler({} as H3Event)).resolves.toEqual(summary);
    expect(errorSpy).toHaveBeenCalledWith(
      'Failed to send live pre-warm summary email',
      expect.stringContaining('failed')
    );
    expect(JSON.stringify(errorSpy.mock.calls)).not.toContain('hunter2');
  });

  it('logs instead of emailing without a Resend key', async () => {
    mockConfig.resendApiKey = undefined;

    await expect(cronHandler({} as H3Event)).resolves.toEqual(summary);
    expect(mockResendSend).not.toHaveBeenCalled();
    expect(errorSpy).toHaveBeenCalledWith(expect.stringContaining('No RESEND_API_KEY'));
  });
});
