<template>
  <AccountPageShell>
    <NuxtLink
      to="/account"
      class="inline-flex items-center gap-2 text-sm font-bold text-primary-600 hover:text-primary-700"
      data-testid="reports-back">
      <ArrowLeftIcon class="w-4 h-4" />{{ $t('account.reports.back') }}
    </NuxtLink>
    <div>
      <h1 class="text-2xl font-black md:text-3xl text-slate-900">
        {{ $t('account.reports.list.title') }}
      </h1>
      <p class="mt-1 text-sm text-slate-500">{{ $t('account.reports.list.intro') }}</p>
    </div>

    <div
      class="flex flex-wrap gap-2"
      role="group"
      :aria-label="$t('account.reports.list.filters-label')"
      data-testid="reports-filters">
      <button
        v-for="filter in REPORT_FILTERS"
        :key="filter.id"
        type="button"
        class="px-3 py-1.5 text-sm font-bold rounded-full"
        :class="filterClass(filter.id)"
        :disabled="!isReportFilterLive(filter.id)"
        :aria-pressed="active === filter.id"
        :title="isReportFilterLive(filter.id) ? undefined : $t('account.reports.list.soon')"
        :data-testid="`reports-filter-${filter.id}`"
        @click="active = filter.id">
        {{ $t(`account.reports.filters.${filter.id}`) }}
      </button>
    </div>

    <AmILoader v-if="!loaded && !loadError" />
    <div
      v-else-if="loadError"
      role="alert"
      class="p-4 space-y-2 border border-red-100 rounded-xl bg-red-50"
      data-testid="reports-error">
      <p class="text-sm font-bold text-red-600">{{ $t('account.reports.load-error') }}</p>
      <button type="button" class="text-sm font-bold underline text-primary-700" @click="load">
        {{ $t('account.reports.retry') }}
      </button>
    </div>
    <section
      v-else-if="!reports.length"
      class="p-6 bg-white border shadow-sm rounded-3xl border-slate-200"
      data-testid="reports-empty">
      <p class="text-sm text-slate-600">{{ $t('account.reports.list.empty') }}</p>
      <NuxtLink
        to="/account/score"
        class="inline-flex items-center gap-2 px-4 py-2 mt-4 text-sm font-bold text-white rounded-lg bg-primary-600 hover:bg-primary-700">
        {{ $t('account.reports.list.empty-link') }}
      </NuxtLink>
    </section>
    <template v-else>
      <p v-if="!shown.length" class="text-sm text-slate-500" data-testid="reports-filter-empty">
        {{ $t('account.reports.list.filter-empty') }}
      </p>
      <ul v-else class="space-y-3" data-testid="reports-list">
        <li v-for="report in shown" :key="report.id">
          <NuxtLink
            :to="`/account/reports/${encodeURIComponent(report.id)}`"
            class="flex items-center w-full min-w-0 gap-4 p-4 text-left bg-white border shadow-sm rounded-2xl border-slate-200 hover:border-primary-300"
            :data-report="report.id"
            data-testid="reports-row">
            <span
              class="grid w-11 h-11 rounded-xl place-items-center shrink-0"
              :class="
                report.isPaid
                  ? 'bg-secondary-100 text-secondary-700'
                  : 'bg-primary-100 text-primary-700'
              ">
              <component :is="iconOf(report)" class="w-5 h-5" />
            </span>
            <span class="flex-1 min-w-0">
              <span class="block font-bold truncate">{{ reportRowTitle(report, t) }}</span>
              <span class="block text-xs truncate text-slate-500">
                {{ reportDate(report.updatedAt, country) }} · {{ reportRowMeta(report, t) }}
              </span>
            </span>
            <span
              class="items-center hidden gap-1 px-2 py-1 text-xs font-bold rounded-full sm:inline-flex"
              :class="
                report.shared ? 'bg-positive-50 text-positive-700' : 'bg-slate-100 text-slate-500'
              "
              data-testid="reports-row-tag">
              <component :is="report.shared ? GlobeIcon : LockIcon" class="w-3.5 h-3.5" />
              {{
                report.shared
                  ? $t('account.reports.list.shared')
                  : $t('account.reports.list.private')
              }}
            </span>
            <ChevronRightIcon class="w-5 h-5 text-slate-400 shrink-0" />
          </NuxtLink>
        </li>
      </ul>
    </template>
    <p class="text-xs text-slate-500">
      <i18n-t keypath="account.reports.list.also-in" tag="span">
        <template #link>
          <NuxtLink to="/account/progress" class="font-bold underline text-primary-700">{{
            $t('account.reports.list.also-in-link')
          }}</NuxtLink>
        </template>
      </i18n-t>
    </p>
  </AccountPageShell>
</template>

<script setup lang="ts">
// "Your reports" (openspec report-framework): every report from every tool, newest first, with a
// filter per tool (tools not built yet are greyed) and a Shared / Private tag on each.
import {
  ArrowLeft as ArrowLeftIcon,
  Award as AwardIcon,
  ChevronRight as ChevronRightIcon,
  Compass as CompassIcon,
  Globe as GlobeIcon,
  Lock as LockIcon,
  Route as RouteIcon
} from 'lucide-vue-next';
import { isReportFilterLive, REPORT_FILTERS, reportMatchesFilter } from '~~/shared/utils/reports';
import type { ReportFilterId, ReportListItem } from '~~/shared/utils/reports';
import type { Component } from 'vue';
import { reportDate, reportRowMeta, reportRowTitle } from '~/helpers/reportView';

definePageMeta({ middleware: ['consumer-enabled', 'consumer'] });
const { t } = useI18n();
useSeoMeta({ title: () => t('account.reports.meta.title'), robots: 'noindex, nofollow' });

const { reports, loaded, loadReports } = useConsumerReports();
const { loadProfile, profile } = useConsumerAccount();
// dates in the account's country (openspec paths-gaps-and-report)
const country = computed(() => profile.value?.country ?? 'uk');
const iconOf = (report: ReportListItem): Component =>
  report.toolId === 'define_your_path' ? RouteIcon : report.isPaid ? CompassIcon : AwardIcon;
const loadError = ref(false);
const active = ref<ReportFilterId>('all');

const shown = computed(() =>
  reports.value.filter((report) => reportMatchesFilter(report.toolId, active.value))
);

const filterClass = (id: ReportFilterId): string => {
  if (active.value === id) {
    return 'bg-primary-600 text-white';
  }
  return isReportFilterLive(id)
    ? 'bg-white border border-slate-200 text-slate-600 hover:border-primary-300'
    : 'bg-white border border-slate-200 text-slate-400 cursor-not-allowed';
};

const load = async (): Promise<void> => {
  loadError.value = false;
  try {
    await loadReports(true);
  } catch {
    loadError.value = true;
  }
};

onMounted(() => {
  void load();
  // the dates follow the account's country: a reload or a link straight here has no profile yet
  if (!profile.value) {
    loadProfile().catch(() => undefined);
  }
});
</script>
