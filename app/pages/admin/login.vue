<template>
  <AmIFormLogin
    :icon="Lock"
    :title="$t('login.admin.title')"
    :subtitle="$t('login.admin.subtitle')"
    :email-label="$t('login.admin.email-label')"
    :email-placeholder="$t('login.admin.email-placeholder')"
    :footer-text="$t('login.admin.footer-text')"
    :allow-signup="false"
    :password-label="$t('login.admin.user-password-label', 'User Password')"
    :password-placeholder="$t('login.admin.user-password-placeholder', 'Enter your user password')"
    :loading="loading"
    :error="localError || error"
    @login="handleLogin"
    @clear-error="clearError" />
</template>

<script setup lang="ts">
import { Lock } from 'lucide-vue-next';

const route = useRoute();

// Using your existing admin composable
const { login, loading, error } = useAdminAuth();

const localError = ref('');
const { t } = useI18n();

const clearError = (): void => {
  localError.value = '';
  error.value = '';
};

const handleLogin = async (credentials: { email: string; password: string }): Promise<void> => {
  clearError();

  if (!credentials.email || !credentials.password) {
    localError.value = t('auth.errors.invalid_credentials');
    return;
  }

  // Firebase sign-in only: the admin claim, checked by the server on every admin endpoint, is what
  // grants access. The old "admin password" was compared in the browser against a value sent to
  // every visitor, so it protected nothing (codebase audit C4, 2026-12-03)
  const success = await login(credentials.email, credentials.password);

  // Redirect if successful
  if (success) {
    const redirectPath = route.query.redirect?.toString() || '/admin/coding-index';
    await navigateTo(redirectPath);
  }
};
</script>
