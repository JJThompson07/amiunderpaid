// POST /api/account/cv/transfer-factors (openspec cv-confirm-form) with the real switch and request
// checks and the factor lookup faked.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { H3Event } from 'h3';

type FakeEvent = { body?: unknown };
const asEvent = (e: FakeEvent): H3Event => e as unknown as H3Event;

let enabled: unknown = true;
vi.stubGlobal('useRuntimeConfig', () => ({ public: { consumerAccountsEnabled: enabled } }));
vi.stubGlobal('readBody', async (e: FakeEvent) => {
  if (e.body instanceof Error) {
    throw e.body;
  }
  return e.body;
});
vi.stubGlobal(
  'createError',
  (input: { statusCode: number; statusMessage: string; data?: unknown }) =>
    Object.assign(new Error(input.statusMessage), input)
);

const requireConsumer = vi.fn();
const limitConsumerByIp = vi.fn();
vi.mock('../../../../utils/consumer/account', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  defineConsumerHandler: <T>(fn: T): T => fn,
  limitConsumerByIp,
  requireConsumer
}));
vi.mock('../../../../utils/firebase', () => ({ useAdminFirestore: vi.fn() }));
const transferFactorsFor = vi.fn();
vi.mock('../../../../utils/cv/versions', () => ({ transferFactorsFor }));

const { default: handler } = (await import('../transfer-factors.post')) as {
  default: (event: H3Event) => Promise<unknown>;
};

beforeEach(() => {
  vi.clearAllMocks();
  enabled = true;
  requireConsumer.mockResolvedValue({ uid: 'u1' });
  transferFactorsFor.mockResolvedValue({ factors: { '3131': 0.5 }, unavailable: false });
});

describe('POST /api/account/cv/transfer-factors', () => {
  it('answers 404 with the switch off before checking anything', async () => {
    enabled = false;
    await expect(handler(asEvent({ body: {} }))).rejects.toMatchObject({ statusCode: 404 });
    expect(limitConsumerByIp).not.toHaveBeenCalled();
  });

  it('answers 401 signed out without looking anything up', async () => {
    requireConsumer.mockRejectedValue(Object.assign(new Error('Sign in'), { statusCode: 401 }));
    await expect(
      handler(asEvent({ body: { currentSoc: '2134', otherSocs: ['3131'] } }))
    ).rejects.toMatchObject({ statusCode: 401 });
    expect(transferFactorsFor).not.toHaveBeenCalled();
  });

  it('gives the real factors behind the IP limit', async () => {
    await expect(
      handler(asEvent({ body: { currentSoc: '2134', otherSocs: ['3131'] } }))
    ).resolves.toEqual({ factors: { '3131': 0.5 }, unavailable: false });
    expect(limitConsumerByIp).toHaveBeenCalledWith(expect.anything(), 'cvTransferFactors');
    expect(transferFactorsFor).toHaveBeenCalledWith('2134', ['3131']);
  });

  it('takes US job group codes (openspec us-accounts-profile)', async () => {
    await handler(asEvent({ body: { currentSoc: '15-1252', otherSocs: ['15-1253'] } }));
    expect(transferFactorsFor).toHaveBeenCalledWith('15-1252', ['15-1253']);
  });

  it.each([
    ['an unreadable body', new Error('bad json')],
    ['no body', null],
    ['a bad current SOC', { currentSoc: '21', otherSocs: [] }],
    ['other SOCs that are not a list', { currentSoc: '2134', otherSocs: '3131' }],
    ['a bad other SOC', { currentSoc: '2134', otherSocs: ['3131', 'x'] }],
    [
      'too many other SOCs',
      { currentSoc: '2134', otherSocs: Array.from({ length: 31 }, () => '3131') }
    ]
  ])('answers 400 for %s', async (_label, body) => {
    await expect(handler(asEvent({ body }))).rejects.toMatchObject({
      statusCode: 400,
      data: { reason: 'invalid-soc-code' }
    });
    expect(transferFactorsFor).not.toHaveBeenCalled();
  });
});
