<template>
  <CardResult
    class="market-comparison"
    :icon="TrendingUp"
    icon-bg="bg-secondary-100"
    icon-colour="bg-secondary-600"
    :title="$t('sections.market.title', { country })"
    :user-salary="currentSalary"
    :market-average="averageSalary"
    :jobs-count="jobsCount"
    :currency-symbol="currencySymbol"
    :comparison="comparison"
    :show-user-salary="false">
    <template #info>
      <h4 class="font-bold text-xl lg:text-2xl md:line-clamp-1" :title="displayTitle">
        {{ displayTitle }}
      </h4>
      <span class="leading-relaxed">{{ $t('sections.market.results') }}</span>
      <ul
        v-if="sampleSize !== null"
        class="market-sample text-sm text-gray-600 flex flex-col gap-0.5">
        <li class="market-sample-size">
          {{ $t('sections.market.sample-size', sampleSize) }}
        </li>
        <li v-if="typicalRange" class="market-typical-range">
          {{ $t('sections.market.typical-range', typicalRange) }}
        </li>
        <li v-if="isWiderArea" class="market-wider-area">
          {{ $t('sections.market.wider-area') }}
        </li>
      </ul>
    </template>
    <template #verdict>
      <SectionSalaryVerdict
        v-if="currentSalary > 0"
        :market-average="averageSalary"
        :currency-symbol="currencySymbol"
        :diff="Math.abs(currentSalary - averageSalary)"
        :diff-percent="diffPercent"
        :comparison="comparison"
        :is-underpaid="isUnderpaid" />
    </template>
    <template v-if="hasData" #footer>
      <!-- Load Button State -->
      <div v-if="!showHistogram" class="flex items-center justify-center w-full">
        <AmIButton
          :loading="loading"
          :title="$t('sections.market.view-salary-distribution')"
          @click="toggleHistogram">
          {{ $t('sections.market.view-salary-distribution') }}
        </AmIButton>
      </div>

      <!-- Histogram -->
      <LazySectionMarketHistogram
        v-else
        :buckets="buckets"
        :histogram-range="histogramRange"
        :histogram-max-count="histogramMaxCount"
        :histogram-total-count="histogramTotalCount"
        :is-underpaid="isUnderpaid"
        :currency-symbol="currencySymbol"
        :average-salary="averageSalary"
        :current-salary="currentSalary"
        @close="showHistogram = false" />
    </template>
  </CardResult>
</template>

<script setup lang="ts">
import { computed, type PropType } from 'vue';
import type { HistogramBucket } from '../../../../shared/utils/types';
import { getRawDiffPercentage } from '~/helpers/utility';
import { TrendingUp } from 'lucide-vue-next';
import { getSalaryVerdict, verdictToComparison } from '~~/shared/utils/verdict';
import type { SalaryPercentiles } from '~~/shared/utils/math';
import type { LiveBasis } from '~~/server/utils/liveCascade';

const { trackDistribution } = useAnalytics();

const props = defineProps({
  buckets: {
    type: Array as PropType<HistogramBucket[]>,
    required: true
  },
  histogramRange: {
    type: Number,
    required: true
  },
  histogramMaxCount: {
    type: Number,
    required: true
  },
  histogramTotalCount: {
    type: Number,
    required: true
  },
  currencySymbol: {
    type: String,
    required: true
  },
  averageSalary: {
    type: Number,
    default: 0
  },
  jobsCount: {
    type: Number,
    default: 0
  },
  isUnderpaid: {
    type: Boolean,
    required: true
  },
  currentSalary: {
    type: Number,
    default: 0
  },
  loading: {
    type: Boolean,
    default: false
  },
  country: {
    type: String,
    required: true
  },
  location: {
    type: String,
    required: true
  },
  displayTitle: {
    type: String,
    required: true
  },
  /** The live tier's percentiles (p25–p75 is shown as the typical range), null below 5 salaries. */
  percentiles: {
    type: Object as PropType<SalaryPercentiles | null>,
    default: null
  },
  /** How many salaries the live tier comes from; null hides the sample line (older data). */
  sampleSize: {
    type: Number as PropType<number | null>,
    default: null
  },
  /** UK only: anything but 'exact' means the tier came from the region or national listings. */
  liveBasis: {
    type: String as PropType<LiveBasis | null>,
    default: null
  }
});

// Same digits on server and client, so the SSR render hydrates cleanly
const formatAmount = (value: number): string =>
  value.toLocaleString('en-GB', { maximumFractionDigits: 0 });

const typicalRange = computed(() =>
  props.percentiles
    ? {
        currency: props.currencySymbol,
        low: formatAmount(props.percentiles.p25),
        high: formatAmount(props.percentiles.p75)
      }
    : null
);

const isWiderArea = computed<boolean>(() => !!props.liveBasis && props.liveBasis !== 'exact');

const showHistogram = ref<boolean>(false);

const hasData = computed<boolean>(() => props.buckets && props.buckets.length > 0);

const diffPercent = computed(() => {
  if (props.averageSalary === 0) {
    return 0;
  }
  return getRawDiffPercentage(props.currentSalary, props.averageSalary);
});

const comparison = computed<number>(() => verdictToComparison(getSalaryVerdict(diffPercent.value)));

const toggleHistogram = (): void => {
  trackDistribution(props.displayTitle, props.country, props.location, !hasData.value);

  showHistogram.value = !showHistogram.value;
};
</script>

<style scoped></style>
