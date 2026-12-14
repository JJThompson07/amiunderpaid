<template>
  <section class="max-w-2xl px-4 py-16 mx-auto space-y-6">
    <NuxtLink to="/account" class="text-sm font-bold text-primary-600 hover:text-primary-700">
      {{ $t('account.consumer.settings.back') }}
    </NuxtLink>
    <h1 class="text-2xl font-black text-slate-900">{{ $t('account.consumer.settings.title') }}</h1>

    <AccountVerifyEmail
      v-if="user && !user.emailVerified && !verified"
      @verified="verified = true" />

    <div class="p-6 space-y-8 bg-white border shadow-xl md:p-8 rounded-3xl border-slate-200">
      <div>
        <h2 class="text-xs font-bold tracking-wider uppercase text-slate-500">
          {{ $t('account.consumer.settings.email') }}
        </h2>
        <p class="mt-1 text-sm text-slate-900" data-testid="settings-email">{{ user?.email }}</p>
        <p class="mt-1 text-xs text-slate-500">
          {{
            $t(
              user?.emailVerified || verified
                ? 'account.consumer.settings.verified'
                : 'account.consumer.settings.not-verified'
            )
          }}
        </p>
      </div>

      <form novalidate @submit.prevent="saveName">
        <label class="block">
          <span class="text-xs font-bold tracking-wider uppercase text-slate-500">
            {{ $t('account.consumer.settings.display-name') }}
          </span>
          <input
            v-model="name"
            type="text"
            autocomplete="nickname"
            maxlength="60"
            data-testid="settings-display-name"
            class="w-full px-4 py-3 mt-1 text-sm border outline-none rounded-xl border-slate-200 focus:border-primary-500 focus:ring-2 focus:ring-primary-100" />
          <span class="block mt-1 ml-1 text-xs text-slate-400">
            {{ $t('account.consumer.auth.display-name-note') }}
          </span>
        </label>
        <button
          type="submit"
          :disabled="busy"
          class="px-4 py-2 mt-3 text-sm font-bold text-white rounded-lg bg-primary-600 hover:bg-primary-700 disabled:opacity-50">
          {{ $t('account.consumer.settings.save') }}
        </button>
      </form>

      <div v-if="profile" data-testid="settings-profile">
        <h2 class="mb-4 text-xs font-bold tracking-wider uppercase text-slate-500">
          {{ $t('account.profile.settings-title') }}
        </h2>
        <AccountProfileForm mode="settings" />
      </div>

      <div>
        <h2 class="text-xs font-bold tracking-wider uppercase text-slate-500">
          {{ $t('account.consumer.settings.password') }}
        </h2>
        <p
          class="p-3 mt-2 text-xs font-semibold border rounded-xl text-amber-800 border-amber-200 bg-amber-50">
          {{ $t('account.shared-password') }}
        </p>
        <button
          type="button"
          :disabled="busy || !user?.email"
          data-testid="settings-reset"
          class="px-4 py-2 mt-3 text-sm font-bold rounded-lg text-primary-700 bg-primary-50 hover:bg-primary-100 disabled:opacity-50"
          @click="reset">
          {{ $t('account.consumer.settings.send-reset') }}
        </button>
      </div>

      <button
        type="button"
        class="text-sm font-bold text-slate-600 hover:text-slate-900"
        data-testid="sign-out"
        @click="leave">
        {{ $t('account.consumer.settings.sign-out') }}
      </button>
    </div>

    <div class="p-6 bg-white border border-red-200 shadow-xl md:p-8 rounded-3xl">
      <h2 class="text-lg font-black text-red-700">{{ $t('account.delete.title') }}</h2>
      <p class="mt-1 text-sm text-slate-600">{{ $t('account.delete.intro') }}</p>
      <button
        type="button"
        class="px-4 py-2 mt-4 text-sm font-bold text-red-700 rounded-lg bg-red-50 hover:bg-red-100"
        data-testid="delete-account-open"
        @click="showDelete = true">
        {{ $t('account.delete.open') }}
      </button>
    </div>

    <AccountDeleteAccountModal v-if="showDelete" @close="showDelete = false" @deleted="onDeleted" />
  </section>
</template>

<script setup lang="ts">
import { useCurrentUser } from 'vuefire';

definePageMeta({ country: 'uk', middleware: ['consumer-enabled', 'consumer'] });
const { t } = useI18n();
useSeoMeta({ title: () => t('account.consumer.meta.settings'), robots: 'noindex, nofollow' });

const user = useCurrentUser();
const { errorMessage, loadProfile, profile, sendPasswordReset, signOut, updateDisplayName } =
  useConsumerAccount();
const { showToast } = useSystemToast();
const name = ref('');
const busy = ref(false);
const verified = ref(false);
const showDelete = ref(false);

onMounted(async () => {
  try {
    name.value = (profile.value ?? (await loadProfile())).displayName ?? '';
  } catch (caught) {
    showToast(t('account.consumer.settings.title'), errorMessage(caught), 'error');
  }
});

const run = async (action: () => Promise<void>): Promise<void> => {
  // Enter in the name field can submit again while the button is disabled
  if (busy.value) {
    return;
  }
  busy.value = true;
  try {
    await action();
  } catch (caught) {
    showToast(t('account.consumer.settings.title'), errorMessage(caught), 'error');
  } finally {
    busy.value = false;
  }
};

const saveName = (): Promise<void> =>
  run(async () => {
    name.value = (await updateDisplayName(name.value)).displayName ?? '';
    showToast(
      t('account.consumer.settings.title'),
      t('account.consumer.settings.saved'),
      'success'
    );
  });

const reset = (): Promise<void> =>
  run(async () => {
    await sendPasswordReset(user.value?.email ?? '');
    showToast(
      t('account.consumer.settings.title'),
      t('account.consumer.settings.reset-sent'),
      'success'
    );
  });

const onDeleted = async ({ authDeleted }: { authDeleted: boolean }): Promise<void> => {
  showDelete.value = false;
  showToast(
    t('account.delete.title'),
    t(authDeleted ? 'account.delete.done' : 'account.delete.done-kept-login'),
    'success'
  );
  await navigateTo('/');
};

const leave = async (): Promise<void> => {
  await signOut();
  await navigateTo('/account/login');
};
</script>
