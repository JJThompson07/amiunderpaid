import { beforeEach, describe, expect, it, vi } from 'vitest';
import { sendPasswordResetEmail } from 'firebase/auth';
import { useAuth } from '../useAuth';

vi.mock('firebase/auth', () => ({
  sendPasswordResetEmail: vi.fn()
}));

const mockAuth = { currentUser: { uid: '123' } };
const mockUseFirebaseAuth = vi.fn((): typeof mockAuth | null => mockAuth);
vi.stubGlobal('useFirebaseAuth', mockUseFirebaseAuth);
vi.stubGlobal('useI18n', () => ({ t: (k: string): string => k }));
vi.stubGlobal('ref', <T>(val: T) => ({ value: val }));

describe('useAuth', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockUseFirebaseAuth.mockImplementation(() => mockAuth);
  });

  it('initializes and provides reactive state', () => {
    const { loading, error } = useAuth();
    expect(loading.value).toBe(false);
    expect(error.value).toBe('');
  });

  describe('resetPassword', () => {
    it('sends password reset email', async () => {
      vi.mocked(sendPasswordResetEmail).mockResolvedValue(undefined);
      const { resetPassword, loading } = useAuth();

      const promise = resetPassword('test@test.com');
      expect(loading.value).toBe(true);
      const result = await promise;

      expect(result).toBe(true);
      expect(loading.value).toBe(false);
      expect(sendPasswordResetEmail).toHaveBeenCalledWith(mockAuth, 'test@test.com');
    });

    it('fails when the auth service is unavailable', async () => {
      mockUseFirebaseAuth.mockImplementation(() => null);
      const { resetPassword, error, loading } = useAuth();

      const result = await resetPassword('a');

      expect(result).toBe(false);
      expect(loading.value).toBe(false);
      expect(error.value).toBe('auth.errors.service_not_ready');
      expect(sendPasswordResetEmail).not.toHaveBeenCalled();
    });

    it.each([
      ['auth/user-not-found', 'auth.errors.user_not_found'],
      ['auth/invalid-email', 'auth.errors.invalid_email'],
      ['auth/unknown', 'auth.errors.reset_failed']
    ])('maps %s to %s', async (code, key) => {
      vi.mocked(sendPasswordResetEmail).mockRejectedValue({ code });
      const consoleSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined);
      const { resetPassword, error } = useAuth();

      const result = await resetPassword('a');

      expect(result).toBe(false);
      expect(error.value).toBe(key);
      consoleSpy.mockRestore();
    });

    it('treats a non-object rejection as a generic failure', async () => {
      vi.mocked(sendPasswordResetEmail).mockRejectedValue('boom');
      const consoleSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined);
      const { resetPassword, error } = useAuth();

      expect(await resetPassword('a')).toBe(false);
      expect(error.value).toBe('auth.errors.reset_failed');
      consoleSpy.mockRestore();
    });
  });
});
