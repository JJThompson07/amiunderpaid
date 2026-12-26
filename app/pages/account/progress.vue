<template>
  <AccountPageShell>
    <NuxtLink
      to="/account"
      class="inline-flex items-center gap-1 text-sm font-bold text-primary-600 hover:text-primary-700"
      data-testid="progress-back">
      <ArrowLeftIcon class="w-4 h-4" />
      {{ $t('account.progress.back') }}
    </NuxtLink>
    <div>
      <h1 class="text-3xl font-black tracking-tight text-slate-900">
        {{ $t('account.progress.title') }}
      </h1>
      <p class="mt-1 text-slate-600">{{ $t('account.progress.intro') }}</p>
    </div>

    <!-- the charts side by side from 900px, then Your career beside History -->
    <div class="grid gap-6 min-[900px]:grid-cols-2">
      <AccountProgressScoreChartCard
        :versions="versions"
        :loaded="versionsLoaded"
        :error="versionsError"
        @retry="loadCareerProfile" />
      <AccountProgressSalaryChartCard
        :entries="salaryEntries"
        :home-currency="homeCurrency"
        :loaded="historyLoaded"
        :error="historyError"
        @retry="loadSalaryHistory" />
    </div>
    <div class="grid gap-6 min-[900px]:grid-cols-2">
      <AccountProgressCareerTimelineCard
        :version="latestVersion"
        :loaded="versionsLoaded"
        :error="versionsError"
        @retry="loadCareerProfile" />
      <AccountProgressHistoryCard
        :versions="versionsError ? [] : versions"
        :salary-entries="historyError ? [] : salaryEntries"
        :home-currency="homeCurrency"
        :saved-cvs="cvsError ? [] : cvs"
        :reports="reportsError ? [] : reports"
        :loaded="versionsLoaded && historyLoaded && cvsLoaded && reportsLoaded"
        :failed="versionsError || historyError || cvsError || reportsError"
        @retry="retryHistory" />
    </div>
  </AccountPageShell>
</template>

<script setup lang="ts">
// "Your progress" (openspec dashboard-history): the CV score and salary over time, the career at
// a glance, and everything saved. Each source loads on its own, so one failing touches only the
// cards that use it.
import { ArrowLeft as ArrowLeftIcon } from 'lucide-vue-next';

definePageMeta({ middleware: ['consumer-enabled', 'consumer'] });
const { t } = useI18n();
useSeoMeta({ title: () => t('account.progress.meta-title'), robots: 'noindex, nofollow' });

const { latestVersion, loadVersions, versions } = useConfirmedCvProfile();
const { entries: salaryEntries, homeCurrency, loadHistory } = useSalaryHistory();
const { cvs, loadCvs } = useSavedCvs();
// reports join History (openspec report-framework)
const { reports, loadReports } = useConsumerReports();

const versionsLoaded = ref(false);
const versionsError = ref(false);
const historyLoaded = ref(false);
const historyError = ref(false);
const cvsLoaded = ref(false);
const cvsError = ref(false);
const reportsLoaded = ref(false);
const reportsError = ref(false);

const settle = async (
  load: () => Promise<unknown>,
  loaded: Ref<boolean>,
  failed: Ref<boolean>
): Promise<void> => {
  failed.value = false;
  loaded.value = false;
  try {
    await load();
  } catch {
    failed.value = true;
  } finally {
    loaded.value = true;
  }
};

const loadCareerProfile = (): Promise<void> =>
  settle(() => loadVersions(true), versionsLoaded, versionsError);
const loadSalaryHistory = (): Promise<void> =>
  settle(() => loadHistory(true), historyLoaded, historyError);
const loadSavedCvs = (): Promise<void> => settle(() => loadCvs(true), cvsLoaded, cvsError);
const loadReportList = (): Promise<void> =>
  settle(() => loadReports(true), reportsLoaded, reportsError);

const retryHistory = (): void => {
  if (versionsError.value) {
    void loadCareerProfile();
  }
  if (historyError.value) {
    void loadSalaryHistory();
  }
  if (cvsError.value) {
    void loadSavedCvs();
  }
  if (reportsError.value) {
    void loadReportList();
  }
};

onMounted(() => {
  void loadCareerProfile();
  void loadSalaryHistory();
  void loadSavedCvs();
  void loadReportList();
});
</script>
