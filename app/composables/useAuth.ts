/**
 * Generic auth actions shared across the app: the Forgot password modal on the admin login and
 * the consumer login. The reset email is sent by the server through Resend (openspec
 * consumer-auth D9), which answers the same for every valid address, so nothing here can tell
 * whether an account exists. The developer portal has its own `useDeveloperAccount`.
 */
const httpStatus = (error: unknown): number | undefined => {
  const fetchError = error as { statusCode?: number; response?: { status?: number } } | null;
  return fetchError?.response?.status ?? fetchError?.statusCode;
};

/** The admin login's reset endpoint; the consumer login passes `/api/account/reset-password`. */
export const ADMIN_RESET_ENDPOINT = '/api/auth/reset-password';

export const useAuth = (): {
  resetPassword: (email: string, endpoint?: string) => Promise<boolean>;
  loading: Ref<boolean>;
  error: Ref<string>;
} => {
  const { t } = useI18n();

  const loading = ref(false);
  const error = ref('');

  const resetPassword = async (
    email: string,
    endpoint = ADMIN_RESET_ENDPOINT
  ): Promise<boolean> => {
    loading.value = true;
    error.value = '';
    try {
      await $fetch(endpoint, { method: 'POST', body: { email } });
      return true;
    } catch (err) {
      const status = httpStatus(err);
      if (status === 400) {
        error.value = t('auth.errors.invalid_email');
      } else if (status === 429) {
        error.value = t('auth.errors.too_many_requests');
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
