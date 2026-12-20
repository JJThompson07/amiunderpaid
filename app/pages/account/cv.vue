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
      <!-- 10 saved already: nothing to upload into until one is deleted (openspec saved-cvs) -->
      <div
        v-if="limitReached"
        class="p-6 border shadow-xl md:p-8 rounded-3xl border-amber-200 bg-amber-50"
        data-testid="cv-limit">
        <h2 class="text-lg font-black text-amber-900">
          {{ $t('account.cv.limit.title', { max: CV_MAX_SAVED }) }}
        </h2>
        <p class="mt-1 text-sm text-amber-900">
          {{ $t('account.cv.limit.body', { max: CV_MAX_SAVED }) }}
        </p>
        <NuxtLink
          to="/account/cvs"
          class="inline-flex items-center gap-1 px-4 py-2 mt-4 text-sm font-bold text-white rounded-lg bg-primary-600 hover:bg-primary-700"
          data-testid="cv-limit-link">
          {{ $t('account.cv.limit.link') }}
          <ChevronRightIcon class="w-4 h-4" />
        </NuxtLink>
        <NuxtLink
          to="/account/profile?mode=manual"
          class="inline-flex items-center px-4 py-2 mt-4 ml-2 text-sm font-bold rounded-lg text-amber-900 hover:bg-amber-100"
          data-testid="cv-limit-manual-entry">
          {{ $t('account.cv.manual-entry') }}
        </NuxtLink>
      </div>
      <AccountCvUpload
        v-else
        :initial-pay-data-consent="profile.payDataConsent"
        :email-verified="user?.emailVerified === true || verified"
        :free-cv-read-used="profile.freeCvReadUsedAt !== null"
        :display-name="profile.displayName ?? ''"
        @pay-data-consent-saved="(value) => profile && (profile.payDataConsent = value)"
        @free-cv-read-used="markFreeReadUsed" />
    </div>
  </AccountPageShell>
</template>

<script setup lang="ts">
import { ArrowLeft as ArrowLeftIcon, ChevronRight as ChevronRightIcon } from 'lucide-vue-next';
import { CV_MAX_SAVED } from '~~/shared/utils/cvUpload';

// /account/cv (openspec cv-upload, saved-cvs): upload, check and save a CV, UK only, behind the
// consumer switch. It needs a display name first, so a profile without one goes back to /account
// to set it.
definePageMeta({ country: 'uk', middleware: ['consumer-enabled', 'consumer'] });
const { t } = useI18n();
useSeoMeta({ title: () => t('account.cv.meta.title'), robots: 'noindex, nofollow' });

const { errorMessage, loadProfile, profile, user } = useConsumerAccount();
const { isAtLimit, loadCvs } = useSavedCvs();
const loading = ref(true);
const error = ref('');
// the banner hides once verified; the user object itself isn't reactive to reload()
const verified = ref(false);
// decided on arrival: saving the tenth CV here must not swap the saved step for this notice
const limitReached = ref(false);

const markFreeReadUsed = (): void => {
  if (profile.value) {
    profile.value.freeCvReadUsedAt = new Date().toISOString();
  }
};

onMounted(async () => {
  try {
    const [loaded] = await Promise.all([loadProfile(), loadCvs(true)]);
    if (loaded.displayName === null) {
      await navigateTo('/account');
      return;
    }
    limitReached.value = isAtLimit.value;
  } catch (caught) {
    error.value = errorMessage(caught);
  } finally {
    loading.value = false;
  }
});
</script>
