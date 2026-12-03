import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { H3Event } from 'h3';
import type { IndustryTrendsSyncSummary } from '../../../utils/industryTrendsSync';

type CronHandler = (event: H3Event) => Promise<IndustryTrendsSyncSummary>;

const mockConfig: { cronSecret: string | undefined; resendApiKey: string | undefined } = {
  cronSecret: 'cron-secret-123',
  resendApiKey: 're_test_123'
};
const getHeaderMock = vi.fn();

vi.stubGlobal('defineEventHandler', (fn: CronHandler) => fn);
vi.stubGlobal('useRuntimeConfig', () => mockConfig);
vi.stubGlobal('getHeader', getHeaderMock);
vi.stubGlobal(
  'createError',
  (err: { statusCode?: number; statusMessage?: string }) => new Error(err.statusMessage)
);

const { mockResendSend, mockRunIndustryTrendsSync } = vi.hoisted(() => ({
  mockResendSend: vi.fn(),
  mockRunIndustryTrendsSync: vi.fn()
}));

vi.mock('resend', () => ({
  Resend: class Resend {
    emails = { send: mockResendSend };
  }
}));

vi.mock('../../../utils/industryTrendsSync', () => ({
  runIndustryTrendsSync: mockRunIndustryTrendsSync
}));

const ukUpdated = {
  country: 'gb',
  status: 'ok',
  skipped: false,
  latestMonth: '2026-09',
  industryCount: 19
} as const;
const usQuiet = {
  country: 'us',
  status: 'ok',
  skipped: true,
  latestMonth: '2026-10',
  industryCount: 16
} as const;
const usFailed = { country: 'us', status: 'error', error: 'BLS request failed' } as const;
const ukQuiet = { ...ukUpdated, skipped: true } as const;

let cronHandler: CronHandler;
let logSpy: ReturnType<typeof vi.spyOn>;
let errorSpy: ReturnType<typeof vi.spyOn>;

describe('cron/sync-trends', () => {
  beforeEach(async () => {
    vi.clearAllMocks();
    mockConfig.cronSecret = 'cron-secret-123';
    mockConfig.resendApiKey = 're_test_123';
    getHeaderMock.mockReturnValue('Bearer cron-secret-123');
    mockResendSend.mockResolvedValue({ id: 'email-1' });
    logSpy = vi.spyOn(console, 'log').mockImplementation(() => undefined);
    errorSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    if (!cronHandler) {
      cronHandler = (await import('../sync-trends.get')).default;
    }
  });

  it.each([
    ['a wrong bearer token', 'Bearer wrong-secret'],
    // same length as the configured secret, so timingSafeEqual itself runs
    ['a same-length wrong token', 'Bearer wrong-secret-99'],
    ['no authorization header', undefined]
  ])('rejects %s', async (_case, header) => {
    getHeaderMock.mockReturnValue(header);

    await expect(cronHandler({} as H3Event)).rejects.toThrow('Unauthorized');
    expect(mockRunIndustryTrendsSync).not.toHaveBeenCalled();
  });

  it('errors out if CRON_SECRET is not configured', async () => {
    mockConfig.cronSecret = undefined;

    await expect(cronHandler({} as H3Event)).rejects.toThrow('Cron job is misconfigured.');
  });

  it('runs an unforced sync and emails when a source wrote a new month', async () => {
    const summary = { results: [ukUpdated, usQuiet], wrote: true, failed: 0 };
    mockRunIndustryTrendsSync.mockResolvedValue(summary);

    expect(await cronHandler({} as H3Event)).toEqual(summary);
    expect(mockRunIndustryTrendsSync).toHaveBeenCalledWith({ force: false });
    expect(mockResendSend).toHaveBeenCalledWith({
      from: 'alerts@amiunderpaid.com',
      to: 'support@amiunderpaid.com',
      subject: 'Industry trends sync: new data',
      text: [
        'Daily industry-trends sync completed.',
        '',
        '- UK (ONS AWE): updated to 2026-09 (19 industries)',
        '- US (BLS CES): no new month (latest 2026-10)'
      ].join('\n')
    });
    expect(logSpy).toHaveBeenCalledWith(expect.stringContaining('updated to 2026-09'));
  });

  it('emails and logs an error when a source failed', async () => {
    mockRunIndustryTrendsSync.mockResolvedValue({
      results: [ukQuiet, usFailed],
      wrote: false,
      failed: 1
    });

    await cronHandler({} as H3Event);

    expect(mockResendSend).toHaveBeenCalledWith(
      expect.objectContaining({
        subject: '⚠️ Industry trends sync: 1 of 2 sources failed',
        text: expect.stringContaining(
          '- US (BLS CES): FAILED, last good data kept. BLS request failed'
        )
      })
    );
    expect(errorSpy).toHaveBeenCalledWith(expect.stringContaining('had 1 failure(s)'));
  });

  it('sends nothing on a quiet day but still logs the outcome', async () => {
    mockRunIndustryTrendsSync.mockResolvedValue({
      results: [ukQuiet, usQuiet],
      wrote: false,
      failed: 0
    });

    await cronHandler({} as H3Event);

    expect(mockResendSend).not.toHaveBeenCalled();
    expect(logSpy).toHaveBeenCalledWith(expect.stringContaining('no new month'));
  });

  it('logs instead of emailing when RESEND_API_KEY is missing', async () => {
    mockConfig.resendApiKey = undefined;
    mockRunIndustryTrendsSync.mockResolvedValue({ results: [ukUpdated], wrote: true, failed: 0 });

    await cronHandler({} as H3Event);

    expect(mockResendSend).not.toHaveBeenCalled();
    expect(errorSpy).toHaveBeenCalledWith(expect.stringContaining('No RESEND_API_KEY'));
  });

  it.each([
    ['an Error', new Error('resend down https://example.test/?api_key=secret-1')],
    ['a non-Error', 'resend down https://example.test/?api_key=secret-1']
  ])(
    'still returns the summary when the email fails with %s, logged redacted',
    async (_case, failure) => {
      const summary = { results: [ukUpdated], wrote: true, failed: 0 };
      mockRunIndustryTrendsSync.mockResolvedValue(summary);
      mockResendSend.mockRejectedValue(failure);

      expect(await cronHandler({} as H3Event)).toEqual(summary);
      expect(errorSpy).toHaveBeenCalledWith(
        'Failed to send industry-trends sync summary email',
        expect.stringContaining('resend down')
      );
      expect(JSON.stringify(errorSpy.mock.calls)).not.toContain('secret-1');
    }
  );
});
