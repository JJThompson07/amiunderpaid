<template>
  <div class="min-h-screen bg-slate-50 flex flex-col items-center justify-center p-4">
    <div class="max-w-md w-full bg-white rounded-3xl shadow-xl border border-slate-100 p-8">
      <div class="text-center mb-8">
        <h1 class="text-2xl font-black text-slate-900 mb-2">
          {{ $t('account.reset-password.title') }}
        </h1>
        <p class="text-slate-500">{{ $t('account.reset-password.helper') }}</p>
        <p
          class="p-3 mt-4 text-xs font-semibold text-left border rounded-xl text-amber-800 border-amber-200 bg-amber-50"
          data-testid="shared-password-note">
          {{ $t('account.shared-password') }}
        </p>
      </div>

      <div
        v-if="error"
        class="mb-6 p-4 bg-red-50 text-red-700 text-sm font-bold rounded-xl border border-red-200">
        {{ error }}
      </div>

      <div v-if="success" class="text-center animate-in zoom-in-95 duration-300">
        <div
          class="w-16 h-16 bg-emerald-100 rounded-full flex items-center justify-center mx-auto mb-6 border-4 border-emerald-50">
          <svg
            class="w-8 h-8 text-emerald-500"
            fill="none"
            viewBox="0 0 24 24"
            stroke="currentColor">
            <path
              stroke-linecap="round"
              stroke-linejoin="round"
              stroke-width="3"
              d="M5 13l4 4L19 7" />
          </svg>
        </div>
        <p class="text-slate-700 font-bold mb-6">
          {{ $t('account.reset-password.success.title') }}
        </p>
        <a
          v-if="safeContinueUrl"
          :href="safeContinueUrl"
          data-testid="continue-link"
          class="block w-full px-4 py-3 text-sm font-bold text-white rounded-lg bg-primary-600 hover:bg-primary-700">
          {{ $t('account.reset-password.continue') }}
        </a>
        <AmIButton
          v-else
          :title="$t('account.reset-password.success.action.home')"
          class="w-full"
          @click="navigateTo('/')">
          {{ $t('account.reset-password.success.action.home') }}
        </AmIButton>
      </div>

      <!-- only once the link's code verified: a missing or expired code shows just the error -->
      <form v-else-if="codeVerified" class="space-y-4" @submit.prevent="handleReset">
        <div>
          <label class="block text-sm font-bold text-slate-700 mb-1">
            {{ $t('account.form.new-password') }}
          </label>
          <input
            v-model="newPassword"
            type="password"
            required
            minlength="6"
            class="w-full p-3 bg-slate-50 border border-slate-200 rounded-xl focus:ring-2 focus:ring-primary-500 focus:outline-none transition-all"
            placeholder="••••••••" />
        </div>

        <AmIButton
          :title="$t('account.form.save-password')"
          type="submit"
          class="w-full mt-4"
          :disabled="loading || !newPassword">
          <span v-if="loading">{{ $t('common.saved.saving') }}</span>
          <span v-else>{{ $t('account.form.save-password') }}</span>
        </AmIButton>
      </form>
    </div>
  </div>
</template>

<script setup lang="ts">
import { useRoute } from 'vue-router';
import { confirmPasswordReset, verifyPasswordResetCode } from 'firebase/auth';
import { useFirebaseAuth } from 'vuefire';

definePageMeta({
  layout: false
});

const route = useRoute();
const { t } = useI18n({ useScope: 'global' });
const actionCode = ref('');
const newPassword = ref('');
const error = ref('');
const loading = ref(false);
const success = ref(false);
const codeVerified = ref(false);
const auth = useFirebaseAuth();
// only our own sites' pages; with none (the admin login's reset) it's Back to home
const safeContinueUrl = computed(() =>
  validateContinueUrl(
    route.query.continueUrl,
    import.meta.dev,
    usAccountsActive(useRuntimeConfig().public)
  )
);

onMounted(async () => {
  // a repeated ?oobCode= arrives as an array: treat it as no code
  const code = typeof route.query.oobCode === 'string' ? route.query.oobCode : '';

  if (!code) {
    error.value = t('account.reset-password.error.invalid');
    return;
  }

  actionCode.value = code;

  // Verify the code before showing the form, so a bad link never offers a password field
  try {
    if (!auth) {
      throw new Error('auth not ready');
    }
    await verifyPasswordResetCode(auth, actionCode.value);
    codeVerified.value = true;
  } catch {
    error.value = t('account.reset-password.error.expired');
  }
});

const handleReset = async (): Promise<void> => {
  if (newPassword.value.length < 6) {
    error.value = t('account.reset-password.error.length');
    return;
  }

  loading.value = true;
  error.value = '';

  try {
    if (!auth) {
      throw new Error('auth not ready');
    }
    await confirmPasswordReset(auth, actionCode.value, newPassword.value);
    success.value = true;
  } catch {
    error.value = t('account.reset-password.error.default');
  } finally {
    loading.value = false;
  }
};
</script>
