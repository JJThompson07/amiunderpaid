import { beforeEach, describe, expect, it, vi } from 'vitest';
import { CV_MAX_FILE_BYTES } from '../../../shared/utils/cvUpload';

type FakeUser = {
  uid: string;
  emailVerified: boolean;
  getIdToken: ReturnType<typeof vi.fn>;
  getIdTokenResult: ReturnType<typeof vi.fn>;
};
const fakeUser = (): FakeUser => ({
  uid: 'u1',
  emailVerified: false,
  getIdToken: vi.fn(async (force?: boolean) => (force ? 'fresh-token' : 'id-token')),
  getIdTokenResult: vi.fn(async () => ({ token: 'id-token', claims: { email_verified: false } }))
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
vi.stubGlobal('useI18n', () => ({
  t: (key: string, params?: Record<string, unknown>): string =>
    params && Object.keys(params).length ? `t:${key}:${JSON.stringify(params)}` : `t:${key}`
}));
// Nuxt's useState, shared by key like the real one, and a plain computed
const states = new Map<string, { value: unknown }>();
vi.stubGlobal('useState', (key: string, init: () => unknown) => {
  if (!states.has(key)) {
    states.set(key, { value: init() });
  }
  return states.get(key);
});
vi.stubGlobal('computed', <T>(get: () => T) => ({
  get value(): T {
    return get();
  }
}));
// useSavedCvs is auto-imported in the app; here only its read hand-off matters
const applyReadResult = vi.fn();
vi.stubGlobal('useSavedCvs', () => ({ applyReadResult }));
const profile: { value: { defaultAiDepth: string | null } | null } = { value: null };
vi.stubGlobal('useConsumerAccount', () => ({ profile }));
const loadCredits = vi.fn();
const setBalance = vi.fn();
// the read's prices in force: 2 at Deeper, as the panel shows (openspec ai-usage-tracking)
const costFor = vi.fn((_toolId: string, depth: string): number =>
  depth === 'deeper' ? 2 : depth === 'deepest' ? 3 : 1
);
vi.stubGlobal('useConsumerCredits', () => ({ costFor, loadCredits, setBalance }));

const { useCvUpload } = await import('../useCvUpload');

const file = (name: string, size: number): File => {
  const value = new File(['x'], name);
  Object.defineProperty(value, 'size', { value: size });
  return value;
};
const authed = { Authorization: 'Bearer id-token' };

beforeEach(() => {
  vi.clearAllMocks();
  states.clear();
  user.value = fakeUser();
  authInstance = auth;
  fetchMock.mockResolvedValue({ ok: true });
  profile.value = { defaultAiDepth: null };
  loadCredits.mockResolvedValue({});
});

describe('uploadCv', () => {
  it('sends the file as form data with the ID token', async () => {
    await useCvUpload().uploadCv(file('cv.pdf', 1000));
    const [url, options] = fetchMock.mock.calls[0]!;
    expect(url).toBe('/api/account/cv/upload');
    expect(options).toMatchObject({ method: 'POST', headers: authed });
    expect((options.body as FormData).get('file')).toBeInstanceOf(File);
    expect(auth.authStateReady).toHaveBeenCalled();
  });

  it('refuses an oversized or unsupported file without sending it', async () => {
    const cv = useCvUpload();
    await expect(cv.uploadCv(file('cv.pdf', CV_MAX_FILE_BYTES + 1))).rejects.toMatchObject({
      reason: 'file-too-large'
    });
    await expect(cv.uploadCv(file('cv.doc', 10))).rejects.toMatchObject({
      reason: 'unsupported-file-type'
    });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('answers 401 when signed out, even before auth is ready', async () => {
    user.value = null;
    authInstance = null;
    await expect(useCvUpload().uploadCv(file('cv.docx', 10))).rejects.toMatchObject({
      statusCode: 401
    });
  });
});

describe('confirmCv', () => {
  it('posts the confirmation with the ID token', async () => {
    const request = {
      text: 'text',
      candidateName: 'Tom Fletcher',
      employerMode: 'keep' as const,
      aiConsent: true
    };
    await useCvUpload().confirmCv(request);
    expect(fetchMock).toHaveBeenCalledWith('/api/account/cv/confirm', {
      method: 'POST',
      body: request,
      headers: authed
    });
  });
});

describe('readCv', () => {
  const request = { cvId: 'cv1', depth: 'deeper' as const };
  const read = { cvId: 'cv1', cv: { summary: null }, depth: 'deeper', readAt: '2026-12-19' };

  it('posts the saved CV’s id and the depth, and keeps the result on that CV', async () => {
    fetchMock.mockResolvedValueOnce(read);
    await expect(useCvUpload().readCv(request)).resolves.toBe(read);
    // with the price the panel showed, so a higher one is refused before any charge
    expect(fetchMock).toHaveBeenCalledWith('/api/account/cv/read', {
      method: 'POST',
      body: { ...request, expectedCost: 2 },
      headers: authed
    });
    expect(applyReadResult).toHaveBeenCalledWith(read);
  });

  it('reads with a fresh token after verifying, when the cached token still says unverified', async () => {
    // the verification link marks the user verified on Firebase's start-up reload, but the cached
    // token keeps email_verified: false, which the read endpoint would refuse
    user.value!.emailVerified = true;
    fetchMock.mockResolvedValueOnce(read);
    await useCvUpload().readCv(request);
    expect(user.value!.getIdToken).toHaveBeenCalledWith(true);
    expect(fetchMock).toHaveBeenCalledWith('/api/account/cv/read', {
      method: 'POST',
      body: { ...request, expectedCost: 2 },
      headers: { Authorization: 'Bearer fresh-token' }
    });
  });

  it('keeps nothing when the read fails', async () => {
    fetchMock.mockRejectedValueOnce({ statusCode: 503 });
    await expect(useCvUpload().readCv(request)).rejects.toMatchObject({ statusCode: 503 });
    expect(applyReadResult).not.toHaveBeenCalled();
    expect(loadCredits).not.toHaveBeenCalled();
  });

  // spend-credits
  it('leaves the credits alone after the free read, and refreshes them after a paid one', async () => {
    fetchMock.mockResolvedValueOnce(read);
    await useCvUpload().readCv(request);
    expect(loadCredits).not.toHaveBeenCalled();
    expect(setBalance).not.toHaveBeenCalled();
    fetchMock.mockResolvedValueOnce({ ...read, creditsBalance: 10 });
    await useCvUpload().readCv(request);
    expect(setBalance).toHaveBeenCalledWith(10);
    expect(loadCredits).toHaveBeenCalledWith(true);
  });

  it('refreshes the credits when the read was refused as short, and survives a failed refresh', async () => {
    loadCredits.mockRejectedValueOnce(new Error('offline'));
    fetchMock.mockRejectedValueOnce({ data: { data: { reason: 'insufficient-credits' } } });
    await expect(useCvUpload().readCv(request)).rejects.toBeDefined();
    expect(loadCredits).toHaveBeenCalledWith(true);
  });

  it('reloads the prices when the price changed, and says the new one', async () => {
    const changed = { data: { data: { reason: 'price-changed', cost: 4 } } };
    fetchMock.mockRejectedValueOnce(changed);
    await expect(useCvUpload().readCv(request)).rejects.toBe(changed);
    expect(loadCredits).toHaveBeenCalledWith(true);
    expect(useCvUpload().errorMessage(changed)).toBe(
      't:account.cv.errors.price-changed:{"cost":4}'
    );
  });

  it('makes the depth the default when ticked, and only then', async () => {
    fetchMock.mockResolvedValueOnce(read);
    await useCvUpload().readCv(request);
    expect(profile.value?.defaultAiDepth).toBeNull();
    fetchMock.mockResolvedValueOnce(read);
    await useCvUpload().readCv({ ...request, makeDefault: true });
    expect(profile.value?.defaultAiDepth).toBe('deeper');
    profile.value = null;
    fetchMock.mockResolvedValueOnce(read);
    await expect(useCvUpload().readCv({ ...request, makeDefault: true })).resolves.toBe(read);
  });
});

describe('errorMessage', () => {
  const { errorMessage } = useCvUpload();

  it('translates a reason from the server or the browser check', () => {
    expect(errorMessage({ data: { data: { reason: 'too-many-pages' } } })).toBe(
      't:account.cv.errors.too-many-pages'
    );
    expect(errorMessage({ reason: 'file-too-large' })).toBe('t:account.cv.errors.file-too-large');
    expect(errorMessage({ data: { data: { reason: 'free-read-already-used' } } })).toBe(
      't:account.cv.errors.free-read-already-used'
    );
    expect(errorMessage({ data: { data: { reason: 'ai-unavailable' } } })).toBe(
      't:account.cv.errors.ai-unavailable'
    );
    expect(errorMessage({ data: { data: { reason: 'cv-limit-reached' } } })).toBe(
      't:account.cv.errors.cv-limit-reached'
    );
  });

  it('falls back to the HTTP status, including Vercel’s own 413', () => {
    expect(errorMessage({ response: { status: 413 } })).toBe('t:account.cv.errors.file-too-large');
    expect(errorMessage({ statusCode: 429 })).toBe('t:account.consumer.errors.rate-limited');
    expect(errorMessage({ statusCode: 409 })).toBe('t:account.cv.errors.read-in-progress');
    expect(errorMessage({ data: { data: { reason: 'unknown' } }, statusCode: 400 })).toBe(
      't:account.cv.errors.invalid'
    );
  });

  it('has a message for anything else', () => {
    expect(errorMessage(new Error('boom'))).toBe('t:account.consumer.errors.unexpected');
    expect(errorMessage(null)).toBe('t:account.consumer.errors.unexpected');
  });
});
