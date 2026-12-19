<template>
  <AccountPageShell>
    <AmILoader v-if="loading" />
    <p
      v-else-if="error"
      role="alert"
      class="p-4 text-sm font-bold text-red-600 border border-red-100 rounded-xl bg-red-50">
      {{ error }}
    </p>
    <AccountVerifyEmail
      v-if="!loading && profile && user && !user.emailVerified && !verified"
      @verified="verified = true" />
    <div v-if="!loading && !error && profile" class="space-y-6" data-testid="cv-page">
      <div>
        <NuxtLink
          to="/account"
          class="inline-flex items-center gap-1 text-sm font-bold text-primary-600 hover:text-primary-700">
          <ArrowLeftIcon class="w-4 h-4" />
          {{ $t('account.consumer.settings.back') }}
        </NuxtLink>
        <h1 class="mt-3 text-2xl font-black md:text-3xl text-slate-900">
          {{ $t('account.cv.title') }}
        </h1>
        <p class="mt-1 text-sm text-slate-500">{{ $t('account.cv.intro') }}</p>
      </div>
      <div class="p-6 bg-white border shadow-xl md:p-8 rounded-3xl border-slate-200">
        <AccountCvUpload
          :initial-pay-data-consent="profile.payDataConsent"
          :email-verified="user?.emailVerified === true || verified"
          :free-cv-read-used="profile.freeCvReadUsedAt !== null"
          :display-name="profile.displayName ?? ''"
          @pay-data-consent-saved="(value) => profile && (profile.payDataConsent = value)"
          @free-cv-read-used="markFreeReadUsed" />
      </div>
    </div>
  </AccountPageShell>
</template>

<script setup lang="ts">
import { ArrowLeft as ArrowLeftIcon } from 'lucide-vue-next';

// /account/cv (openspec cv-upload): the CV upload, UK only, behind the consumer switch. It needs a
// display name first, so a profile without one goes back to /account to set it.
definePageMeta({ country: 'uk', middleware: ['consumer-enabled', 'consumer'] });
const { t } = useI18n();
useSeoMeta({ title: () => t('account.cv.meta.title'), robots: 'noindex, nofollow' });

const { errorMessage, loadProfile, profile, user } = useConsumerAccount();
const loading = ref(true);
const error = ref('');
// the banner hides once verified; the user object itself isn't reactive to reload()
const verified = ref(false);

const markFreeReadUsed = (): void => {
  if (profile.value) {
    profile.value.freeCvReadUsedAt = new Date().toISOString();
  }
};

onMounted(async () => {
  try {
    const loaded = await loadProfile();
    if (loaded.displayName === null) {
      await navigateTo('/account');
      return;
    }
  } catch (caught) {
    error.value = errorMessage(caught);
  } finally {
    loading.value = false;
  }
});
</script>
