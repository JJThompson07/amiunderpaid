<template>
  <section class="max-w-md px-4 py-16 mx-auto">
    <div class="p-6 bg-white border shadow-xl md:p-8 rounded-3xl border-slate-200">
      <h1 class="text-2xl font-black text-slate-900">
        {{
          $t(isSignup ? 'account.consumer.auth.signup-title' : 'account.consumer.auth.login-title')
        }}
      </h1>
      <p
        v-if="!isSignup"
        class="p-3 mt-4 text-sm border rounded-xl text-slate-600 border-slate-200 bg-slate-50"
        data-testid="shared-login-note">
        {{ $t('account.consumer.auth.shared-login') }}
      </p>

      <form class="mt-8 space-y-5" novalidate @submit.prevent="submit">
        <label v-if="isSignup" class="block">
          <span class="text-xs font-bold tracking-wider uppercase text-slate-500">
            {{ $t('account.consumer.auth.display-name') }}
          </span>
          <input
            v-model="displayName"
            type="text"
            autocomplete="nickname"
            required
            maxlength="60"
            data-testid="display-name"
            class="w-full px-4 py-3 mt-1 text-sm border outline-none rounded-xl border-slate-200 focus:border-primary-500 focus:ring-2 focus:ring-primary-100" />
          <span class="block mt-1 ml-1 text-xs text-slate-400">
            {{ $t('account.consumer.auth.display-name-note') }}
          </span>
        </label>
        <label class="block">
          <span class="text-xs font-bold tracking-wider uppercase text-slate-500">
            {{ $t('account.consumer.auth.email') }}
          </span>
          <input
            v-model="email"
            type="email"
            autocomplete="email"
            required
            data-testid="email"
            class="w-full px-4 py-3 mt-1 text-sm border outline-none rounded-xl border-slate-200 focus:border-primary-500 focus:ring-2 focus:ring-primary-100" />
        </label>
        <label class="block">
          <span class="text-xs font-bold tracking-wider uppercase text-slate-500">
            {{ $t('account.consumer.auth.password') }}
          </span>
          <input
            v-model="password"
            type="password"
            :autocomplete="isSignup ? 'new-password' : 'current-password'"
            required
            data-testid="password"
            class="w-full px-4 py-3 mt-1 text-sm border outline-none rounded-xl border-slate-200 focus:border-primary-500 focus:ring-2 focus:ring-primary-100" />
          <span v-if="isSignup" class="block mt-1 ml-1 text-xs text-slate-400">
            {{ $t('account.consumer.auth.password-hint') }}
          </span>
        </label>

        <button
          v-if="!isSignup"
          type="button"
          class="text-sm font-bold text-primary-600 hover:text-primary-700"
          data-testid="forgot-password"
          @click="forgotOpen = true">
          {{ $t('account.consumer.auth.forgot') }}
        </button>

        <p
          v-if="error"
          role="alert"
          class="p-3 text-xs font-bold text-red-600 border border-red-100 rounded-xl bg-red-50">
          {{ error }}
        </p>

        <!-- who the paid features are for: UK and US residents, or UK only while US accounts are
             off (Josh, 26 Dec 2026) -->
        <p v-if="isSignup" class="text-xs text-slate-500" data-testid="signup-residents-note">
          {{
            $t(
              usOn
                ? 'account.consumer.auth.residents-note'
                : 'account.consumer.auth.residents-note-uk'
            )
          }}
        </p>

        <button
          type="submit"
          :disabled="loading"
          data-testid="submit"
          class="w-full px-4 py-3 text-sm font-bold text-white transition-colors rounded-lg shadow-md bg-primary-600 hover:bg-primary-700 disabled:opacity-50 disabled:cursor-wait">
          {{
            loading
              ? $t('account.consumer.auth.working')
              : $t(
                  isSignup
                    ? 'account.consumer.auth.signup-submit'
                    : 'account.consumer.auth.login-submit'
                )
          }}
        </button>
      </form>

      <NuxtLink
        :to="{
          path: isSignup ? '/account/login' : '/account/signup',
          query: redirectQuery
        }"
        class="block mt-6 text-sm font-bold text-center text-primary-600 hover:text-primary-700">
        {{
          $t(isSignup ? 'account.consumer.auth.have-account' : 'account.consumer.auth.no-account')
        }}
      </NuxtLink>
    </div>

    <ModalForgotPassword
      v-model="forgotOpen"
      :initial-email="email"
      endpoint="/api/account/reset-password"
      :note="$t('account.shared-password')" />
  </section>
</template>

<script setup lang="ts">
import type { PropType } from 'vue';
import { usAccountsActive } from '~~/shared/utils/usAccounts';

const props = defineProps({
  mode: { type: String as PropType<'login' | 'signup'>, required: true }
});

const isSignup = computed(() => props.mode === 'signup');
const usOn = usAccountsActive(useRuntimeConfig().public);
const route = useRoute();
const { errorMessage, signIn, signUp } = useConsumerAccount();

const displayName = ref('');
const email = ref('');
const password = ref('');
const loading = ref(false);
const error = ref('');
const forgotOpen = ref(false);

// only a same-site path survives, so a crafted ?redirect= can't send anyone elsewhere
const destination = computed((): string => safeAccountRedirect(route.query.redirect));
const redirectQuery = computed(() =>
  destination.value === '/account' ? undefined : { redirect: destination.value }
);

const submit = async (): Promise<void> => {
  // Enter can submit again while the button is disabled
  if (loading.value) {
    return;
  }
  loading.value = true;
  error.value = '';
  try {
    if (isSignup.value) {
      await signUp(email.value.trim(), password.value, displayName.value);
    } else {
      await signIn(email.value.trim(), password.value);
    }
    await navigateTo(destination.value);
  } catch (caught) {
    error.value = errorMessage(caught);
  } finally {
    loading.value = false;
  }
};
</script>
