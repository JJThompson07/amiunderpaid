<template>
  <section class="max-w-2xl px-4 py-16 mx-auto space-y-6">
    <AmILoader v-if="loading" />
    <p
      v-else-if="error"
      role="alert"
      class="p-4 text-sm font-bold text-red-600 border border-red-100 rounded-xl bg-red-50">
      {{ error }}
    </p>
    <template v-else-if="profile">
      <AccountVerifyEmail
        v-if="user && !user.emailVerified && !verified"
        @verified="verified = true" />
      <AccountDisplayNamePrompt v-if="profile.displayName === null" />
      <div
        v-else
        class="p-6 bg-white border shadow-xl md:p-8 rounded-3xl border-slate-200"
        data-testid="account-home">
        <h1 class="text-2xl font-black text-slate-900">
          {{ $t('account.consumer.home.greeting', { name: profile.displayName }) }}
        </h1>
        <div class="flex flex-wrap gap-3 mt-6">
          <NuxtLink
            to="/account/settings"
            class="px-4 py-2 text-sm font-bold text-white rounded-lg bg-primary-600 hover:bg-primary-700">
            {{ $t('account.consumer.home.settings') }}
          </NuxtLink>
          <button
            type="button"
            class="px-4 py-2 text-sm font-bold rounded-lg text-slate-600 hover:bg-slate-100"
            data-testid="sign-out"
            @click="leave">
            {{ $t('account.consumer.home.sign-out') }}
          </button>
        </div>
      </div>
    </template>
  </section>
</template>

<script setup lang="ts">
import { useCurrentUser } from 'vuefire';

definePageMeta({ country: 'uk', middleware: ['consumer-enabled', 'consumer'] });
const { t } = useI18n();
useSeoMeta({ title: () => t('account.consumer.meta.account'), robots: 'noindex, nofollow' });

const user = useCurrentUser();
const { errorMessage, loadProfile, profile, signOut } = useConsumerAccount();
const loading = ref(true);
const error = ref('');
// the banner hides once verified; the user object itself isn't reactive to reload()
const verified = ref(false);

onMounted(async () => {
  try {
    await loadProfile();
  } catch (caught) {
    error.value = errorMessage(caught);
  } finally {
    loading.value = false;
  }
});

const leave = async (): Promise<void> => {
  await signOut();
  await navigateTo('/account/login');
};
</script>
