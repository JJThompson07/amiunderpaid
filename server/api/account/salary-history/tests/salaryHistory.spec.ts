import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { H3Event } from 'h3';

// --- h3 globals over a fake event ---------------------------------------------------------------
type FakeEvent = { headers: Record<string, string>; status?: number; body?: unknown };
const fakeEvent = (body?: unknown): FakeEvent => ({ headers: {}, body });
const asEvent = (e: FakeEvent): H3Event => e as unknown as H3Event;

let enabled: unknown = true;
vi.stubGlobal('useRuntimeConfig', () => ({ public: { consumerAccountsEnabled: enabled } }));
vi.stubGlobal('setResponseHeader', (e: FakeEvent, name: string, value: string) => {
  e.headers[name] = value;
});
vi.stubGlobal('setResponseStatus', (e: FakeEvent, status: number) => {
  e.status = status;
});
vi.stubGlobal('readBody', async (e: FakeEvent) => {
  if (e.body instanceof Error) {
    throw e.body;
  }
  return e.body;
});
vi.stubGlobal('createError', (input: { statusCode: number; statusMessage: string }) =>
  Object.assign(new Error(input.statusMessage), input)
);

// --- collaborators: the real switch check, everything behind it faked ---------------------------
const requireConsumer = vi.fn();
const limitConsumerByIp = vi.fn();
vi.mock('../../../../utils/consumer/account', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  defineConsumerHandler: <T>(fn: T): T => fn,
  limitConsumerByIp,
  requireConsumer
}));
const getSalaryHistory = vi.fn();
const recordSalaryFromNudge = vi.fn();
vi.mock('../../../../utils/consumer/salaryHistory', () => ({
  getSalaryHistory,
  recordSalaryFromNudge
}));
vi.mock('../../../../utils/firebase', () => ({ useAdminFirestore: vi.fn() }));
const CHOSEN = { steps: [{ soc: '2133' }] };
const getDashboardChosenPath = vi.fn();
vi.mock('../../../../utils/consumer/paths', () => ({ getDashboardChosenPath }));

type Handler = (e: H3Event) => Promise<unknown>;
const getHandler = ((await import('../index.get')) as { default: Handler }).default;
const postHandler = ((await import('../index.post')) as { default: Handler }).default;

const HISTORY = { entries: [{ id: 'h1', amount: 54000 }], dismissal: null };
const WRITTEN = { profile: { uid: 'u1', salary: 58000 }, entries: [], dismissal: null };
const httpError = (statusCode: number): Error => Object.assign(new Error('x'), { statusCode });

beforeEach(() => {
  vi.clearAllMocks();
  enabled = true;
  requireConsumer.mockResolvedValue({ uid: 'u1', emailVerified: true, email: 'a@b.test' });
  getSalaryHistory.mockResolvedValue(HISTORY);
  recordSalaryFromNudge.mockResolvedValue(WRITTEN);
  getDashboardChosenPath.mockResolvedValue(null);
});

describe.each([
  ['GET', getHandler, undefined],
  ['POST', postHandler, { action: 'unchanged' }]
])('%s /api/account/salary-history gating', (_method, handler, body) => {
  it('answers 404 with the switch off, before any limit or auth', async () => {
    enabled = false;
    await expect(handler(asEvent(fakeEvent(body)))).rejects.toMatchObject({ statusCode: 404 });
    expect(limitConsumerByIp).not.toHaveBeenCalled();
    expect(requireConsumer).not.toHaveBeenCalled();
  });

  it('passes a rate-limit 429 through before auth', async () => {
    limitConsumerByIp.mockRejectedValueOnce(httpError(429));
    await expect(handler(asEvent(fakeEvent(body)))).rejects.toMatchObject({ statusCode: 429 });
    expect(requireConsumer).not.toHaveBeenCalled();
  });

  it('passes an auth failure through, touching no store', async () => {
    requireConsumer.mockRejectedValueOnce(httpError(401));
    await expect(handler(asEvent(fakeEvent(body)))).rejects.toMatchObject({ statusCode: 401 });
    expect(getSalaryHistory).not.toHaveBeenCalled();
    expect(recordSalaryFromNudge).not.toHaveBeenCalled();
  });
});

describe('GET /api/account/salary-history', () => {
  it("returns the caller's own history, never cached", async () => {
    const event = fakeEvent();
    await expect(getHandler(asEvent(event))).resolves.toEqual(HISTORY);
    expect(limitConsumerByIp).toHaveBeenCalledWith(expect.anything(), 'salaryHistoryRead');
    expect(getSalaryHistory).toHaveBeenCalledWith('u1');
    expect(event.headers['Cache-Control']).toBe('private, no-store');
  });

  it('passes a store failure on for the handler wrapper to make opaque', async () => {
    getSalaryHistory.mockRejectedValueOnce(new Error('firestore down'));
    await expect(getHandler(asEvent(fakeEvent()))).rejects.toThrow('firestore down');
  });
});

describe('POST /api/account/salary-history', () => {
  it('records a new salary and answers 201, never cached', async () => {
    const event = fakeEvent({ action: 'save', salary: 58000.2 });
    await expect(postHandler(asEvent(event))).resolves.toEqual({
      ...WRITTEN,
      profile: { ...WRITTEN.profile, chosenPath: null }
    });
    expect(limitConsumerByIp).toHaveBeenCalledWith(expect.anything(), 'salaryHistoryWrite');
    expect(recordSalaryFromNudge).toHaveBeenCalledWith('u1', { action: 'save', salary: 58000 });
    expect(event.status).toBe(201);
    expect(event.headers['Cache-Control']).toBe('private, no-store');
  });

  // the dashboard replaces its profile with this one: dropping the chosen path would blank the
  // next move card until a reload
  it('answers the profile with its chosen path, as GET /api/account does', async () => {
    getDashboardChosenPath.mockResolvedValueOnce(CHOSEN);
    const result = (await postHandler(asEvent(fakeEvent({ action: 'unchanged' })))) as {
      profile: { chosenPath: unknown };
    };
    expect(getDashboardChosenPath).toHaveBeenCalledWith(WRITTEN.profile);
    expect(result.profile.chosenPath).toEqual(CHOSEN);
  });

  it('records an unchanged confirmation', async () => {
    await postHandler(asEvent(fakeEvent({ action: 'unchanged' })));
    expect(recordSalaryFromNudge).toHaveBeenCalledWith('u1', { action: 'unchanged' });
  });

  it('records an earlier salary for pay vs prices (openspec money-and-place)', async () => {
    await postHandler(asEvent(fakeEvent({ action: 'previous', salary: 55000, month: '2025-03' })));
    expect(recordSalaryFromNudge).toHaveBeenCalledWith('u1', {
      action: 'previous',
      salary: 55000,
      month: '2025-03'
    });
  });

  it.each([
    ['no body', undefined],
    ['an unreadable body', new Error('bad json')],
    ['a zero salary', { action: 'save', salary: 0 }],
    ['an unknown action', { action: 'delete' }],
    ['an earlier salary with no month', { action: 'previous', salary: 55000 }],
    ['an earlier salary with a bad month', { action: 'previous', salary: 55000, month: '2025-13' }]
  ])('answers 400 for %s, writing nothing', async (_label, body) => {
    await expect(postHandler(asEvent(fakeEvent(body)))).rejects.toMatchObject({
      statusCode: 400,
      data: { reason: 'invalid-salary' }
    });
    expect(recordSalaryFromNudge).not.toHaveBeenCalled();
  });
});
