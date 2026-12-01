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
import type { EngineEconomics } from '~~/server/utils/engine/economics';
import { formatMonth } from '~/composables/useLivingCosts';

const props = defineProps<{ economics: EngineEconomics }>();
const { t } = useI18n();

const cpih = computed(() => props.economics.cpih);
const payChange = computed(() => props.economics.payChangeYoY);
const payYear = computed(() => props.economics.payYear);

const period = computed(() =>
  [cpih.value ? formatMonth(cpih.value.month) : null, payYear.value]
    .filter((part) => part !== null)
    .join('; ')
);

const signed = (pct: number | null): string =>
  pct === null
    ? '–'
    : t('living-costs.inflation.change', { sign: pct > 0 ? '+' : '', pct: `${pct}%` });

const verdict = computed(() => {
  const prices = cpih.value?.annualChangePct;
  if (payChange.value === null || prices === null || prices === undefined) {
    return t('living-costs.inflation.no-pay');
  }
  return payChange.value > prices
    ? t('living-costs.inflation.pay-ahead')
    : t('living-costs.inflation.prices-ahead');
});

const verdictClass = computed(() =>
  payChange.value === null
    ? 'text-slate-500'
    : payChange.value > (cpih.value?.annualChangePct ?? 0)
      ? 'text-emerald-700'
      : 'text-amber-700'
);
</script>
