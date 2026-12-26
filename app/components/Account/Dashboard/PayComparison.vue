<template>
  <!-- One place's comparison on "Your pay" (openspec dashboard; us-accounts-profile): how far the
       pay is from typical, the pay bar, how a converted figure was worked out, and whose figures
       they are. The work place and, across countries, the home place each get one. -->
  <div :data-testid="`${testid}-comparison`">
    <p
      class="inline-flex items-center gap-1 text-sm font-bold"
      :class="comparison.difference < 0 ? 'text-warning-800' : 'text-positive-700'"
      :data-testid="`${testid}-difference`">
      <component :is="differenceIcon" class="w-4 h-4" aria-hidden="true" />
      {{ differenceText }}
    </p>
    <p class="mt-1 text-xs text-slate-500" :data-testid="`${testid}-context`">
      {{
        national
          ? $t(`${KEY}.${us ? 'context-national-us' : 'context-national'}`, {
              role: comparison.jobGroupName
            })
          : $t(`${KEY}.context`, { role: comparison.jobGroupName, area: comparison.areaName })
      }}
    </p>
    <p
      v-if="national"
      class="flex items-start gap-1.5 mt-2 text-xs text-slate-600"
      :data-testid="`${testid}-fallback`">
      <span class="px-2 py-0.5 font-bold rounded-full bg-secondary-100 text-secondary-700 shrink-0">
        {{ $t(`${KEY}.${us ? 'us-national-badge' : 'national-badge'}`) }}
      </span>
      <span v-if="comparison.accountLocation" class="pt-0.5">
        {{
          $t(`${KEY}.${us ? 'us-national-note' : 'national-note'}`, {
            area: comparison.accountLocation
          })
        }}
      </span>
    </p>
    <p v-if="fxText" class="mt-2 text-xs text-slate-600" :data-testid="`${testid}-fx`">
      {{ fxText }}
    </p>

    <AmIChartBenchmarkBar
      v-if="comparison.markKind !== 'none'"
      class="mt-5"
      :low-value="comparison.lowMark"
      :mid-value="comparison.typicalPay"
      :high-value="comparison.highMark"
      :salary="comparison.comparedSalary"
      :low-label="$t(`${KEY}.marks.${comparison.markKind}-low`)"
      :mid-label="$t(`${KEY}.marks.typical`)"
      :high-label="$t(`${KEY}.marks.${comparison.markKind}-high`)"
      :formatter="money"
      :below-low-text="
        $t(`${KEY}.below-${comparison.markKind}`, { amount: money(comparison.comparedSalary) })
      "
      :above-high-text="
        $t(`${KEY}.above-${comparison.markKind}`, { amount: money(comparison.comparedSalary) })
      "
      :label="$t(`${KEY}.bar-label`, { role: comparison.jobGroupName, area: comparison.areaName })"
      :data-testid="`${testid}-bar`" />
    <p v-else class="mt-5 text-xs font-bold text-slate-700">
      {{ $t(`${KEY}.typical`, { amount: money(comparison.typicalPay) }) }}
    </p>

    <p
      class="flex items-center gap-1.5 mt-4 text-xs text-slate-500"
      :data-testid="`${testid}-source`">
      <InfoIcon class="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
      {{ sourceText }}
    </p>
  </div>
</template>

<script setup lang="ts">
import {
  Info as InfoIcon,
  Minus as MinusIcon,
  TrendingDown as TrendingDownIcon,
  TrendingUp as TrendingUpIcon
} from 'lucide-vue-next';
import type { PropType } from 'vue';
import { formatCurrency, formatShortDate } from '~/helpers/utility';
import type { ConsumerPayComparison } from '~~/shared/utils/consumerPay';
import { rateForDisplay } from '~~/shared/utils/exchangeRate';

const KEY = 'account.consumer.home.pay-card';

const props = defineProps({
  comparison: { type: Object as PropType<ConsumerPayComparison>, required: true },
  /** The confirmed gross in the home currency, for "Saved as …" on a converted figure. */
  homeSalary: { type: Number, required: true },
  testid: { type: String, default: 'pay-card' }
});

const { t, locale } = useI18n();

const us = computed(() => props.comparison.source === 'bls');
const national = computed(() => props.comparison.basis === 'national');
const money = (amount: number): string => formatCurrency(amount, props.comparison.comparedCurrency);

const differenceIcon = computed(() => {
  if (props.comparison.difference === 0) {
    return MinusIcon;
  }
  return props.comparison.difference > 0 ? TrendingUpIcon : TrendingDownIcon;
});
const differenceText = computed(() => {
  const difference = props.comparison.difference;
  if (difference === 0) {
    return t(`${KEY}.in-line`);
  }
  return t(`${KEY}.${difference > 0 ? 'above' : 'below'}`, {
    amount: money(Math.abs(difference))
  });
});

// the ECB is named on every converted figure, with the rate's date and that the dollar/pound
// rate is worked out from its euro rates (the ECB's reuse terms; openspec exchange-rates)
const fxText = computed(() => {
  const fx = props.comparison.fxUsed;
  if (!fx) {
    return '';
  }
  const rateLine = t(`${KEY}.rate-line`, {
    from: formatCurrency(1, fx.fromCurrency),
    to: formatCurrency(
      rateForDisplay(fx.fromCurrency, fx.toCurrency, fx.usdPerGbp),
      fx.toCurrency,
      4
    )
  });
  const date = formatShortDate(`${fx.rateDate}T00:00:00Z`, locale.value, { timeZone: 'UTC' });
  const paid = formatCurrency(props.comparison.salary, props.comparison.currency);
  // compared at today's rate, or a figure the user confirmed at the rate it was saved at
  return fx.when === 'today'
    ? t(`${KEY}.fx-today`, {
        paid,
        currency: t(`${KEY}.currency.${fx.toCurrency}`),
        rateLine,
        date
      })
    : t(`${KEY}.fx-saved`, { paid, home: money(props.homeSalary), rateLine, date });
});

const sourceText = computed(() => {
  const { dataYear: year, areaName: area } = props.comparison;
  if (us.value) {
    return year ? t(`${KEY}.source-bls`, { year, area }) : t(`${KEY}.source-bls-no-year`, { area });
  }
  return year ? t(`${KEY}.source`, { year }) : t(`${KEY}.source-no-year`);
});
</script>
