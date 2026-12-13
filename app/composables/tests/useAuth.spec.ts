import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ADMIN_RESET_ENDPOINT, useAuth } from '../useAuth';

const fetchMock = vi.fn();
vi.stubGlobal('$fetch', fetchMock);
vi.stubGlobal('useI18n', () => ({ t: (k: string): string => k }));
vi.stubGlobal('ref', <T>(val: T) => ({ value: val }));

describe('useAuth', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('initializes and provides reactive state', () => {
    const { loading, error } = useAuth();
    expect(loading.value).toBe(false);
    expect(error.value).toBe('');
  });

  describe('resetPassword', () => {
    it("asks the admin login's endpoint to send the reset email", async () => {
      fetchMock.mockResolvedValue({ ok: true });
      const { resetPassword, loading } = useAuth();

      const promise = resetPassword('test@test.com');
      expect(loading.value).toBe(true);
      expect(await promise).toBe(true);

      expect(loading.value).toBe(false);
      expect(ADMIN_RESET_ENDPOINT).toBe('/api/auth/reset-password');
      expect(fetchMock).toHaveBeenCalledWith('/api/auth/reset-password', {
        method: 'POST',
        body: { email: 'test@test.com' }
      });
    });

    it('uses the endpoint it is given', async () => {
      fetchMock.mockResolvedValue({ ok: true });
      await useAuth().resetPassword('a@b.test', '/api/account/reset-password');
      expect(fetchMock).toHaveBeenCalledWith('/api/account/reset-password', expect.anything());
    });

    it.each([
      [{ response: { status: 400 } }, 'auth.errors.invalid_email'],
      [{ statusCode: 429 }, 'auth.errors.too_many_requests'],
      [{ response: { status: 503 } }, 'auth.errors.reset_failed'],
      ['boom', 'auth.errors.reset_failed'],
      [null, 'auth.errors.reset_failed']
    ])('maps %j to %s', async (failure, key) => {
      fetchMock.mockRejectedValue(failure);
      const { resetPassword, error, loading } = useAuth();

      expect(await resetPassword('a')).toBe(false);
      expect(error.value).toBe(key);
      expect(loading.value).toBe(false);
    });
  });
});
