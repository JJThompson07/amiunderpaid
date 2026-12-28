import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { H3Event } from 'h3';

// --- h3 globals over a fake event ---------------------------------------------------------------
type FakeEvent = { headers: Record<string, string>; body?: unknown };
const fakeEvent = (body: unknown = VALID_BODY): FakeEvent => ({ headers: {}, body });
const asEvent = (e: FakeEvent): H3Event => e as unknown as H3Event;

let enabled: unknown = true;
vi.stubGlobal('useRuntimeConfig', () => ({ public: { consumerAccountsEnabled: enabled } }));
vi.stubGlobal('setResponseHeader', (e: FakeEvent, name: string, value: string) => {
  e.headers[name] = value;
});
vi.stubGlobal('readBody', async (e: FakeEvent) => e.body);
vi.stubGlobal('createError', (input: { statusCode: number; statusMessage: string }) =>
  Object.assign(new Error(input.statusMessage), input)
);
vi.stubGlobal('defineEventHandler', <T>(fn: T): T => fn);
vi.stubGlobal(
  'isError',
  (error: unknown): boolean => typeof (error as { statusCode?: unknown })?.statusCode === 'number'
);

// --- collaborators: the real switch check, wrapper and body parser, the rest faked --------------
const requireConsumer = vi.fn();
const limitConsumerByIp = vi.fn();
const getConsumerAccount = vi.fn();
vi.mock('../../../utils/consumer/account', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  getConsumerAccount,
  limitConsumerByIp,
  requireConsumer
}));
const compareJobsForAccount = vi.fn();
vi.mock('../../../utils/consumer/jobComparisons', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  compareJobsForAccount
}));
const requireSiteRequest = vi.fn();
vi.mock('../../../utils/siteRequest', () => ({ requireSiteRequest }));
vi.mock('../../../utils/firebase', () => ({ useAdminFirestore: vi.fn() }));

const handler = (
  (await import('../job-comparisons.post')) as { default: (e: H3Event) => Promise<unknown> }
).default;

const VALID_BODY = {
  country: 'UK',
  title: 'Software developer',
  items: [{ id: 1, locationName: 'Leeds', salaryMin: 50000, salaryMax: 60000 }]
};
const ACCOUNT = { uid: 'u1', salary: 58000 };
const READY = { supported: true, status: 'ready', resolvedSoc: '2134', comparisons: {} };
const httpError = (statusCode: number): Error => Object.assign(new Error('x'), { statusCode });

beforeEach(() => {
  vi.clearAllMocks();
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
  enabled = true;
  requireConsumer.mockResolvedValue({ uid: 'u1', emailVerified: true, email: 'a@b.test' });
  getConsumerAccount.mockResolvedValue(ACCOUNT);
  compareJobsForAccount.mockResolvedValue(READY);
});

describe('POST /api/account/job-comparisons', () => {
  it('checks the site request before anything else', async () => {
    requireSiteRequest.mockImplementationOnce(() => {
      throw httpError(403);
    });
    await expect(handler(asEvent(fakeEvent()))).rejects.toMatchObject({ statusCode: 403 });
    expect(limitConsumerByIp).not.toHaveBeenCalled();
    expect(requireConsumer).not.toHaveBeenCalled();
  });

  it('answers 404 with the switch off, before any limit or auth', async () => {
    enabled = false;
    await expect(handler(asEvent(fakeEvent()))).rejects.toMatchObject({ statusCode: 404 });
    expect(limitConsumerByIp).not.toHaveBeenCalled();
    expect(requireConsumer).not.toHaveBeenCalled();
  });

  it('passes a rate-limit 429 and an auth 401 through', async () => {
    limitConsumerByIp.mockRejectedValueOnce(httpError(429));
    await expect(handler(asEvent(fakeEvent()))).rejects.toMatchObject({ statusCode: 429 });
    expect(requireConsumer).not.toHaveBeenCalled();
    requireConsumer.mockRejectedValueOnce(httpError(401));
    await expect(handler(asEvent(fakeEvent()))).rejects.toMatchObject({ statusCode: 401 });
    expect(getConsumerAccount).not.toHaveBeenCalled();
  });

  it("compares the adverts with the caller's own account, never cached", async () => {
    const event = fakeEvent();
    await expect(handler(asEvent(event))).resolves.toEqual(READY);
    expect(limitConsumerByIp).toHaveBeenCalledWith(expect.anything(), 'jobComparisons');
    expect(getConsumerAccount).toHaveBeenCalledWith('u1');
    expect(compareJobsForAccount).toHaveBeenCalledWith(
      ACCOUNT,
      expect.objectContaining({
        country: 'UK',
        items: [
          {
            id: '1',
            locationName: 'Leeds',
            salaryMin: 50000,
            salaryMax: 60000,
            salaryPeriod: null,
            contractTime: null
          }
        ]
      })
    );
    expect(event.headers['Cache-Control']).toBe('private, no-store');
  });

  it('refuses a malformed body with a 400 before reading the account', async () => {
    await expect(handler(asEvent(fakeEvent({ country: 'FR' })))).rejects.toMatchObject({
      statusCode: 400
    });
    expect(getConsumerAccount).not.toHaveBeenCalled();
  });

  it('answers 404 when the account is missing', async () => {
    getConsumerAccount.mockResolvedValueOnce(null);
    await expect(handler(asEvent(fakeEvent()))).rejects.toMatchObject({ statusCode: 404 });
  });

  it('turns an unexpected failure into an opaque 503', async () => {
    compareJobsForAccount.mockRejectedValueOnce(new Error('Firestore exploded at uk_rents'));
    await expect(handler(asEvent(fakeEvent()))).rejects.toMatchObject({
      statusCode: 503,
      statusMessage: 'Temporarily unavailable. Please retry shortly.'
    });
  });

  it('passes a US search through and answers 503 when no exchange rate is available (us-job-comparisons)', async () => {
    const body = { ...VALID_BODY, country: 'USA', soc: '15-1252' };
    await expect(handler(asEvent(fakeEvent(body)))).resolves.toEqual(READY);
    expect(compareJobsForAccount).toHaveBeenCalledWith(
      ACCOUNT,
      expect.objectContaining({ country: 'USA', soc: '15-1252' })
    );
    compareJobsForAccount.mockRejectedValueOnce(
      Object.assign(new Error('Exchange rate data temporarily unavailable.'), {
        statusCode: 503,
        statusMessage: 'Exchange rate data temporarily unavailable.'
      })
    );
    await expect(handler(asEvent(fakeEvent(body)))).rejects.toMatchObject({ statusCode: 503 });
  });
});
