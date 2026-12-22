import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { H3Event } from 'h3';

type FakeEvent = { headers: Record<string, string> };
const fakeEvent = (): FakeEvent => ({ headers: {} });
const asEvent = (e: FakeEvent): H3Event => e as unknown as H3Event;

let enabled: unknown = true;
vi.stubGlobal('useRuntimeConfig', () => ({ public: { consumerAccountsEnabled: enabled } }));
vi.stubGlobal('setResponseHeader', (e: FakeEvent, name: string, value: string) => {
  e.headers[name] = value;
});
vi.stubGlobal('createError', (input: { statusCode: number; statusMessage: string }) =>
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
const dismissSalaryNudge = vi.fn();
vi.mock('../../../../utils/consumer/salaryHistory', () => ({ dismissSalaryNudge }));
vi.mock('../../../../utils/firebase', () => ({ useAdminFirestore: vi.fn() }));

const handler = ((await import('../dismiss.post')) as { default: (e: H3Event) => Promise<unknown> })
  .default;

const DISMISSAL = { dismissal: { reason: 'role', roleTitle: 'lead' } };
const httpError = (statusCode: number): Error => Object.assign(new Error('x'), { statusCode });

beforeEach(() => {
  vi.clearAllMocks();
  enabled = true;
  requireConsumer.mockResolvedValue({ uid: 'u1', emailVerified: true, email: 'a@b.test' });
  dismissSalaryNudge.mockResolvedValue(DISMISSAL);
});

describe('POST /api/account/salary-nudge/dismiss', () => {
  it('answers 404 with the switch off, before any limit or auth', async () => {
    enabled = false;
    await expect(handler(asEvent(fakeEvent()))).rejects.toMatchObject({ statusCode: 404 });
    expect(limitConsumerByIp).not.toHaveBeenCalled();
    expect(requireConsumer).not.toHaveBeenCalled();
  });

  it("dismisses the caller's own due nudge, never cached", async () => {
    const event = fakeEvent();
    await expect(handler(asEvent(event))).resolves.toEqual(DISMISSAL);
    expect(limitConsumerByIp).toHaveBeenCalledWith(expect.anything(), 'salaryNudgeDismiss');
    expect(dismissSalaryNudge).toHaveBeenCalledWith('u1');
    expect(event.headers['Cache-Control']).toBe('private, no-store');
  });

  it('passes a rate-limit 429 and an auth failure through', async () => {
    limitConsumerByIp.mockRejectedValueOnce(httpError(429));
    await expect(handler(asEvent(fakeEvent()))).rejects.toMatchObject({ statusCode: 429 });
    requireConsumer.mockRejectedValueOnce(httpError(401));
    await expect(handler(asEvent(fakeEvent()))).rejects.toMatchObject({ statusCode: 401 });
    expect(dismissSalaryNudge).not.toHaveBeenCalled();
  });
});
