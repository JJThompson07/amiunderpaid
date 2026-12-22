<template>
  <AccountProgressChartCard
    :title="$t('account.progress.score.title')"
    test-id="progress-score"
    icon-class="bg-primary-100 text-primary-700"
    color="primary"
    :chart="scoreChart"
    :point-count="scorePointCount"
    :loaded="loaded"
    :error="error"
    :empty-text="$t('account.progress.score.empty')"
    :one-point-text="$t('account.progress.score.one-point')"
    :chart-label="$t('account.progress.score.chart-label')"
    @retry="emit('retry')">
    <template #icon><TrophyIcon class="w-5 h-5" /></template>
  </AccountProgressChartCard>
</template>

<script setup lang="ts">
// The CV score by career profile version, with a marker where the scoring rules changed
// (openspec dashboard-history).
import type { CvVersion } from '~~/shared/utils/cvConfirm';
import type { PropType } from 'vue';
import { Trophy as TrophyIcon } from 'lucide-vue-next';

const props = defineProps({
  versions: { type: Array as PropType<CvVersion[]>, required: true },
  loaded: { type: Boolean, required: true },
  error: { type: Boolean, required: true }
});
const emit = defineEmits<{ retry: [] }>();

const { scoreChart, scorePointCount } = useProgressCharts(
  () => props.versions,
  () => []
);
</script>
