<template>
  <section
    class="min-w-0 p-6 bg-white border shadow-xl md:p-8 rounded-3xl border-slate-200"
    :data-testid="testId">
    <div class="flex items-start justify-between gap-2">
      <h2 class="flex items-center gap-3 text-lg font-black text-slate-900">
        <span class="grid w-9 h-9 rounded-xl place-items-center" :class="iconClass">
          <slot name="icon" />
        </span>
        {{ title }}
      </h2>
      <span
        v-if="ready && chart"
        class="text-xs font-bold"
        :class="
          chart.change > 0
            ? 'text-positive-700'
            : chart.change < 0
              ? 'text-red-600'
              : 'text-slate-500'
        "
        :data-testid="`${testId}-change`">
        {{ chart.changeText }}
      </span>
    </div>

    <AmILoader v-if="!loaded" />
    <div v-else-if="error" class="mt-4 space-y-2" :data-testid="`${testId}-error`">
      <p class="text-sm font-semibold text-red-600">{{ $t('account.progress.load-error') }}</p>
      <button
        type="button"
        class="text-sm font-bold underline text-primary-700 hover:text-primary-800"
        :data-testid="`${testId}-retry`"
        @click="emit('retry')">
        {{ $t('account.progress.retry') }}
      </button>
    </div>
    <div v-else-if="chart" class="mt-4">
      <AccountProgressLineChart
        variant="full"
        :color="color"
        :points="chart.points"
        :markers="chart.markers"
        :axis-formatter="axisFormatter"
        :label="chartLabel" />
      <p
        v-for="(note, index) in chart.notes"
        :key="note"
        class="mt-1 text-xs text-slate-500"
        :data-testid="`${testId}-note`">
        <AmITooltip
          v-if="chart.lastNoteTip && index === chart.notes.length - 1"
          :id="`${testId}-note-tip`"
          :text="chart.lastNoteTip"
          :label="$t('account.progress.salary.fx-tip-label')"
          :testid="`${testId}-note-tip`">
          {{ note }}
        </AmITooltip>
        <template v-else>{{ note }}</template>
      </p>
    </div>
    <p v-else class="mt-4 text-sm text-slate-500" :data-testid="`${testId}-empty`">
      {{ pointCount === 1 ? onePointText : emptyText }}
    </p>
  </section>
</template>

<script setup lang="ts">
// One chart card on /account/progress (openspec dashboard-history): loading, its own error and
// retry, a prompt with no points, a note with one, and the full chart with two or more.
import type { ProgressChartView } from '~/composables/useProgressCharts';
import type { PropType } from 'vue';

const props = defineProps({
  title: { type: String, required: true },
  testId: { type: String, required: true },
  iconClass: { type: String, required: true },
  color: { type: String as PropType<'primary' | 'warning'>, required: true },
  chart: { type: Object as PropType<ProgressChartView | null>, default: null },
  pointCount: { type: Number, required: true },
  loaded: { type: Boolean, required: true },
  error: { type: Boolean, required: true },
  emptyText: { type: String, required: true },
  onePointText: { type: String, required: true },
  chartLabel: { type: String, required: true },
  axisFormatter: {
    type: Function as PropType<(value: number) => string>,
    default: (value: number): string => String(value)
  }
});
const emit = defineEmits<{ retry: [] }>();

const ready = computed(() => props.loaded && !props.error);
</script>
