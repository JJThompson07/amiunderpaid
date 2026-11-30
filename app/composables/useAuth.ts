import { sendPasswordResetEmail } from 'firebase/auth';

const getFirebaseErrorCode = (e: unknown): string | undefined =>
  typeof e === 'object' && e !== null && 'code' in e ? (e as { code: string }).code : undefined;

/**
 * Generic Firebase auth actions shared across the app (currently the forgot-password modal on the
 * admin login). The developer portal has its own `useDeveloperAccount`.
 */
export const useAuth = (): {
  resetPassword: (email: string) => Promise<boolean>;
  loading: Ref<boolean>;
  error: Ref<string>;
} => {
  const auth = useFirebaseAuth();
  const { t } = useI18n();

  const loading = ref(false);
  const error = ref('');

  const resetPassword = async (email: string): Promise<boolean> => {
    loading.value = true;
    error.value = '';

    if (!auth) {
      error.value = t('auth.errors.service_not_ready');
      loading.value = false;
      return false;
    }

    try {
      // This sends the standard Firebase reset email
      await sendPasswordResetEmail(auth, email);
      return true;
    } catch (err) {
      // eslint-disable-next-line no-console -- surfaces password-reset failures for debugging; no dedicated error-logging utility exists in the composables layer yet
      console.error('Password reset error:', err);
      // Map Firebase errors to user-friendly messages
      const code = getFirebaseErrorCode(err);
      if (code === 'auth/user-not-found') {
        error.value = t('auth.errors.user_not_found');
      } else if (code === 'auth/invalid-email') {
        error.value = t('auth.errors.invalid_email');
      } else {
        error.value = t('auth.errors.reset_failed');
      }
      return false;
    } finally {
      loading.value = false;
    }
  };

  return { resetPassword, loading, error };
};
