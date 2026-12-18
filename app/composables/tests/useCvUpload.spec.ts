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
vi.stubGlobal('useI18n', () => ({ t: (key: string): string => `t:${key}` }));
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
  const request = {
    text: 'text',
    candidateName: null,
    employerMode: 'remove_for_me' as const,
    aiConsent: true,
    depth: 'deeper' as const
  };
  const read = { cv: { summary: null }, depth: 'deeper' };

  it('posts the request and depth with the ID token, and keeps the result as the draft', async () => {
    fetchMock.mockResolvedValueOnce(read);
    const cv = useCvUpload();
    expect(cv.cvDraft.value).toBeNull();
    await expect(cv.readCv(request)).resolves.toBe(read);
    expect(fetchMock).toHaveBeenCalledWith('/api/account/cv/read', {
      method: 'POST',
      body: request,
      headers: authed
    });
    // another component sees the same draft, e.g. 3a's confirm form
    expect(useCvUpload().cvDraft.value).toBe(read);
    cv.clearCvDraft();
    expect(cv.cvDraft.value).toBeNull();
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
      body: request,
      headers: { Authorization: 'Bearer fresh-token' }
    });
  });

  it('hides the draft from a different or signed-out user in the same tab', async () => {
    fetchMock.mockResolvedValueOnce(read);
    const cv = useCvUpload();
    await cv.readCv(request);
    user.value = { ...fakeUser(), uid: 'u2' };
    expect(cv.cvDraft.value).toBeNull();
    user.value = null;
    expect(cv.cvDraft.value).toBeNull();
  });

  it('keeps no draft when the read fails', async () => {
    fetchMock.mockRejectedValueOnce({ statusCode: 503 });
    const cv = useCvUpload();
    await expect(cv.readCv(request)).rejects.toMatchObject({ statusCode: 503 });
    expect(cv.cvDraft.value).toBeNull();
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
