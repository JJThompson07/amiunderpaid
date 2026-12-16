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
      <template v-if="profile.displayName !== null">
        <div
          v-if="!isConsumerProfileComplete(profile)"
          class="p-6 bg-white border shadow-xl md:p-8 rounded-3xl border-slate-200"
          data-testid="profile-onboarding">
          <h2 class="text-xl font-black text-slate-900">
            {{ $t('account.profile.onboarding-title') }}
          </h2>
          <p class="mt-1 mb-6 text-sm text-slate-500">
            {{ $t('account.profile.onboarding-intro') }}
          </p>
          <AccountProfileForm mode="onboarding" />
        </div>
        <div
          v-else
          class="p-6 bg-white border shadow-xl md:p-8 rounded-3xl border-slate-200"
          data-testid="profile-summary">
          <h2 class="text-xl font-black text-slate-900">
            {{ $t('account.consumer.home.summary-title') }}
          </h2>
          <dl class="grid gap-4 mt-4 text-sm sm:grid-cols-3">
            <div>
              <dt class="text-xs font-bold tracking-wider uppercase text-slate-500">
                {{ $t('account.profile.summary.role') }}
              </dt>
              <dd class="mt-1 font-semibold text-slate-900">
                {{ profile.jobTitle }}
                <span class="block text-xs font-medium text-slate-400">
                  SOC {{ profile.socCode }}
                </span>
              </dd>
            </div>
            <div>
              <dt class="text-xs font-bold tracking-wider uppercase text-slate-500">
                {{ $t('account.profile.summary.location') }}
              </dt>
              <dd class="mt-1 font-semibold text-slate-900">{{ profile.location }}</dd>
            </div>
            <div>
              <dt class="text-xs font-bold tracking-wider uppercase text-slate-500">
                {{ $t('account.profile.summary.salary') }}
              </dt>
              <dd class="mt-1 font-semibold text-slate-900" data-testid="profile-summary-salary">
                {{
                  $t('account.profile.summary.per-year', { amount: formatPounds(profile.salary) })
                }}
              </dd>
            </div>
          </dl>
          <p class="mt-4 text-xs text-slate-500">
            {{
              $t(
                profile.payDataConsent
                  ? 'account.profile.summary.consent-on'
                  : 'account.profile.summary.consent-off'
              )
            }}
          </p>
          <NuxtLink
            to="/account/settings"
            class="inline-block mt-4 text-sm font-bold text-primary-600 hover:text-primary-700">
            {{ $t('account.profile.summary.edit') }}
          </NuxtLink>
        </div>
        <div
          class="p-6 bg-white border shadow-xl md:p-8 rounded-3xl border-slate-200"
          data-testid="cv-card">
          <h2 class="text-xl font-black text-slate-900">
            {{ $t('account.consumer.home.cv-title') }}
          </h2>
          <p class="mt-1 text-sm text-slate-500">{{ $t('account.consumer.home.cv-body') }}</p>
          <NuxtLink
            to="/account/cv"
            class="inline-block px-4 py-2 mt-4 text-sm font-bold text-white rounded-lg bg-primary-600 hover:bg-primary-700"
            data-testid="cv-card-link">
            {{ $t('account.consumer.home.cv-link') }}
          </NuxtLink>
        </div>
      </template>
    </template>
  </section>
</template>

<script setup lang="ts">
import { useCurrentUser } from 'vuefire';
import { isConsumerProfileComplete } from '~~/shared/utils/consumerAccount';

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

const formatPounds = (amount: number | null): string =>
  new Intl.NumberFormat('en-GB', {
    style: 'currency',
    currency: 'GBP',
    maximumFractionDigits: 0
  }).format(amount ?? 0);

const leave = async (): Promise<void> => {
  await signOut();
  await navigateTo('/account/login');
};
</script>
