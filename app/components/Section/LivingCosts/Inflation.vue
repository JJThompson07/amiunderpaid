<template>
  <SectionLivingCostsCard
    :title="$t('living-costs.inflation.title')"
    :icon="TrendingUp"
    test-id="inflation"
    source-anchor="cpih"
    :source-dataset="$t('living-costs.inflation.dataset')"
    :source-period="period">
    <template v-if="cpih">
      <div class="flex items-baseline justify-between gap-2">
        <span class="text-xs text-slate-500">{{ $t('living-costs.inflation.prices') }}</span>
        <span class="font-black text-xl text-slate-900">{{ signed(cpih.annualChangePct) }}</span>
      </div>
      <div v-if="payYear" class="flex items-baseline justify-between gap-2">
        <span class="text-xs text-slate-500">
          {{ $t('living-costs.inflation.pay', { from: payYear - 1, to: payYear }) }}
        </span>
        <span class="font-black text-xl text-slate-900">{{ signed(payChange) }}</span>
      </div>
      <span class="text-sm font-medium" :class="verdictClass">{{ verdict }}</span>
    </template>
    <span v-else class="text-sm text-slate-500">{{ $t('living-costs.no-data') }}</span>
  </SectionLivingCostsCard>
</template>

<script setup lang="ts">
import { TrendingUp } from 'lucide-vue-next';
import type { UkEngineEconomics } from '~~/server/utils/engine/economics';
import { comparePayToPrices, formatMonth } from '~/composables/useLivingCosts';
import type { PayVsPrices } from '~/composables/useLivingCosts';

const props = defineProps<{ economics: UkEngineEconomics }>();
const { t } = useI18n();

const cpih = computed(() => props.economics.cpih);
const payChange = computed(() => props.economics.payChangeYoY);
const payYear = computed(() => props.economics.payYear);

const period = computed(() => {
  const parts = [cpih.value ? formatMonth(cpih.value.month) : null, payYear.value].filter(
    (part) => part !== null
  );
  return parts.length ? parts.join('; ') : '–';
});

const signed = (pct: number | null): string =>
  pct === null
    ? '–'
    : t('living-costs.inflation.change', { sign: pct > 0 ? '+' : '', pct: `${pct}%` });

// One value drives both the text and its colour, so they can't disagree
const comparison = computed(() => comparePayToPrices(payChange.value, cpih.value?.annualChangePct));
const VERDICT_CLASS: Record<PayVsPrices, string> = {
  'pay-ahead': 'text-emerald-700',
  'in-line': 'text-slate-700',
  'prices-ahead': 'text-amber-700',
  'no-comparison': 'text-slate-500'
};
const verdict = computed(() => t(`living-costs.inflation.${comparison.value}`));
const verdictClass = computed(() => VERDICT_CLASS[comparison.value]);
</script>
