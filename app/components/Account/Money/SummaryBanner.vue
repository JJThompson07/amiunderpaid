<template>
  <!-- the one-line summary (openspec money-and-place), worded here from the server's parts -->
  <p
    v-if="text"
    class="font-bold"
    :class="[TONES[summary.tone], compact ? 'p-3 text-sm rounded-xl' : 'p-4 rounded-2xl']"
    data-testid="money-summary">
    {{ text }}
  </p>
</template>

<script setup lang="ts">
import type { PropType } from 'vue';
import type { MoneyAndPlaceSummary, SummaryTone } from '~~/shared/utils/moneyAndPlace';
import { summaryText } from '~/helpers/moneyAndPlaceView';

const props = defineProps({
  summary: { type: Object as PropType<MoneyAndPlaceSummary>, required: true },
  compact: { type: Boolean, default: false },
  /** A US reading says "across the US" and has no lender guide (openspec us-take-home-living). */
  country: { type: String as PropType<'uk' | 'usa'>, default: 'uk' }
});

const TONES: Record<SummaryTone, string> = {
  warning: 'bg-warning-50 text-warning-800',
  positive: 'bg-positive-50 text-positive-700',
  neutral: 'bg-slate-50 text-slate-700'
};

const { t, locale } = useI18n();
const text = computed(() => summaryText(props.summary, t, locale.value, props.country));
</script>
