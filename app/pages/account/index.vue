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
        <AccountDashboardBanner
          :name="profile.displayName"
          :complete="complete"
          :versions="versions"
          :versions-loaded="versionsLoaded"
          :versions-error="versionsError"
          @sign-out="leave" />

        <!-- "Is £… still your salary?" when it's due (openspec dashboard-history) -->
        <AccountDashboardSalaryNudge v-if="nudge.due" :key="nudgeKey" :nudge="nudge" />

        <!-- CV score beside Your pay from 900px (openspec dashboard); each loads on its own -->
        <div v-if="complete" class="grid gap-6 min-[900px]:grid-cols-2">
          <AccountDashboardScoreCard
            :versions="versions"
            :score-meta="scoreMeta"
            :versions-loaded="versionsLoaded"
            :versions-error="versionsError"
            @retry="loadCareerProfile" />
          <AccountDashboardPayCard :check-pay-route="checkPayRoute" />
        </div>

        <!-- what that pay is worth where they live (openspec money-and-place) -->
        <AccountDashboardMoneyCard v-if="complete" />

        <!-- its own row, and gone when nothing is waiting, so no gap is left -->
        <AccountDashboardQuickQuestions
          v-if="complete && versionsLoaded && !versionsError && quickQuestions.length"
          :questions="quickQuestions" />

        <!-- profile (3/5) beside the CV card (2/5) from 900px; stacked below -->
        <div class="grid gap-6 min-[900px]:grid-cols-5">
          <div
            v-if="!complete"
            class="p-6 bg-white border shadow-xl md:p-8 rounded-3xl border-slate-200 min-[900px]:col-span-3"
            data-testid="profile-onboarding">
            <h2 class="flex items-center gap-3 text-lg font-black text-slate-900">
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
              <h2 class="flex items-center gap-3 text-lg font-black text-slate-900">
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
            <dl class="grid gap-4 mt-5 text-sm sm:grid-cols-3">
              <div class="sm:col-span-3">
                <!-- the title as typed is the headline; the matched SOC group sits under it
                     (openspec profile-matched-role) -->
                <dt class="text-xs font-bold tracking-wider uppercase text-slate-500">
                  {{ $t('account.profile.summary.job-title') }}
                </dt>
                <dd class="mt-0.5" data-testid="profile-summary-role">
                  <span
                    class="block font-black text-slate-900"
                    data-testid="profile-summary-job-title">
                    {{ profile.jobTitle }}
                  </span>
                  <span
                    class="flex flex-wrap items-center gap-1.5 mt-1 text-xs text-slate-600"
                    data-testid="profile-summary-matched-role">
                    <span
                      class="inline-flex items-center gap-1 px-2 py-0.5 font-bold rounded-full bg-primary-100 text-primary-800">
                      <LinkIcon class="w-3 h-3" aria-hidden="true" />
                      {{ $t('account.profile.summary.matched-role') }}
                    </span>
                    {{ profile.matchedRole }}
                    <span class="text-slate-400">
                      {{ socLabel(profile.socCode) }}
                    </span>
                  </span>
                  <!-- and the same job where they live, across countries (openspec us-accounts-profile) -->
                  <span
                    v-if="profile.homeSocCode"
                    class="flex flex-wrap items-center gap-1.5 mt-1 text-xs text-slate-600"
                    data-testid="profile-summary-home-role">
                    <span
                      class="inline-flex items-center gap-1 px-2 py-0.5 font-bold rounded-full bg-secondary-100 text-secondary-800">
                      {{ $t('account.profile.summary.home-role') }}
                    </span>
                    {{ profile.homeMatchedRole }}
                    <span class="text-slate-400">
                      {{ socLabel(profile.homeSocCode) }}
                    </span>
                  </span>
                </dd>
              </div>
              <div>
                <dt class="text-xs font-bold tracking-wider uppercase text-slate-500">
                  {{ $t('account.profile.summary.location') }}
                </dt>
                <dd class="mt-0.5 font-semibold text-slate-900">{{ profile.location }}</dd>
              </div>
              <div class="sm:col-span-2">
                <dt class="text-xs font-bold tracking-wider uppercase text-slate-500">
                  {{ $t('account.profile.summary.salary') }}
                </dt>
                <dd
                  class="mt-0.5 font-semibold text-slate-900"
                  data-testid="profile-summary-salary">
                  {{ summarySalary }}
                </dd>
              </div>
            </dl>
            <!-- the career profile, once there is one (openspec dashboard) -->
            <div
              v-if="versionsLoaded && !versionsError && latestVersion"
              class="flex flex-wrap items-center justify-between gap-2 p-3 mt-4 border rounded-2xl border-slate-200"
              data-testid="profile-career-strip">
              <p class="text-sm text-slate-700" data-testid="career-profile-band">
                <b class="text-slate-900">{{ $t('account.consumer.home.career.label') }}</b>
                ·
                <span data-testid="career-profile-version">{{
                  $t('account.consumer.home.career.strip', {
                    version: latestVersion.version,
                    band: $t(`account.cv-profile.band.names.${latestVersion.experience.band}`)
                  })
                }}</span>
              </p>
              <NuxtLink
                to="/account/profile"
                class="text-sm font-bold text-primary-600 hover:text-primary-700"
                data-testid="career-profile-open">
                {{ $t('account.consumer.home.career.open') }}
              </NuxtLink>
            </div>
          </div>

          <div
            class="flex flex-col p-6 bg-white border shadow-xl md:p-8 rounded-3xl border-slate-200 min-[900px]:col-span-2"
            data-testid="cv-card">
            <div class="flex items-center justify-between gap-3">
              <h2 class="flex items-center gap-3 text-lg font-black text-slate-900">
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

        <AccountDashboardNextMove
          v-if="complete"
          :versions="versions"
          :score-meta="scoreMeta"
          :versions-ready="versionsLoaded && !versionsError"
          :check-pay-route="checkPayRoute"
          :show-paths="showPaths"
          :chosen-path="showPaths ? (profile?.chosenPath ?? null) : null"
          :currency="defaultCurrencyForCountry(profile?.country ?? 'uk')" />

        <!-- job titles the user's skills fit (openspec other-roles) -->
        <AccountDashboardOtherRolesCard v-if="complete" />

        <!-- the two charts in miniature; the full ones are on /account/progress -->
        <AccountDashboardProgressCard
          v-if="complete"
          :versions="versions"
          :versions-loaded="versionsLoaded"
          :versions-error="versionsError"
          :history-loaded="historyLoaded"
          :history-error="historyError"
          @retry="retryProgress" />
        <!-- reports (openspec report-framework) -->
        <AccountDashboardReportsCard
          v-if="complete"
          :reports="reports"
          :loaded="reportsLoaded"
          :failed="reportsFailed"
          :country="profile?.country ?? 'uk'"
          @retry="loadReportList" />
      </template>
    </template>
  </AccountPageShell>
</template>

<script setup lang="ts">
import {
  ChevronRightIcon,
  FileTextIcon,
  LinkIcon,
  PencilIcon,
  StarIcon,
  UploadIcon,
  UserIcon
} from 'lucide-vue-next';
import { useCurrentUser } from 'vuefire';
import {
  defaultCurrencyForCountry,
  homeCurrencyOf,
  isConsumerProfileComplete
} from '~~/shared/utils/consumerAccount';
import { buildConsumerSalaryRoute, formatCurrency, formatShortDate } from '~/helpers/utility';
import { quickQuestionsOf } from '~~/shared/utils/cvScore';
import { CV_MAX_SAVED } from '~~/shared/utils/cvUpload';
import { evaluateSalaryNudge } from '~~/shared/utils/salaryHistory';
import { usAccountsActive } from '~~/shared/utils/usAccounts';

definePageMeta({ middleware: ['consumer-enabled', 'consumer'] });
const { t, locale } = useI18n();
const socLabel = useSocLabel();
useSeoMeta({ title: () => t('account.consumer.meta.account'), robots: 'noindex, nofollow' });

const user = useCurrentUser();
const { errorMessage, loadProfile, profile, signOut } = useConsumerAccount();
const { cvs, isAtLimit, loaded: cvsLoaded, loadCvs } = useSavedCvs();
const { latestVersion, loadVersions, scoreMeta, versions } = useConfirmedCvProfile();
// only the latest version's own score takes answers: an older one shown while the latest waits
// is view-only (openspec dashboard)
const quickQuestions = computed(() =>
  latestVersion.value?.scoreStatus === 'scored' ? quickQuestionsOf(latestVersion.value.score) : []
);
const versionsLoaded = ref(false);
const versionsError = ref(false);
const {
  dismissal,
  entries: salaryEntries,
  loaded: historyStateLoaded,
  loadHistory
} = useSalaryHistory();
const historyLoaded = ref(false);
const historyError = ref(false);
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
// Define Your Path (openspec define-your-path): from a matched job group, US once accounts are on
const showPaths = computed(
  () =>
    complete.value &&
    !!profile.value?.socCode &&
    (profile.value.country === 'uk' || usAccountsActive(useRuntimeConfig().public))
);
// what they're paid, in its own currency, and the gross they confirmed where they live when
// that's another one (openspec us-accounts-profile)
const summarySalary = computed(() => {
  const value = profile.value;
  if (!value) {
    return '';
  }
  const paid = formatCurrency(value.paidSalary ?? value.salary, value.payCurrency);
  const homeCurrency = homeCurrencyOf(value);
  return value.payCurrency === homeCurrency
    ? t('account.profile.summary.per-year', { amount: paid })
    : t('account.profile.summary.per-year-converted', {
        amount: paid,
        home: formatCurrency(value.salary, homeCurrency)
      });
});

// the salary page for where they work: /salary/…/uk or /salary/…/usa (openspec us-accounts-profile)
const checkPayRoute = computed(() =>
  profile.value ? buildConsumerSalaryRoute(profile.value) : null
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

// loaded on its own: a failure only touches the progress card and hides the nudge
const loadSalaryHistory = async (): Promise<void> => {
  historyError.value = false;
  historyLoaded.value = false;
  try {
    await loadHistory(true);
  } catch {
    historyError.value = true;
  } finally {
    historyLoaded.value = true;
  }
};

// a salary saved on this page (onboarding) clears the stored history: read it again, or the
// progress card and nudge would work from nothing until a reload
watch(historyStateLoaded, (isLoaded, wasLoaded) => {
  if (wasLoaded && !isLoaded && user.value) {
    void loadSalaryHistory();
  }
});

const retryProgress = (): void => {
  if (historyError.value) {
    void loadSalaryHistory();
  }
  if (versionsError.value) {
    void loadCareerProfile();
  }
};

// Waits for the salary history and for the career profile to load or fail, so it never shows
// and then vanishes. Without the career profile only the yearly reason can apply.
const nudge = computed(() =>
  complete.value && historyLoaded.value && !historyError.value && versionsLoaded.value
    ? evaluateSalaryNudge({
        latestEntry: salaryEntries.value[0] ?? null,
        latestProfile: versionsError.value ? null : (latestVersion.value?.profile ?? null),
        now: new Date(),
        dismissal: dismissal.value
      })
    : ({ due: false } as const)
);
// a fresh strip (its typed figure reset) for each new reason
const nudgeKey = computed(() =>
  nudge.value.due ? `${nudge.value.reason}:${nudge.value.lastEntryDate}` : ''
);

const { reports, loadReports } = useConsumerReports();
const reportsLoaded = ref(false);
const reportsFailed = ref(false);
const loadReportList = async (): Promise<void> => {
  reportsFailed.value = false;
  reportsLoaded.value = false;
  try {
    await loadReports(true);
  } catch {
    reportsFailed.value = true;
  } finally {
    reportsLoaded.value = true;
  }
};

onMounted(async () => {
  void loadSavedCvs();
  void loadReportList();
  void loadCareerProfile();
  void loadSalaryHistory();
  try {
    await loadProfile();
  } catch (caught) {
    error.value = errorMessage(caught);
  } finally {
    loading.value = false;
  }
});

// Asking the server grants the welcome credits to a verified email, accounts from before credits
// included (openspec credits; verifying here asks too, from AccountVerifyEmail); the header pill
// shows the new balance. A failure here only means no pill, so it's not shown as an error.
const { loadCredits } = useConsumerCredits();
onMounted(() => {
  loadCredits(true).catch(() => undefined);
});

const leave = async (): Promise<void> => {
  await signOut();
  await navigateTo('/account/login');
};
</script>
