import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { SavedCv } from '../../../shared/utils/cvUpload';

type FakeUser = {
  uid: string;
  emailVerified: boolean;
  getIdToken: ReturnType<typeof vi.fn>;
  getIdTokenResult: ReturnType<typeof vi.fn>;
};
const fakeUser = (uid = 'u1'): FakeUser => ({
  uid,
  emailVerified: true,
  getIdToken: vi.fn(async () => 'id-token'),
  getIdTokenResult: vi.fn(async () => ({ token: 'id-token', claims: { email_verified: true } }))
});
const user: { value: FakeUser | null } = { value: null };
const auth = { authStateReady: vi.fn(async () => undefined) };
let authInstance: typeof auth | null = auth;
vi.mock('vuefire', () => ({
  useCurrentUser: (): typeof user => user,
  useFirebaseAuth: (): typeof auth | null => authInstance
}));

const fetchMock = vi.fn();
vi.stubGlobal('$fetch', fetchMock);
vi.stubGlobal('useI18n', () => ({ t: (key: string): string => `t:${key}` }));
// Nuxt's useState, shared by key like the real one; plain ref and computed (no watchers here)
const states = new Map<string, { value: unknown }>();
vi.stubGlobal('useState', (key: string, init: () => unknown) => {
  if (!states.has(key)) {
    states.set(key, { value: init() });
  }
  return states.get(key);
});
vi.stubGlobal('ref', <T>(value: T) => ({ value }));
vi.stubGlobal('computed', <T>(get: () => T) => ({
  get value(): T {
    return get();
  }
}));

const { useSavedCvs } = await import('../useSavedCvs');

const cv = (id: string, extra: Partial<SavedCv> = {}): SavedCv => ({
  id,
  name: `CV ${id}`,
  anonymisedText: '[Candidate]',
  wordCount: 1,
  employerMode: 'keep',
  inUse: false,
  read: null,
  createdAt: '2026-12-19T10:00:00.000Z',
  updatedAt: '2026-12-19T10:00:00.000Z',
  ...extra
});
const authed = { Authorization: 'Bearer id-token' };

const loadWith = async (items: SavedCv[]): Promise<ReturnType<typeof useSavedCvs>> => {
  fetchMock.mockResolvedValueOnce({ cvs: items });
  const saved = useSavedCvs();
  await saved.loadCvs();
  return saved;
};

beforeEach(() => {
  vi.clearAllMocks();
  states.clear();
  user.value = fakeUser();
  authInstance = auth;
});

describe('loadCvs', () => {
  it('fetches once with the ID token and shares the list', async () => {
    const saved = await loadWith([cv('b', { inUse: true }), cv('a')]);
    expect(fetchMock).toHaveBeenCalledWith('/api/account/cv', { method: 'GET', headers: authed });
    expect(saved.cvs.value.map((item) => item.id)).toEqual(['b', 'a']);
    expect(saved.inUseCv.value?.id).toBe('b');
    expect(saved.count.value).toBe(2);
    expect(saved.isAtLimit.value).toBe(false);
    expect(saved.loaded.value).toBe(true);
    expect(saved.loading.value).toBe(false);

    // another component gets the same list without another call
    await expect(useSavedCvs().loadCvs()).resolves.toHaveLength(2);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('fetches again when forced', async () => {
    const saved = await loadWith([cv('a')]);
    fetchMock.mockResolvedValueOnce({ cvs: [] });
    await saved.loadCvs(true);
    expect(saved.cvs.value).toEqual([]);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  // agy review: the dashboard's forced load and each "score a saved CV" choice asked at once
  it('answers callers that ask while a load is on its way with that one request', async () => {
    let answer: (value: { cvs: SavedCv[] }) => void = () => undefined;
    fetchMock.mockReturnValueOnce(new Promise((resolve) => (answer = resolve)));
    const page = useSavedCvs().loadCvs(true);
    await Promise.resolve();
    const banner = useSavedCvs().loadCvs();
    const card = useSavedCvs().loadCvs();
    answer({ cvs: [cv('a')] });
    await expect(Promise.all([page, banner, card])).resolves.toEqual([
      [cv('a')],
      [cv('a')],
      [cv('a')]
    ]);
    expect(fetchMock).toHaveBeenCalledTimes(1);

    // once it's answered, a forced load asks again
    fetchMock.mockResolvedValueOnce({ cvs: [] });
    await useSavedCvs().loadCvs(true);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('stays loading until its latest forced load answers', async () => {
    const answers: ((value: { cvs: SavedCv[] }) => void)[] = [];
    fetchMock.mockImplementation(() => new Promise((resolve) => answers.push(resolve)));
    const saved = useSavedCvs();
    const first = saved.loadCvs(true);
    await Promise.resolve();
    const second = saved.loadCvs(true);
    await vi.waitFor(() => expect(answers).toHaveLength(2));
    answers[0]!({ cvs: [cv('old')] });
    await first;
    expect(saved.loading.value).toBe(true);
    answers[1]!({ cvs: [cv('new')] });
    await second;
    expect(saved.loading.value).toBe(false);
    expect(saved.cvs.value.map((item) => item.id)).toEqual(['new']);
    fetchMock.mockReset();
  });

  it('asks afresh after a load that failed', async () => {
    fetchMock.mockRejectedValueOnce({ statusCode: 503 });
    await expect(useSavedCvs().loadCvs()).rejects.toMatchObject({ statusCode: 503 });
    await loadWith([cv('a')]);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('knows when the account is at the 10-CV limit', async () => {
    const ten = Array.from({ length: 10 }, (_, i) => cv(`cv${i}`));
    const saved = await loadWith(ten);
    expect(saved.isAtLimit.value).toBe(true);
  });

  it('clears loading and passes on a failure', async () => {
    fetchMock.mockRejectedValueOnce({ statusCode: 503 });
    const saved = useSavedCvs();
    await expect(saved.loadCvs()).rejects.toMatchObject({ statusCode: 503 });
    expect(saved.loading.value).toBe(false);
    expect(saved.loaded.value).toBe(false);
  });

  it('answers 401 when signed out, even before auth is ready', async () => {
    user.value = null;
    authInstance = null;
    await expect(useSavedCvs().loadCvs()).rejects.toMatchObject({ statusCode: 401 });
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe('another user in the same tab', () => {
  it('never sees the first user’s CVs, and loads their own', async () => {
    const saved = await loadWith([cv('a')]);
    user.value = fakeUser('u2');
    expect(saved.cvs.value).toEqual([]);
    expect(saved.inUseCv.value).toBeNull();
    expect(saved.loaded.value).toBe(false);
    fetchMock.mockResolvedValueOnce({ cvs: [cv('z')] });
    await saved.loadCvs();
    expect(saved.cvs.value.map((item) => item.id)).toEqual(['z']);
    user.value = null;
    expect(saved.cvs.value).toEqual([]);
  });

  it('starts a fresh list when a save lands after the user changed', async () => {
    await loadWith([cv('a')]);
    user.value = fakeUser('u2');
    fetchMock.mockResolvedValueOnce({ cv: cv('new', { inUse: true }) });
    const saved = useSavedCvs();
    await saved.saveCv({} as never);
    expect(saved.cvs.value.map((item) => item.id)).toEqual(['new']);
  });
});

describe('saveCv', () => {
  it('posts the request and puts the new CV first, taking "in use" from the old one', async () => {
    const saved = await loadWith([cv('a', { inUse: true })]);
    const request = {
      text: 'text',
      candidateName: null,
      employerMode: 'keep' as const,
      aiConsent: true,
      name: 'New CV',
      inUse: true
    };
    fetchMock.mockResolvedValueOnce({ cv: cv('b', { inUse: true }) });
    await expect(saved.saveCv(request)).resolves.toMatchObject({ id: 'b' });
    expect(fetchMock).toHaveBeenLastCalledWith('/api/account/cv', {
      method: 'POST',
      body: request,
      headers: authed
    });
    expect(saved.cvs.value.map((item) => [item.id, item.inUse])).toEqual([
      ['b', true],
      ['a', false]
    ]);
  });

  it('leaves "in use" where it was when the new CV is not in use', async () => {
    const saved = await loadWith([cv('a', { inUse: true })]);
    fetchMock.mockResolvedValueOnce({ cv: cv('b') });
    await saved.saveCv({} as never);
    expect(saved.inUseCv.value?.id).toBe('a');
  });
});

describe('renameCv and setInUseCv', () => {
  it('patch the CV and take the whole list from the answer', async () => {
    const saved = await loadWith([cv('a', { inUse: true }), cv('b')]);
    const after = [cv('a'), cv('b', { inUse: true, name: 'Renamed' })];
    fetchMock.mockResolvedValueOnce({ cv: after[1], cvs: after });
    await expect(saved.renameCv('b', 'Renamed')).resolves.toMatchObject({ name: 'Renamed' });
    expect(fetchMock).toHaveBeenLastCalledWith('/api/account/cv/b', {
      method: 'PATCH',
      body: { name: 'Renamed' },
      headers: authed
    });
    fetchMock.mockResolvedValueOnce({ cv: after[1], cvs: after });
    await saved.setInUseCv('b');
    expect(fetchMock).toHaveBeenLastCalledWith('/api/account/cv/b', {
      method: 'PATCH',
      body: { inUse: true },
      headers: authed
    });
    expect(saved.inUseCv.value?.id).toBe('b');
  });
});

describe('deleteCv', () => {
  it('removes the CV and marks the one the server put in use', async () => {
    const saved = await loadWith([cv('c', { inUse: true }), cv('b'), cv('a')]);
    fetchMock.mockResolvedValueOnce({ deleted: true, inUseId: 'b' });
    await saved.deleteCv('c');
    expect(fetchMock).toHaveBeenLastCalledWith('/api/account/cv/c', {
      method: 'DELETE',
      headers: authed
    });
    expect(saved.cvs.value.map((item) => [item.id, item.inUse])).toEqual([
      ['b', true],
      ['a', false]
    ]);
  });

  it('leaves the list unchanged when the delete fails', async () => {
    const saved = await loadWith([cv('a', { inUse: true })]);
    fetchMock.mockRejectedValueOnce({ statusCode: 404 });
    await expect(saved.deleteCv('a')).rejects.toMatchObject({ statusCode: 404 });
    expect(saved.count.value).toBe(1);
  });
});

describe('applyReadResult', () => {
  it('keeps the read on the CV it read', async () => {
    const saved = await loadWith([cv('a'), cv('b')]);
    const data = { summary: 'x' } as never;
    saved.applyReadResult({ cvId: 'b', cv: data, depth: 'deeper', readAt: '2026-12-19T11:00' });
    expect(saved.cvs.value[1]?.read).toEqual({
      data,
      depth: 'deeper',
      readAt: '2026-12-19T11:00'
    });
    expect(saved.cvs.value[0]?.read).toBeNull();
  });

  it('does nothing before the list is loaded', () => {
    const saved = useSavedCvs();
    saved.applyReadResult({ cvId: 'b', cv: {} as never, depth: 'base', readAt: '' });
    expect(saved.cvs.value).toEqual([]);
  });
});

describe('clearSavedCvs and errorMessage', () => {
  it('forgets the list, e.g. on sign-out', async () => {
    const saved = await loadWith([cv('a')]);
    saved.clearSavedCvs();
    expect(saved.cvs.value).toEqual([]);
    expect(saved.loaded.value).toBe(false);
  });

  it('translates a CV reason or a status', () => {
    const { errorMessage } = useSavedCvs();
    expect(errorMessage({ data: { data: { reason: 'cv-not-found' } } })).toBe(
      't:account.cv.errors.cv-not-found'
    );
    expect(errorMessage({ statusCode: 429 })).toBe('t:account.consumer.errors.rate-limited');
  });
});
