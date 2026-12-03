<template>
  <section class="max-w-md mx-auto px-4 py-16">
    <div class="p-6 md:p-8 bg-white border shadow-xl rounded-3xl border-slate-200">
      <h1 class="text-2xl font-black text-slate-900">
        {{ $t(isSignup ? 'developers.auth.signup-title' : 'developers.auth.login-title') }}
      </h1>
      <p class="mt-1 text-sm text-slate-500">
        {{ $t(isSignup ? 'developers.auth.signup-subtitle' : 'developers.auth.login-subtitle') }}
      </p>

      <form class="mt-8 space-y-5" novalidate @submit.prevent="submit">
        <label class="block">
          <span class="text-xs font-bold tracking-wider uppercase text-slate-500">
            {{ $t('developers.auth.email') }}
          </span>
          <input
            v-model="email"
            type="email"
            autocomplete="email"
            required
            class="w-full px-4 py-3 mt-1 text-sm border outline-none rounded-xl border-slate-200 focus:border-primary-500 focus:ring-2 focus:ring-primary-100" />
        </label>
        <label class="block">
          <span class="text-xs font-bold tracking-wider uppercase text-slate-500">
            {{ $t('developers.auth.password') }}
          </span>
          <input
            v-model="password"
            type="password"
            :autocomplete="isSignup ? 'new-password' : 'current-password'"
            required
            class="w-full px-4 py-3 mt-1 text-sm border outline-none rounded-xl border-slate-200 focus:border-primary-500 focus:ring-2 focus:ring-primary-100" />
          <span v-if="isSignup" class="block mt-1 ml-1 text-xs text-slate-400">
            {{ $t('developers.auth.password-hint') }}
          </span>
        </label>

        <p
          v-if="error"
          role="alert"
          class="p-3 text-xs font-bold text-red-600 border border-red-100 rounded-xl bg-red-50">
          {{ error }}
        </p>

        <button
          type="submit"
          :disabled="loading"
          class="w-full px-4 py-3 text-sm font-bold text-white transition-colors rounded-lg shadow-md bg-primary-600 hover:bg-primary-700 disabled:opacity-50 disabled:cursor-wait">
          {{
            loading
              ? $t('developers.auth.working')
              : $t(isSignup ? 'developers.auth.signup-submit' : 'developers.auth.login-submit')
          }}
        </button>
      </form>

      <NuxtLink
        :to="{
          path: isSignup ? '/login' : '/signup',
          query: safeRedirect ? { redirect: safeRedirect } : undefined
        }"
        class="block mt-6 text-sm font-bold text-center text-primary-600 hover:text-primary-700">
        {{ $t(isSignup ? 'developers.auth.have-account' : 'developers.auth.no-account') }}
      </NuxtLink>
    </div>
  </section>
</template>

<script setup lang="ts">
import type { PropType } from 'vue';

const props = defineProps({
  mode: { type: String as PropType<'login' | 'signup'>, required: true }
});

const isSignup = computed(() => props.mode === 'signup');
const route = useRoute();
const { errorMessage, signIn, signUp } = useDeveloperAccount();

const email = ref('');
const password = ref('');
const loading = ref(false);
const error = ref('');

// Only same-site paths, so a crafted ?redirect= can't send people elsewhere. A path starting
// `//` or `/\` is protocol-relative to a browser (which also drops tabs and newlines first, so
// `/\t/evil.com` counts), and navigateTo refuses those as external.
const safeRedirect = computed((): string | null => {
  const redirect = route.query.redirect;
  return typeof redirect === 'string' &&
    redirect.startsWith('/') &&
    !/^\/[\t\n\r]*[/\\]/.test(redirect)
    ? redirect
    : null;
});

const destination = (): string => safeRedirect.value ?? '/dashboard';

const submit = async (): Promise<void> => {
  loading.value = true;
  error.value = '';
  try {
    await (isSignup.value ? signUp : signIn)(email.value.trim(), password.value);
    await navigateTo(destination());
  } catch (caught) {
    error.value = errorMessage(caught);
  } finally {
    loading.value = false;
  }
};
</script>
