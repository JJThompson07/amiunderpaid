import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { H3Event } from 'h3';

// --- h3 globals over a fake event ---------------------------------------------------------------
type FakeEvent = { body: unknown; status: number };
const fakeEvent = (body: unknown = undefined): FakeEvent => ({ body, status: 200 });
const asEvent = (e: FakeEvent): H3Event => e as unknown as H3Event;

let enabled: unknown = true;
vi.stubGlobal('useRuntimeConfig', () => ({ public: { consumerAccountsEnabled: enabled } }));
vi.stubGlobal('readBody', async (e: FakeEvent) => {
  if (e.body instanceof Error) {
    throw e.body;
  }
  return e.body;
});
vi.stubGlobal('setResponseStatus', (e: FakeEvent, status: number) => {
  e.status = status;
});
vi.stubGlobal('createError', (input: { statusCode: number; statusMessage: string }) =>
  Object.assign(new Error(input.statusMessage), input)
);

// --- collaborators: the real switch check, everything behind it faked ---------------------------
const requireConsumer = vi.fn();
const limitConsumerByIp = vi.fn();
const getConsumerAccount = vi.fn();
const createConsumerAccount = vi.fn();
const updateConsumerProfile = vi.fn();
vi.mock('../../../utils/consumer/account', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  defineConsumerHandler: <T>(fn: T): T => fn,
  createConsumerAccount,
  getConsumerAccount,
  limitConsumerByIp,
  requireConsumer,
  updateConsumerProfile
}));
vi.mock('../../../utils/firebase', () => ({ useAdminFirestore: vi.fn() }));
const CHOSEN = {
  steps: [],
  label: 'strong',
  weakestOverlap: 0.4,
  endPay: null,
  gainOverUserPct: null
};
const getDashboardChosenPath = vi.fn();
vi.mock('../../../utils/consumer/paths', () => ({ getDashboardChosenPath }));

type Handler = (event: H3Event) => Promise<unknown>;
const load = async (path: string): Promise<Handler> =>
  ((await import(path)) as { default: Handler }).default;
const post = await load('../index.post');
const get = await load('../index.get');
const patch = await load('../index.patch');

const PROFILE = {
  uid: 'u1',
  displayName: 'Alex',
  country: 'uk',
  salary: null,
  jobTitle: null,
  socCode: null,
  matchedRole: null,
  location: null,
  locationGss: null,
  payDataConsent: false,
  payDataConsentAt: null,
  freeCvReadUsedAt: null,
  freeCvReadDepth: null,
  createdAt: '2026-12-13T10:00:00.000Z',
  updatedAt: '2026-12-13T10:00:00.000Z'
};

beforeEach(() => {
  vi.clearAllMocks();
  enabled = true;
  requireConsumer.mockResolvedValue({ uid: 'u1', emailVerified: false, email: 'a@b.test' });
  getDashboardChosenPath.mockResolvedValue(null);
});

describe('with the switch off', () => {
  it.each([
    ['POST', post],
    ['GET', get],
    ['PATCH', patch]
  ] as const)('%s answers 404 before any auth, limit or store work', async (_m, handler) => {
    enabled = false;
    await expect(handler(asEvent(fakeEvent({ displayName: 'Alex' })))).rejects.toMatchObject({
      statusCode: 404
    });
    expect(limitConsumerByIp).not.toHaveBeenCalled();
    expect(requireConsumer).not.toHaveBeenCalled();
    expect(getConsumerAccount).not.toHaveBeenCalled();
    expect(createConsumerAccount).not.toHaveBeenCalled();
    expect(updateConsumerProfile).not.toHaveBeenCalled();
  });
});

describe('POST /api/account', () => {
  it('creates the profile with the normalised display name and answers 201', async () => {
    createConsumerAccount.mockResolvedValueOnce({ profile: PROFILE, created: true });
    const event = fakeEvent({ displayName: '  Alex  ' });
    await expect(post(asEvent(event))).resolves.toEqual({ profile: PROFILE, created: true });
    expect(limitConsumerByIp).toHaveBeenCalledWith(expect.anything(), 'create');
    expect(createConsumerAccount).toHaveBeenCalledWith('u1', {
      displayName: 'Alex',
      email: 'a@b.test'
    });
    expect(event.status).toBe(201);
  });

  it.each([undefined, {}, { displayName: null }, new Error('bad json')])(
    'creates it with no display name for body %j, answering 200 when it existed',
    async (body) => {
      createConsumerAccount.mockResolvedValueOnce({ profile: PROFILE, created: false });
      const event = fakeEvent(body);
      await post(asEvent(event));
      expect(createConsumerAccount).toHaveBeenCalledWith('u1', {
        displayName: null,
        email: 'a@b.test'
      });
      expect(event.status).toBe(200);
    }
  );

  it('answers 400 for an invalid display name', async () => {
    await expect(post(asEvent(fakeEvent({ displayName: 'A' })))).rejects.toMatchObject({
      statusCode: 400
    });
    expect(createConsumerAccount).not.toHaveBeenCalled();
  });

  it('passes an auth failure through', async () => {
    requireConsumer.mockRejectedValueOnce(Object.assign(new Error('x'), { statusCode: 401 }));
    await expect(post(asEvent(fakeEvent()))).rejects.toMatchObject({ statusCode: 401 });
  });
});

describe('the dashboard chosen path (paths-unlock)', () => {
  it('adds the current job group’s chosen path to GET and PATCH', async () => {
    getDashboardChosenPath.mockResolvedValue(CHOSEN);
    getConsumerAccount.mockResolvedValueOnce(PROFILE);
    await expect(get(asEvent(fakeEvent()))).resolves.toEqual({
      profile: { ...PROFILE, chosenPath: CHOSEN }
    });
    updateConsumerProfile.mockResolvedValueOnce({ ...PROFILE, socCode: '2133' });
    await expect(patch(asEvent(fakeEvent({ socCode: '2133' })))).resolves.toMatchObject({
      profile: { socCode: '2133', chosenPath: CHOSEN }
    });
    expect(getDashboardChosenPath).toHaveBeenLastCalledWith(
      expect.objectContaining({ socCode: '2133' })
    );
  });
});

describe('GET /api/account', () => {
  it('returns the profile', async () => {
    getConsumerAccount.mockResolvedValueOnce(PROFILE);
    await expect(get(asEvent(fakeEvent()))).resolves.toEqual({
      profile: { ...PROFILE, chosenPath: null }
    });
    // the email lets a free read used on a deleted account show as used (openspec credits)
    expect(getConsumerAccount).toHaveBeenCalledWith('u1', { email: 'a@b.test' });
    expect(limitConsumerByIp).toHaveBeenCalledWith(expect.anything(), 'read');
  });

  it('answers 404 when there is none', async () => {
    getConsumerAccount.mockResolvedValueOnce(null);
    await expect(get(asEvent(fakeEvent()))).rejects.toMatchObject({ statusCode: 404 });
  });
});

describe('PATCH /api/account', () => {
  it('passes the body to the profile update and returns the saved profile', async () => {
    updateConsumerProfile.mockResolvedValueOnce(PROFILE);
    const body = { displayName: 'Alex', salary: 45_000, socCode: '2134', location: 'CV34' };
    await expect(patch(asEvent(fakeEvent(body)))).resolves.toEqual({
      profile: { ...PROFILE, chosenPath: null }
    });
    expect(updateConsumerProfile).toHaveBeenCalledWith('u1', body);
    expect(limitConsumerByIp).toHaveBeenCalledWith(expect.anything(), 'update');
  });

  it.each([undefined, new Error('bad json')])(
    'passes an empty object on for body %j, which the update refuses',
    async (body) => {
      updateConsumerProfile.mockRejectedValueOnce(
        Object.assign(new Error('Nothing to update.'), { statusCode: 400 })
      );
      await expect(patch(asEvent(fakeEvent(body)))).rejects.toMatchObject({ statusCode: 400 });
      expect(updateConsumerProfile).toHaveBeenCalledWith('u1', {});
    }
  );
});
