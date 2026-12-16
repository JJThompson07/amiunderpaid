import { beforeEach, describe, expect, it, vi } from 'vitest';
import { CV_MAX_FILE_BYTES } from '../../../shared/utils/cvUpload';

const user: { value: { getIdToken: () => Promise<string> } | null } = { value: null };
const auth = { authStateReady: vi.fn(async () => undefined) };
let authInstance: typeof auth | null = auth;
vi.mock('vuefire', () => ({
  useCurrentUser: (): typeof user => user,
  useFirebaseAuth: (): typeof auth | null => authInstance
}));

const fetchMock = vi.fn();
vi.stubGlobal('$fetch', fetchMock);
vi.stubGlobal('useI18n', () => ({ t: (key: string): string => `t:${key}` }));

const { useCvUpload } = await import('../useCvUpload');

const file = (name: string, size: number): File => {
  const value = new File(['x'], name);
  Object.defineProperty(value, 'size', { value: size });
  return value;
};
const authed = { Authorization: 'Bearer id-token' };

beforeEach(() => {
  vi.clearAllMocks();
  user.value = { getIdToken: vi.fn(async () => 'id-token') };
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

describe('errorMessage', () => {
  const { errorMessage } = useCvUpload();

  it('translates a reason from the server or the browser check', () => {
    expect(errorMessage({ data: { data: { reason: 'too-many-pages' } } })).toBe(
      't:account.cv.errors.too-many-pages'
    );
    expect(errorMessage({ reason: 'file-too-large' })).toBe('t:account.cv.errors.file-too-large');
  });

  it('falls back to the HTTP status, including Vercel’s own 413', () => {
    expect(errorMessage({ response: { status: 413 } })).toBe('t:account.cv.errors.file-too-large');
    expect(errorMessage({ statusCode: 429 })).toBe('t:account.consumer.errors.rate-limited');
    expect(errorMessage({ data: { data: { reason: 'unknown' } }, statusCode: 400 })).toBe(
      't:account.cv.errors.invalid'
    );
  });

  it('has a message for anything else', () => {
    expect(errorMessage(new Error('boom'))).toBe('t:account.consumer.errors.unexpected');
    expect(errorMessage(null)).toBe('t:account.consumer.errors.unexpected');
  });
});
