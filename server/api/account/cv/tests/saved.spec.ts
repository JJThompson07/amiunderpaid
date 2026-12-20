// cspell:ignore Thamesford
// The saved-CV routes (openspec saved-cvs) with the real switch check, request checks and
// anonymisation, and the Firestore store faked.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { H3Event } from 'h3';

type FakeEvent = { body?: unknown; id?: string };
const asEvent = (e: FakeEvent): H3Event => e as unknown as H3Event;

let enabled: unknown = true;
const statuses: number[] = [];
vi.stubGlobal('useRuntimeConfig', () => ({ public: { consumerAccountsEnabled: enabled } }));
vi.stubGlobal('readBody', async (e: FakeEvent) => {
  if (e.body instanceof Error) {
    throw e.body;
  }
  return e.body;
});
vi.stubGlobal('getRouterParam', (e: FakeEvent, name: string) => (name === 'id' ? e.id : undefined));
vi.stubGlobal('setResponseStatus', (_e: unknown, status: number) => {
  statuses.push(status);
});
vi.stubGlobal(
  'createError',
  (input: { statusCode: number; statusMessage: string; data?: unknown }) =>
    Object.assign(new Error(input.statusMessage), input)
);

const requireConsumer = vi.fn();
const limitConsumerByIp = vi.fn();
const limitConsumerByUser = vi.fn();
const getConsumerAccount = vi.fn();
const updateConsumerProfile = vi.fn();
vi.mock('../../../../utils/consumer/account', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  defineConsumerHandler: <T>(fn: T): T => fn,
  getConsumerAccount,
  limitConsumerByIp,
  limitConsumerByUser,
  requireConsumer,
  updateConsumerProfile
}));
vi.mock('../../../../utils/firebase', () => ({ useAdminFirestore: vi.fn() }));

const listSavedCvs = vi.fn();
const saveSavedCv = vi.fn();
const updateSavedCv = vi.fn();
const deleteSavedCv = vi.fn();
vi.mock('../../../../utils/cv/saved', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  deleteSavedCv,
  listSavedCvs,
  saveSavedCv,
  updateSavedCv
}));

type Handler = (event: H3Event) => Promise<unknown>;
const load = async (path: string): Promise<Handler> =>
  ((await import(path)) as { default: Handler }).default;
const list = await load('../index.get');
const save = await load('../index.post');
const update = await load('../[id].patch');
const remove = await load('../[id].delete');
const confirm = await load('../confirm.post');

const TEXT = [
  'Sam Fielding',
  'Shift Manager',
  'sam.fielding@example.com | 07700 900123',
  '',
  'Experience',
  'Thamesford Manufacturing Ltd',
  'Shift Manager, Jan 2020 - Present',
  'Ran the night shift; Sam Fielding trained twelve new starters.'
].join('\n');

const saveBody = (overrides: Record<string, unknown> = {}): FakeEvent => ({
  body: {
    text: TEXT,
    candidateName: 'Sam Fielding',
    employerMode: 'remove_for_me',
    aiConsent: true,
    name: '  Shift   manager CV ',
    ...overrides
  }
});

const SAVED = { id: 'cv1', name: 'Shift manager CV', inUse: true };

const reasonOf = async (promise: Promise<unknown>): Promise<string> =>
  promise.then(
    () => 'no error',
    (error: { statusCode?: number; data?: { reason?: string } }) =>
      `${error.statusCode}${error.data?.reason ? ` ${error.data.reason}` : ''}`
  );

beforeEach(() => {
  vi.clearAllMocks();
  statuses.length = 0;
  enabled = true;
  requireConsumer.mockResolvedValue({ uid: 'u1', emailVerified: true, email: 'a@b.test' });
  getConsumerAccount.mockResolvedValue({
    uid: 'u1',
    payDataConsent: false,
    jobTitle: null,
    matchedRole: null
  });
  listSavedCvs.mockResolvedValue([SAVED]);
  saveSavedCv.mockResolvedValue(SAVED);
  updateSavedCv.mockResolvedValue({ cv: SAVED, cvs: [SAVED] });
  deleteSavedCv.mockResolvedValue({ deleted: true, inUseId: null });
});

describe('with the switch off', () => {
  it.each([
    ['GET', list, {}],
    ['POST', save, saveBody()],
    ['PATCH', update, { id: 'cv1', body: { name: 'A' } }],
    ['DELETE', remove, { id: 'cv1' }]
  ] as const)('%s answers 404 before checking anything', async (_method, handler, event) => {
    enabled = false;
    await expect(handler(asEvent(event))).rejects.toMatchObject({ statusCode: 404 });
    expect(limitConsumerByIp).not.toHaveBeenCalled();
    expect(requireConsumer).not.toHaveBeenCalled();
  });
});

describe('signed out', () => {
  it.each([
    ['GET', list, {}],
    ['POST', save, saveBody()],
    ['PATCH', update, { id: 'cv1', body: { name: 'A' } }],
    ['DELETE', remove, { id: 'cv1' }]
  ] as const)('%s answers 401 and touches no CV', async (_method, handler, event) => {
    requireConsumer.mockRejectedValue(Object.assign(new Error('Sign in'), { statusCode: 401 }));
    await expect(handler(asEvent(event))).rejects.toMatchObject({ statusCode: 401 });
    for (const store of [listSavedCvs, saveSavedCv, updateSavedCv, deleteSavedCv]) {
      expect(store).not.toHaveBeenCalled();
    }
  });
});

describe('rate limits', () => {
  it.each([
    ['GET', list, {}, 'cvList'],
    ['POST', save, saveBody(), 'cvSave'],
    ['PATCH', update, { id: 'cv1', body: { name: 'A' } }, 'cvUpdate'],
    ['DELETE', remove, { id: 'cv1' }, 'cvDelete']
  ] as const)('%s counts against its own IP limit', async (_method, handler, event, route) => {
    await handler(asEvent(event));
    expect(limitConsumerByIp).toHaveBeenCalledWith(event, route);
  });

  it('limits saving per user too, before reading the body', async () => {
    limitConsumerByUser.mockRejectedValueOnce(Object.assign(new Error('429'), { statusCode: 429 }));
    await expect(save(asEvent(saveBody()))).rejects.toMatchObject({ statusCode: 429 });
    expect(limitConsumerByUser).toHaveBeenCalledWith(expect.anything(), 'u1', 'cvSave');
    expect(saveSavedCv).not.toHaveBeenCalled();
  });
});

describe('GET /api/account/cv', () => {
  it('lists the user’s saved CVs', async () => {
    await expect(list(asEvent({}))).resolves.toEqual({ cvs: [SAVED] });
    expect(listSavedCvs).toHaveBeenCalledWith('u1');
  });
});

describe('POST /api/account/cv', () => {
  it('anonymises on the server and saves exactly what confirm previewed', async () => {
    const event = saveBody({ inUse: false });
    const previewed = (await confirm(asEvent(event))) as Record<string, unknown>;
    await expect(save(asEvent(event))).resolves.toEqual({ cv: SAVED });
    expect(statuses).toEqual([201]);
    const [uid, input] = saveSavedCv.mock.calls[0] as [string, Record<string, unknown>];
    expect(uid).toBe('u1');
    expect(input).toEqual({
      name: 'Shift manager CV',
      anonymisedText: previewed.anonymisedText,
      employerMode: 'remove_for_me',
      employerMap: previewed.employerMap,
      inUse: false
    });
    expect(input.anonymisedText).not.toMatch(/Sam Fielding|example\.com|07700/);
    expect(input.anonymisedText).toContain('Employer 1');
    expect(input.employerMap).toEqual({ 'Employer 1': 'Thamesford Manufacturing Ltd' });
  });

  it('ignores any anonymised text or employer map the page sends', async () => {
    await save(
      asEvent(saveBody({ anonymisedText: 'Sam Fielding 07700 900123', employerMap: { x: 'y' } }))
    );
    const [, input] = saveSavedCv.mock.calls[0] as [string, Record<string, unknown>];
    expect(input.anonymisedText).not.toContain('Sam Fielding');
    expect(input.employerMap).not.toHaveProperty('x');
  });

  it('leaves "in use" to the store when the page does not say', async () => {
    await save(asEvent(saveBody()));
    const [, input] = saveSavedCv.mock.calls[0] as [string, Record<string, unknown>];
    expect(input).not.toHaveProperty('inUse');
  });

  it('refuses a save without AI consent', async () => {
    await expect(reasonOf(save(asEvent(saveBody({ aiConsent: false }))))).resolves.toBe(
      '400 ai-consent-required'
    );
    expect(saveSavedCv).not.toHaveBeenCalled();
  });

  it.each([[''], ['   '], ['x'.repeat(61)], [undefined], [7]])(
    'refuses the name %j',
    async (name) => {
      await expect(reasonOf(save(asEvent(saveBody({ name }))))).resolves.toBe(
        '400 invalid-cv-name'
      );
      expect(saveSavedCv).not.toHaveBeenCalled();
    }
  );

  it('refuses an inUse that is not true or false', async () => {
    await expect(reasonOf(save(asEvent(saveBody({ inUse: 'yes' }))))).resolves.toBe('400');
  });

  it('refuses a body it cannot read', async () => {
    await expect(reasonOf(save(asEvent({ body: new Error('bad json') })))).resolves.toBe('400');
    expect(saveSavedCv).not.toHaveBeenCalled();
  });

  it('passes on the store’s limit refusal', async () => {
    saveSavedCv.mockRejectedValue(
      Object.assign(new Error('limit'), { statusCode: 409, data: { reason: 'cv-limit-reached' } })
    );
    await expect(reasonOf(save(asEvent(saveBody())))).resolves.toBe('409 cv-limit-reached');
  });
});

describe('PATCH /api/account/cv/[id]', () => {
  it('renames or moves "in use", returning the CV and the list', async () => {
    await expect(
      update(asEvent({ id: 'cv1', body: { name: ' Contract  roles ', inUse: true } }))
    ).resolves.toEqual({ cv: SAVED, cvs: [SAVED] });
    expect(updateSavedCv).toHaveBeenCalledWith('u1', 'cv1', {
      name: 'Contract roles',
      inUse: true
    });
  });

  it('answers 400 for a bad id or body before touching the store', async () => {
    await expect(reasonOf(update(asEvent({ id: '../x', body: { name: 'A' } })))).resolves.toBe(
      '400'
    );
    await expect(reasonOf(update(asEvent({ id: 'cv1', body: { inUse: false } })))).resolves.toBe(
      '400'
    );
    await expect(
      reasonOf(update(asEvent({ id: 'cv1', body: new Error('bad json') })))
    ).resolves.toBe('400');
    expect(updateSavedCv).not.toHaveBeenCalled();
  });
});

describe('DELETE /api/account/cv/[id]', () => {
  it('deletes the CV and says which is in use now', async () => {
    deleteSavedCv.mockResolvedValue({ deleted: true, inUseId: 'cv2' });
    await expect(remove(asEvent({ id: 'cv1' }))).resolves.toEqual({
      deleted: true,
      inUseId: 'cv2'
    });
    expect(deleteSavedCv).toHaveBeenCalledWith('u1', 'cv1');
  });

  it('answers 400 for a bad id', async () => {
    await expect(reasonOf(remove(asEvent({ id: 'a/b' })))).resolves.toBe('400');
    expect(deleteSavedCv).not.toHaveBeenCalled();
  });
});
