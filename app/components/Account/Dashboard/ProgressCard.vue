<template>
  <section
    class="p-6 bg-white border shadow-xl md:p-8 rounded-3xl border-slate-200"
    data-testid="progress-card">
    <div class="flex flex-wrap items-center justify-between gap-3">
      <h2 class="flex items-center gap-3 text-lg font-black text-slate-900">
        <span class="grid w-9 h-9 rounded-xl place-items-center bg-positive-100 text-positive-700">
          <TrendingUpIcon class="w-5 h-5" />
        </span>
        {{ $t('account.consumer.home.progress-card.title') }}
      </h2>
      <NuxtLink
        to="/account/progress"
        class="inline-flex items-center gap-1 px-4 py-2 text-sm font-bold text-white rounded-lg bg-primary-600 hover:bg-primary-700"
        data-testid="progress-card-link">
        {{ $t('account.consumer.home.progress-card.link') }}
        <ChevronRightIcon class="w-4 h-4" />
      </NuxtLink>
    </div>

    <AmILoader v-if="loading" />
    <template v-else>
      <div
        v-if="scoreChart || salaryChart"
        class="grid gap-4 mt-5 min-[900px]:grid-cols-2"
        data-testid="progress-card-charts">
        <div
          v-if="scoreChart"
          class="min-w-0 p-4 rounded-2xl bg-slate-50"
          data-testid="progress-card-score">
          <div class="flex items-baseline justify-between gap-2">
            <p class="text-sm font-bold text-slate-700">
              {{ $t('account.consumer.home.progress-card.score') }}
            </p>
            <span
              class="text-xs font-bold"
              :class="changeClass(scoreChart.change)"
              data-testid="progress-card-score-change">
              {{ scoreChart.changeText }}
            </span>
          </div>
          <AccountProgressLineChart
            variant="mini"
            color="primary"
            :points="scoreChart.points"
            :label="$t('account.consumer.home.progress-card.score-chart-label')" />
        </div>
        <div
          v-if="salaryChart"
          class="min-w-0 p-4 rounded-2xl bg-slate-50"
          data-testid="progress-card-salary">
          <div class="flex items-baseline justify-between gap-2">
            <p class="text-sm font-bold text-slate-700">
              {{ $t('account.consumer.home.progress-card.salary') }}
            </p>
            <span
              class="text-xs font-bold"
              :class="changeClass(salaryChart.change)"
              data-testid="progress-card-salary-change">
              {{ salaryChart.changeText }}
            </span>
          </div>
          <AccountProgressLineChart
            variant="mini"
            color="warning"
            :points="salaryChart.points"
            :label="$t('account.consumer.home.progress-card.salary-chart-label')" />
        </div>
      </div>
      <p v-else-if="!failed" class="mt-4 text-sm text-slate-500" data-testid="progress-card-empty">
        {{ $t('account.consumer.home.progress-card.empty') }}
      </p>
      <div v-if="failed" class="mt-4 space-y-2" data-testid="progress-card-error">
        <p class="text-sm font-semibold text-red-600">
          {{ $t('account.consumer.home.progress-card.load-error') }}
        </p>
        <button
          type="button"
          class="text-sm font-bold underline text-primary-700 hover:text-primary-800"
          data-testid="progress-card-retry"
          @click="emit('retry')">
          {{ $t('account.consumer.home.progress-card.retry') }}
        </button>
      </div>
    </template>
  </section>
</template>

<script setup lang="ts">
// The dashboard's "Your progress" card (openspec dashboard-history): the CV score and salary
// charts in miniature, each only with two points or more, and the way to /account/progress.
// Each source loads on its own; one failing still shows the other's chart.
import { ChevronRight as ChevronRightIcon, TrendingUp as TrendingUpIcon } from 'lucide-vue-next';
import type { CvVersion } from '~~/shared/utils/cvConfirm';
import type { PropType } from 'vue';

const props = defineProps({
  versions: { type: Array as PropType<CvVersion[]>, required: true },
  versionsLoaded: { type: Boolean, required: true },
  versionsError: { type: Boolean, required: true },
  historyLoaded: { type: Boolean, required: true },
  historyError: { type: Boolean, required: true }
});
const emit = defineEmits<{ retry: [] }>();

const { entries, homeCurrency } = useSalaryHistory();
// a failed source draws nothing rather than stale or empty data
const charts = useProgressCharts(
  () => (props.versionsError ? [] : props.versions),
  () => (props.historyError ? [] : entries.value),
  () => homeCurrency.value
);
const scoreChart = charts.scoreChart;
const salaryChart = charts.salaryChart;

const loading = computed(() => !props.versionsLoaded || !props.historyLoaded);
const failed = computed(() => props.versionsError || props.historyError);

const changeClass = (change: number): string =>
  change > 0 ? 'text-positive-700' : change < 0 ? 'text-red-600' : 'text-slate-500';
</script>
