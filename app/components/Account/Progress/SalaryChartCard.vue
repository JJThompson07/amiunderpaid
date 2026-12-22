<template>
  <AccountProgressChartCard
    :title="$t('account.progress.salary.title')"
    test-id="progress-salary"
    icon-class="bg-warning-100 text-warning-800"
    color="warning"
    :chart="salaryChart"
    :point-count="salaryPointCount"
    :loaded="loaded"
    :error="error"
    :empty-text="$t('account.progress.salary.empty')"
    :one-point-text="$t('account.progress.salary.one-point')"
    :chart-label="$t('account.progress.salary.chart-label')"
    :axis-formatter="compactPounds"
    @retry="emit('retry')">
    <template #icon><BanknoteIcon class="w-5 h-5" /></template>
  </AccountProgressChartCard>
</template>

<script setup lang="ts">
// The salary by date, noting each "It hasn't changed" (openspec dashboard-history).
import { Banknote as BanknoteIcon } from 'lucide-vue-next';
import type { PropType } from 'vue';
import type { SalaryHistoryEntry } from '~~/shared/utils/salaryHistory';
import { compactPounds } from '~~/shared/utils/progressView';

const props = defineProps({
  entries: { type: Array as PropType<SalaryHistoryEntry[]>, required: true },
  loaded: { type: Boolean, required: true },
  error: { type: Boolean, required: true }
});
const emit = defineEmits<{ retry: [] }>();

const { salaryChart, salaryPointCount } = useProgressCharts(
  () => [],
  () => props.entries
);
</script>
