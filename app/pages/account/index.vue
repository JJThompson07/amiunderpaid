<template>
  <AccountPageShell>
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
      <template v-else>
        <!-- welcome banner: the greeting needs the display name, so it waits for it -->
        <div
          class="relative flex flex-col gap-4 p-6 overflow-hidden text-white shadow-xl md:p-8 rounded-3xl bg-linear-to-br from-primary-600 via-primary-700 to-secondary-700 min-[900px]:flex-row min-[900px]:items-center min-[900px]:justify-between"
          data-testid="account-home">
          <span
            aria-hidden="true"
            class="absolute w-56 h-56 rounded-full -right-10 -top-16 bg-white/10" />
          <span
            aria-hidden="true"
            class="absolute w-40 h-40 rounded-full right-40 -bottom-20 bg-white/5" />
          <div class="relative">
            <h1 class="text-2xl font-black md:text-3xl">
              {{ $t('account.consumer.home.greeting', { name: profile.displayName }) }}
            </h1>
            <p class="mt-1 text-sm text-primary-100">
              {{
                $t(
                  complete
                    ? 'account.consumer.home.subtitle-complete'
                    : 'account.consumer.home.subtitle-incomplete'
                )
              }}
            </p>
          </div>
          <div class="relative flex flex-wrap gap-2">
            <NuxtLink
              to="/account/settings"
              class="inline-flex items-center gap-2 px-4 py-2 text-sm font-bold bg-white rounded-lg text-primary-700 hover:bg-primary-50">
              <SettingsIcon class="w-4 h-4" />
              {{ $t('account.consumer.home.settings') }}
            </NuxtLink>
            <button
              type="button"
              class="inline-flex items-center gap-2 px-4 py-2 text-sm font-bold text-white rounded-lg hover:bg-white/10"
              data-testid="sign-out"
              @click="leave">
              <LogOutIcon class="w-4 h-4" />
              {{ $t('account.consumer.home.sign-out') }}
            </button>
          </div>
        </div>

        <!-- profile (3/5) beside the CV card (2/5) from 900px; stacked below -->
        <div class="grid gap-6 min-[900px]:grid-cols-5">
          <div
            v-if="!complete"
            class="p-6 bg-white border shadow-xl md:p-8 rounded-3xl border-slate-200 min-[900px]:col-span-3"
            data-testid="profile-onboarding">
            <h2 class="flex items-center gap-3 text-xl font-black text-slate-900">
              <span
                class="grid w-9 h-9 rounded-xl place-items-center bg-primary-100 text-primary-700">
                <UserIcon class="w-5 h-5" />
              </span>
              {{ $t('account.profile.onboarding-title') }}
            </h2>
            <p class="mt-2 mb-6 text-sm text-slate-500">
              {{ $t('account.profile.onboarding-intro') }}
            </p>
            <AccountProfileForm mode="onboarding" />
          </div>
          <div
            v-else
            class="p-6 bg-white border shadow-xl md:p-8 rounded-3xl border-slate-200 min-[900px]:col-span-3"
            data-testid="profile-summary">
            <div class="flex items-start justify-between gap-4">
              <h2 class="flex items-center gap-3 text-xl font-black text-slate-900">
                <span
                  class="grid w-9 h-9 rounded-xl place-items-center bg-primary-100 text-primary-700">
                  <UserIcon class="w-5 h-5" />
                </span>
                {{ $t('account.consumer.home.summary-title') }}
              </h2>
              <NuxtLink
                to="/account/settings#profile"
                class="inline-flex items-center gap-1 text-sm font-bold text-primary-600 hover:text-primary-700">
                <PencilIcon class="w-3.5 h-3.5" />
                {{ $t('account.profile.summary.edit') }}
              </NuxtLink>
            </div>
            <dl class="mt-5 space-y-4 text-sm">
              <div
                class="flex items-start gap-3 p-4 border rounded-2xl border-primary-100 bg-linear-to-br from-primary-50 to-white">
                <span
                  class="grid w-10 h-10 text-white rounded-xl place-items-center bg-primary-600 shrink-0">
                  <BriefcaseIcon class="w-5 h-5" />
                </span>
                <div class="min-w-0">
                  <!-- the title as typed is the headline; the matched SOC group sits under it
                       (openspec profile-matched-role) -->
                  <dt class="text-xs font-bold tracking-wider uppercase text-slate-500">
                    {{ $t('account.profile.summary.job-title') }}
                  </dt>
                  <dd class="mt-0.5" data-testid="profile-summary-role">
                    <span
                      class="block text-lg font-black text-slate-900"
                      data-testid="profile-summary-job-title">
                      {{ profile.jobTitle }}
                    </span>
                    <span
                      class="flex flex-wrap items-center gap-1.5 mt-2 text-sm text-slate-600"
                      data-testid="profile-summary-matched-role">
                      <span
                        class="inline-flex items-center gap-1 px-2 py-0.5 text-xs font-bold rounded-full bg-primary-100 text-primary-800">
                        <LinkIcon class="w-3 h-3" aria-hidden="true" />
                        {{ $t('account.profile.summary.matched-role') }}
                      </span>
                      {{ profile.matchedRole }}
                      <span class="text-xs text-slate-400">
                        {{ $t('account.profile.summary.soc', { code: profile.socCode }) }}
                      </span>
                    </span>
                  </dd>
                </div>
              </div>
              <div class="grid gap-4 sm:grid-cols-2">
                <div class="flex items-start gap-3 p-4 border rounded-2xl border-slate-200">
                  <MapPinIcon class="w-5 h-5 mt-0.5 text-primary-600 shrink-0" />
                  <div>
                    <dt class="text-xs font-bold tracking-wider uppercase text-slate-500">
                      {{ $t('account.profile.summary.location') }}
                    </dt>
                    <dd class="mt-0.5 font-semibold text-slate-900">{{ profile.location }}</dd>
                  </div>
                </div>
                <div class="flex items-start gap-3 p-4 border rounded-2xl border-slate-200">
                  <BanknoteIcon class="w-5 h-5 mt-0.5 text-primary-600 shrink-0" />
                  <div>
                    <dt class="text-xs font-bold tracking-wider uppercase text-slate-500">
                      {{ $t('account.profile.summary.salary') }}
                    </dt>
                    <dd
                      class="mt-0.5 font-semibold text-slate-900"
                      data-testid="profile-summary-salary">
                      {{
                        $t('account.profile.summary.per-year', {
                          amount: formatPounds(profile.salary)
                        })
                      }}
                    </dd>
                  </div>
                </div>
              </div>
            </dl>
            <p class="flex items-center gap-2 mt-4 text-xs text-slate-500">
              <ShieldCheckIcon
                class="w-4 h-4 shrink-0"
                :class="profile.payDataConsent ? 'text-positive-600' : 'text-slate-400'" />
              {{
                $t(
                  profile.payDataConsent
                    ? 'account.profile.summary.consent-on'
                    : 'account.profile.summary.consent-off'
                )
              }}
            </p>
          </div>

          <div
            class="flex flex-col p-6 bg-white border shadow-xl md:p-8 rounded-3xl border-slate-200 min-[900px]:col-span-2"
            data-testid="cv-card">
            <div class="flex items-center justify-between gap-3">
              <h2 class="flex items-center gap-3 text-xl font-black text-slate-900">
                <span
                  class="grid w-9 h-9 rounded-xl place-items-center bg-secondary-100 text-secondary-700">
                  <FileTextIcon class="w-5 h-5" />
                </span>
                {{ $t('account.consumer.home.cv-title') }}
              </h2>
              <span
                v-if="cvsReady && cvs.length"
                class="text-xs font-bold text-slate-400"
                data-testid="cv-card-count">
                {{ $t('account.consumer.home.cv-count', { count: cvs.length, max: CV_MAX_SAVED }) }}
              </span>
            </div>
            <!-- loaded on its own: a failure here never hides the profile (openspec saved-cvs) -->
            <div v-if="cvsError" class="mt-3 space-y-2" data-testid="cv-card-error">
              <p class="text-sm font-semibold text-red-600">
                {{ $t('account.consumer.home.cv-load-error') }}
              </p>
              <button
                type="button"
                class="text-sm font-bold underline text-primary-700 hover:text-primary-800"
                data-testid="cv-card-retry"
                @click="loadSavedCvs">
                {{ $t('account.consumer.home.cv-retry') }}
              </button>
            </div>
            <AmILoader v-else-if="!cvsLoaded" />
            <p v-else-if="!cvs.length" class="mt-3 text-sm text-slate-500">
              {{ $t('account.consumer.home.cv-body') }}
            </p>
            <ul v-else class="mt-5 space-y-2" data-testid="cv-card-list">
              <li v-for="cv in shownCvs" :key="cv.id">
                <NuxtLink
                  :to="{ path: '/account/cvs', query: { cv: cv.id } }"
                  class="flex items-center gap-3 p-3 rounded-xl"
                  :class="
                    cv.inUse
                      ? 'border-2 border-primary-500 bg-primary-50 hover:bg-primary-100'
                      : 'border border-slate-200 hover:bg-slate-50'
                  "
                  data-testid="cv-card-item">
                  <FileTextIcon
                    class="w-5 h-5 shrink-0"
                    :class="cv.inUse ? 'text-primary-700' : 'text-slate-400'" />
                  <span class="flex-1 min-w-0">
                    <span class="block text-sm font-bold truncate text-slate-900">
                      {{ cv.name }}
                    </span>
                    <span class="block text-xs text-slate-500">
                      {{
                        $t('account.consumer.home.cv-saved-on', {
                          date: formatShortDate(cv.createdAt, locale)
                        })
                      }}
                    </span>
                  </span>
                  <span
                    v-if="cv.inUse"
                    class="inline-flex items-center gap-1 px-2 py-0.5 text-xs font-bold text-white rounded-full bg-primary-600 shrink-0"
                    data-testid="cv-card-in-use">
                    <StarIcon class="w-3 h-3" />
                    {{ $t('account.consumer.home.cv-in-use') }}
                  </span>
                  <ChevronRightIcon v-else class="w-4 h-4 text-slate-400 shrink-0" />
                </NuxtLink>
              </li>
              <li v-if="cvs.length > shownCvs.length" class="text-xs font-bold text-slate-400">
                {{ $t('account.consumer.home.cv-more', { count: cvs.length - shownCvs.length }) }}
              </li>
            </ul>
            <p
              v-if="cvsReady && isAtLimit"
              class="mt-4 text-xs font-semibold text-amber-800"
              data-testid="cv-card-limit">
              {{ $t('account.consumer.home.cv-limit', { max: CV_MAX_SAVED }) }}
            </p>
            <!-- once the list is in: never an upload offered at the limit, nor stale buttons
                 beside a failed load -->
            <div v-if="cvsReady" class="flex flex-wrap gap-2 pt-5 mt-auto">
              <NuxtLink
                v-if="cvs.length"
                to="/account/cvs"
                class="px-4 py-2 text-sm font-bold rounded-lg text-primary-700 bg-primary-50 hover:bg-primary-100"
                data-testid="cv-card-manage">
                {{ $t('account.consumer.home.cv-manage') }}
              </NuxtLink>
              <NuxtLink
                v-if="!isAtLimit"
                to="/account/cv"
                class="inline-flex items-center gap-2 px-4 py-2 text-sm font-bold text-white rounded-lg bg-primary-600 hover:bg-primary-700"
                data-testid="cv-card-link">
                <UploadIcon class="w-4 h-4" />
                {{ $t('account.consumer.home.cv-link') }}
              </NuxtLink>
            </div>
          </div>
        </div>

        <!-- the career profile: loaded on its own, so a failure never hides the cards above
             (openspec cv-confirm-form) -->
        <section
          v-if="complete"
          class="flex flex-col gap-4 p-6 bg-white border shadow-xl md:p-8 rounded-3xl border-slate-200 min-[900px]:flex-row min-[900px]:items-center min-[900px]:justify-between"
          data-testid="career-profile-card">
          <div class="flex items-start gap-3">
            <span
              class="grid w-9 h-9 rounded-xl place-items-center bg-primary-100 text-primary-700 shrink-0">
              <BadgeCheckIcon class="w-5 h-5" />
            </span>
            <div>
              <h2 class="text-xl font-black text-slate-900">
                {{ $t('account.consumer.home.career-title') }}
              </h2>
              <div v-if="versionsError" class="mt-1 space-y-1" data-testid="career-profile-error">
                <p class="text-sm font-semibold text-red-600">
                  {{ $t('account.consumer.home.career-load-error') }}
                </p>
                <button
                  type="button"
                  class="text-sm font-bold underline text-primary-700 hover:text-primary-800"
                  data-testid="career-profile-retry"
                  @click="loadCareerProfile">
                  {{ $t('account.consumer.home.cv-retry') }}
                </button>
              </div>
              <AmILoader v-else-if="!versionsLoaded" />
              <template v-else-if="latestVersion">
                <p class="mt-1 text-sm font-bold text-slate-800" data-testid="career-profile-band">
                  {{
                    $t('account.consumer.home.career-band', {
                      band: $t(`account.cv-profile.band.names.${latestVersion.experience.band}`),
                      years: latestVersion.experience.effectiveYears.toFixed(1)
                    })
                  }}
                </p>
                <p class="mt-0.5 text-xs text-slate-500" data-testid="career-profile-version">
                  {{
                    $t('account.consumer.home.career-version', {
                      version: latestVersion.version,
                      date: formatShortDate(latestVersion.createdAt, locale)
                    })
                  }}
                </p>
                <!-- the CV score (openspec cv-score): the last number, or why there's none yet -->
                <p
                  class="mt-1 text-sm font-bold text-primary-700"
                  data-testid="career-profile-score">
                  {{
                    lastScore
                      ? $t('account.consumer.home.career-score', { score: lastScore.total })
                      : latestVersion.scoreStatus === 'consent_required'
                        ? $t('account.consumer.home.career-score-consent')
                        : $t('account.consumer.home.career-score-pending')
                  }}
                </p>
              </template>
              <p v-else-if="versionsLoaded" class="mt-1 text-sm text-slate-500">
                {{ $t('account.consumer.home.career-empty') }}
              </p>
            </div>
          </div>
          <div v-if="versionsLoaded && !versionsError" class="flex flex-wrap gap-2">
            <template v-if="latestVersion">
              <NuxtLink
                to="/account/score"
                class="inline-flex items-center gap-2 px-4 py-2 text-sm font-bold text-white rounded-lg bg-primary-600 hover:bg-primary-700"
                data-testid="career-profile-score-link">
                {{ $t('account.consumer.home.career-score-link') }}
                <ChevronRightIcon class="w-4 h-4" />
              </NuxtLink>
              <NuxtLink
                to="/account/profile"
                class="inline-flex items-center gap-2 px-4 py-2 text-sm font-bold bg-white border rounded-lg text-primary-700 border-primary-200 hover:bg-primary-50"
                data-testid="career-profile-open">
                {{ $t('account.consumer.home.career-open') }}
              </NuxtLink>
            </template>
            <template v-else>
              <NuxtLink
                to="/account/cv"
                class="inline-flex items-center gap-2 px-4 py-2 text-sm font-bold text-white rounded-lg bg-primary-600 hover:bg-primary-700"
                data-testid="career-profile-upload">
                <UploadIcon class="w-4 h-4" />
                {{ $t('account.consumer.home.career-start') }}
              </NuxtLink>
              <NuxtLink
                to="/account/profile?mode=manual"
                class="px-4 py-2 text-sm font-bold rounded-lg text-primary-700 bg-primary-50 hover:bg-primary-100"
                data-testid="career-profile-manual">
                {{ $t('account.consumer.home.career-manual') }}
              </NuxtLink>
            </template>
          </div>
        </section>

        <!-- one card only: Phase 3 cards join when those features ship (Josh, 2026-12-19) -->
        <section v-if="complete && checkPayRoute" data-testid="what-next">
          <h2 class="mb-3 text-sm font-bold tracking-wider uppercase text-slate-500">
            {{ $t('account.consumer.home.what-next.title') }}
          </h2>
          <div class="grid gap-4 md:grid-cols-3">
            <NuxtLink
              :to="checkPayRoute"
              class="block p-5 border shadow-sm rounded-2xl border-primary-200 bg-primary-50 hover:bg-primary-100"
              data-testid="what-next-check-pay">
              <span class="grid w-9 h-9 text-white rounded-xl place-items-center bg-primary-600">
                <BanknoteIcon class="w-5 h-5" />
              </span>
              <span class="block mt-3 font-black text-slate-900">
                {{ $t('account.consumer.home.what-next.check-pay.title') }}
              </span>
              <span class="block mt-1 text-sm text-slate-600">
                {{
                  $t('account.consumer.home.what-next.check-pay.body', {
                    amount: formatPounds(profile.salary),
                    role: profile.jobTitle,
                    location: profile.location
                  })
                }}
              </span>
            </NuxtLink>
          </div>
        </section>
      </template>
    </template>
  </AccountPageShell>
</template>

<script setup lang="ts">
import {
  BadgeCheckIcon,
  BanknoteIcon,
  BriefcaseIcon,
  ChevronRightIcon,
  FileTextIcon,
  LinkIcon,
  LogOutIcon,
  MapPinIcon,
  PencilIcon,
  SettingsIcon,
  ShieldCheckIcon,
  StarIcon,
  UploadIcon,
  UserIcon
} from 'lucide-vue-next';
import { useCurrentUser } from 'vuefire';
import { isConsumerProfileComplete } from '~~/shared/utils/consumerAccount';
import { buildConsumerSalaryRoute, formatShortDate } from '~/helpers/utility';
import { CV_MAX_SAVED } from '~~/shared/utils/cvUpload';

definePageMeta({ country: 'uk', middleware: ['consumer-enabled', 'consumer'] });
const { t, locale } = useI18n();
useSeoMeta({ title: () => t('account.consumer.meta.account'), robots: 'noindex, nofollow' });

const user = useCurrentUser();
const { errorMessage, loadProfile, profile, signOut } = useConsumerAccount();
const { cvs, isAtLimit, loaded: cvsLoaded, loadCvs } = useSavedCvs();
const { latestVersion, loadVersions, versions } = useConfirmedCvProfile();
// the newest version with a score: the latest, or the one before it while the latest waits
const lastScore = computed(() => versions.value.find((version) => version.score)?.score ?? null);
const versionsLoaded = ref(false);
const versionsError = ref(false);
const cvsError = ref(false);
const cvsReady = computed(() => cvsLoaded.value && !cvsError.value);
// the CV in use first, then the newest, three at most
const shownCvs = computed(() =>
  [...cvs.value].sort((a, b) => Number(b.inUse) - Number(a.inUse)).slice(0, 3)
);
const loading = ref(true);
const error = ref('');
// the banner hides once verified; the user object itself isn't reactive to reload()
const verified = ref(false);

const complete = computed(() => profile.value !== null && isConsumerProfileComplete(profile.value));
// the account pages are UK only (definePageMeta above)
const checkPayRoute = computed(() =>
  profile.value ? buildConsumerSalaryRoute({ ...profile.value, country: 'uk' }) : null
);

const loadSavedCvs = async (): Promise<void> => {
  cvsError.value = false;
  try {
    await loadCvs(true);
  } catch {
    cvsError.value = true;
  }
};

const loadCareerProfile = async (): Promise<void> => {
  versionsError.value = false;
  versionsLoaded.value = false;
  try {
    await loadVersions(true);
  } catch {
    versionsError.value = true;
  } finally {
    versionsLoaded.value = true;
  }
};

onMounted(async () => {
  void loadSavedCvs();
  void loadCareerProfile();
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
