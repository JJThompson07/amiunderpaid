<template>
  <section
    class="flex flex-col min-w-0 p-6 bg-white border shadow-xl md:p-8 rounded-3xl border-slate-200"
    data-testid="progress-history">
    <h2 class="flex items-center gap-3 text-lg font-black text-slate-900">
      <span class="grid w-9 h-9 rounded-xl place-items-center bg-secondary-100 text-secondary-700">
        <ClockIcon class="w-5 h-5" />
      </span>
      {{ $t('account.progress.history.title') }}
    </h2>

    <AmILoader v-if="!loaded" />
    <template v-else>
      <div v-if="failed" class="mt-4 space-y-2" data-testid="progress-history-error">
        <p class="text-sm font-semibold text-red-600">
          {{ $t('account.progress.history.partial-error') }}
        </p>
        <button
          type="button"
          class="text-sm font-bold underline text-primary-700 hover:text-primary-800"
          data-testid="progress-history-retry"
          @click="emit('retry')">
          {{ $t('account.progress.retry') }}
        </button>
      </div>
      <ul v-if="items.length" class="mt-4 divide-y divide-slate-100">
        <li
          v-for="item in shown"
          :key="item.id"
          :data-kind="item.kind"
          data-testid="progress-history-item">
          <NuxtLink :to="linkOf(item)" class="flex items-center gap-3 py-3 hover:bg-slate-50">
            <span
              class="grid w-8 h-8 rounded-lg place-items-center shrink-0"
              :class="ICON_CLASS[item.kind]">
              <component :is="ICON[item.kind]" class="w-4 h-4" />
            </span>
            <span class="flex-1 min-w-0">
              <span class="block text-sm font-bold truncate text-slate-900">{{
                textOf(item)
              }}</span>
              <span class="block text-xs text-slate-500">{{
                formatShortDate(item.date, locale)
              }}</span>
            </span>
            <ChevronRightIcon class="w-4 h-4 text-slate-400 shrink-0" />
          </NuxtLink>
        </li>
      </ul>
      <p
        v-else-if="!failed"
        class="mt-4 text-sm text-slate-500"
        data-testid="progress-history-empty">
        {{ $t('account.progress.history.empty') }}
      </p>
      <button
        v-if="items.length > shown.length"
        type="button"
        class="pt-3 mt-auto text-sm font-bold text-left text-primary-600 hover:text-primary-700"
        data-testid="progress-history-more"
        @click="visible += HISTORY_PAGE_SIZE">
        {{ $t('account.progress.history.show-older') }}
      </button>
      <p class="mt-3 text-xs text-slate-400">{{ $t('account.progress.history.future') }}</p>
    </template>
  </section>
</template>

<script setup lang="ts">
// "History" on /account/progress (openspec dashboard-history): career profile versions, salary
// entries and saved CVs, newest first, five at a time; each opens where it lives. A source that
// failed to load leaves the others listed, with a notice.
import {
  Banknote as BanknoteIcon,
  ChevronRight as ChevronRightIcon,
  Clock as ClockIcon,
  FileChartColumn as FileChartColumnIcon,
  FileText as FileTextIcon,
  Trophy as TrophyIcon
} from 'lucide-vue-next';
import {
  buildProgressHistory,
  HISTORY_PAGE_SIZE,
  type HistoryItem
} from '~~/shared/utils/progressView';
import type { RouteLocationRaw } from 'vue-router';
import type { CvScoreStatus } from '~~/shared/utils/cvScore';
import type { CvVersion } from '~~/shared/utils/cvConfirm';
import type { ReportListItem } from '~~/shared/utils/reports';
import type { PropType } from 'vue';
import type { Currency } from '~~/shared/utils/exchangeRate';
import type { SalaryHistoryEntryView } from '~~/shared/utils/salaryHistory';
import type { SavedCv } from '~~/shared/utils/cvUpload';
import { formatCurrency, formatShortDate } from '~/helpers/utility';

const props = defineProps({
  versions: { type: Array as PropType<CvVersion[]>, required: true },
  salaryEntries: { type: Array as PropType<SalaryHistoryEntryView[]>, required: true },
  /** The currency converted amounts are in: where the user lives (openspec us-accounts-profile). */
  homeCurrency: { type: String as PropType<Currency>, default: 'GBP' },
  savedCvs: { type: Array as PropType<SavedCv[]>, required: true },
  // reports (openspec report-framework)
  reports: { type: Array as PropType<ReportListItem[]>, default: () => [] },
  loaded: { type: Boolean, required: true },
  failed: { type: Boolean, required: true }
});
const emit = defineEmits<{ retry: [] }>();

// dates in the page's own style: day-month on .co.uk, month-day on .com
const { t, locale } = useI18n();

const ICON = {
  version: TrophyIcon,
  salary: BanknoteIcon,
  cv: FileTextIcon,
  report: FileChartColumnIcon
} as const;
const ICON_CLASS: Record<HistoryItem['kind'], string> = {
  version: 'bg-primary-50 text-primary-700',
  salary: 'bg-warning-50 text-warning-800',
  cv: 'bg-secondary-50 text-secondary-700',
  report: 'bg-positive-50 text-positive-700'
};

const items = computed(() =>
  buildProgressHistory({
    versions: props.versions,
    salaryEntries: props.salaryEntries,
    savedCvs: props.savedCvs,
    reports: props.reports
  })
);
const visible = ref(HISTORY_PAGE_SIZE);
const shown = computed(() => items.value.slice(0, visible.value));

const unscoredReason = (status: CvScoreStatus | null): string =>
  status === null || status === 'scored' ? 'none' : status;

const textOf = (item: HistoryItem): string => {
  if (item.kind === 'version') {
    return item.scoreStatus === 'scored' && item.total !== null
      ? t('account.progress.history.version-scored', { version: item.version, score: item.total })
      : // the reason it has no score (openspec dashboard-history); none before scoring existed
        t(`account.progress.history.version-unscored.${unscoredReason(item.scoreStatus)}`, {
          version: item.version
        });
  }
  if (item.kind === 'cv') {
    return t('account.progress.history.cv', { name: item.name });
  }
  if (item.kind === 'report') {
    const tool = t(`account.reports.tools.${item.toolId}`);
    return item.total === null
      ? t('account.progress.history.report', { tool })
      : t('account.progress.history.report-scored', { tool, total: item.total });
  }
  // in the currency it was paid in, with the home figure beside it when converted
  const paid = formatCurrency(item.amount, item.currency);
  const amount =
    item.homeAmount === null
      ? paid
      : t('account.progress.history.converted-amount', {
          paid,
          home: formatCurrency(item.homeAmount, props.homeCurrency)
        });
  if (item.source === 'unchanged') {
    return t('account.progress.history.salary-confirmed', { amount });
  }
  // an earlier salary added for "Your pay vs prices" (openspec money-and-place)
  if (item.source === 'previous') {
    return t('account.progress.history.salary-previous', { amount });
  }
  return item.source === 'settings' || item.source === 'nudge'
    ? t('account.progress.history.salary-updated', { amount })
    : t('account.progress.history.salary-recorded', { amount });
};

const linkOf = (item: HistoryItem): RouteLocationRaw => {
  switch (item.kind) {
    case 'version':
      return '/account/score';
    case 'salary':
      return '/account/settings#profile';
    case 'report':
      return `/account/reports/${encodeURIComponent(item.reportId)}`;
    default:
      return { path: '/account/cvs', query: { cv: item.cvId } };
  }
};
</script>
