<template>
  <!-- "Compared with you" (openspec jobs-and-salary-pages, living.html screen 4): signed in with a
       saved salary only, and rendered after hydration, so nothing personal is in the server HTML -->
  <section class="flex flex-col gap-4" data-testid="jobs-compared">
    <div
      class="relative p-5 overflow-hidden text-white rounded-3xl bg-linear-to-br from-primary-700 via-primary-600 to-secondary-600 md:p-6">
      <div class="absolute w-48 h-48 rounded-full -right-10 -top-10 bg-white/10" />
      <div class="relative flex flex-wrap items-start justify-between gap-3">
        <div class="min-w-0">
          <p class="text-xs font-bold uppercase text-primary-100">
            {{ $t('sections.jobs.compared.heading') }}
          </p>
          <p class="mt-1 text-sm text-primary-50" data-testid="jobs-compared-with">
            {{ comparedWith }}
          </p>
          <p v-if="rateText" class="mt-1 text-xs text-primary-100" data-testid="jobs-compared-rate">
            {{ rateText }}
          </p>
        </div>
        <NuxtLink
          to="/account/settings#profile"
          class="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-bold rounded-full bg-white/15 hover:bg-white/25">
          <PencilIcon class="w-3.5 h-3.5" />{{ $t('sections.jobs.compared.change') }}
        </NuxtLink>
      </div>
      <dl class="relative grid grid-cols-1 gap-2 mt-5 md:grid-cols-3">
        <div class="min-w-0 p-3 rounded-2xl bg-white/15">
          <dt class="text-xs text-primary-50">{{ $t('sections.jobs.compared.pays-more') }}</dt>
          <dd class="text-2xl font-black" data-testid="jobs-compared-pays-more">
            {{ summary.paysMoreCount }}
            <span class="text-sm font-bold text-primary-100">{{
              $t('sections.jobs.compared.of-adverts', { total: summary.total })
            }}</span>
          </dd>
        </div>
        <div class="min-w-0 p-3 rounded-2xl bg-white/15">
          <dt class="text-xs text-primary-50">{{ $t('sections.jobs.compared.biggest-rise') }}</dt>
          <dd class="text-2xl font-black" data-testid="jobs-compared-biggest-rise">
            <template v-if="summary.biggestPayRise !== null">
              {{ formatSignedCurrency(summary.biggestPayRise, baseline.currency) }}
              <span class="text-sm font-bold text-primary-100">{{
                $t('card.role.compare.per-year')
              }}</span>
            </template>
            <template v-else>–</template>
          </dd>
        </div>
        <div class="min-w-0 p-3 bg-white rounded-2xl text-slate-900">
          <dt class="text-xs text-slate-500">{{ $t('sections.jobs.compared.after-rent') }}</dt>
          <dd
            class="text-2xl font-black"
            :class="best ? 'text-positive-700' : 'text-slate-400'"
            data-testid="jobs-compared-after-rent">
            <template v-if="best">
              {{ formatSignedCurrency(best.amount, baseline.currency) }}
              <span class="text-sm font-bold text-slate-400">{{
                $t('card.role.compare.per-month')
              }}</span>
            </template>
            <template v-else>–</template>
          </dd>
          <dd v-if="best" class="text-xs font-bold truncate text-slate-500">
            {{ best.label }}
          </dd>
        </div>
      </dl>
    </div>

    <div class="flex flex-wrap items-center gap-2 text-xs font-bold">
      <span class="text-slate-500">{{ $t('sections.jobs.compared.show') }}</span>
      <button
        v-for="option in filters"
        :key="option.value"
        type="button"
        class="inline-flex items-center gap-1 px-3 py-1.5 rounded-full transition-colors"
        :class="
          filter === option.value
            ? 'bg-slate-900 text-white'
            : 'bg-white text-slate-700 shadow-sm hover:bg-slate-100'
        "
        :aria-pressed="filter === option.value"
        :data-testid="`jobs-filter-${option.value}`"
        @click="emit('update:filter', option.value)">
        <component :is="option.icon" v-if="option.icon" class="w-3.5 h-3.5" :class="option.tone" />
        {{ option.label }}
      </button>
      <label class="flex items-center gap-2 ml-auto text-slate-500">
        {{ $t('sections.jobs.compared.sort') }}
        <select
          :value="sortMode"
          class="min-w-0 px-2 py-1.5 bg-white rounded-lg shadow-sm text-slate-800"
          data-testid="jobs-compared-sort"
          @change="onSort">
          <option v-for="mode in SIGNED_IN_JOB_SORTS" :key="mode" :value="mode">
            {{ $t(`sections.jobs.compared.sorts.${mode}`) }}
          </option>
        </select>
      </label>
    </div>
  </section>
</template>

<script setup lang="ts">
import type { Component, PropType } from 'vue';
import {
  Compass as CompassIcon,
  MapPin as MapPinIcon,
  Pencil as PencilIcon,
  TrendingUp as TrendingUpIcon
} from 'lucide-vue-next';
import { advertRateLine, formatSignedCurrency } from '~/helpers/jobComparisonView';
import { formatCurrency } from '~/helpers/utility';
import type { JobComparisonBaseline } from '~/composables/useJobComparisons';
import {
  isSignedInJobSortMode,
  type JobComparisonSummary,
  SIGNED_IN_JOB_SORTS,
  type SignedInJobFilter,
  type SignedInJobSortMode
} from '~~/shared/utils/jobComparison';
import type { JobListing } from '~~/shared/utils/market-data';

const props = defineProps({
  summary: {
    type: Object as PropType<JobComparisonSummary<JobListing>>,
    required: true
  },
  baseline: {
    type: Object as PropType<JobComparisonBaseline>,
    required: true
  },
  filter: {
    type: String as PropType<SignedInJobFilter>,
    required: true
  },
  sortMode: {
    type: String as PropType<SignedInJobSortMode>,
    required: true
  }
});

const emit = defineEmits<{
  'update:filter': [value: SignedInJobFilter];
  'update:sortMode': [value: SignedInJobSortMode];
}>();

const { locale, t } = useI18n();

const comparedWith = computed(() => {
  const salary = formatCurrency(props.baseline.salary, props.baseline.currency);
  return props.baseline.livingRegion
    ? t('sections.jobs.compared.with-both', {
        salary,
        work: props.baseline.workRegion,
        living: props.baseline.livingRegion
      })
    : t('sections.jobs.compared.with', { salary, work: props.baseline.workRegion });
});

// adverts in the other country's currency were converted at today's ECB rate
const rateText = computed(() =>
  props.baseline.rate
    ? advertRateLine(
        props.baseline.rate,
        props.baseline.advertCurrency,
        props.baseline.currency,
        t,
        locale.value
      )
    : ''
);

const best = computed(() => {
  const top = props.summary.mostAfterRent;
  if (!top || top.comparison.afterRentDiffMonthly === null) {
    return null;
  }
  return {
    amount: top.comparison.afterRentDiffMonthly,
    label: [top.listing.title, top.listing.location?.display_name].filter(Boolean).join(' · ')
  };
});

type FilterOption = {
  value: SignedInJobFilter;
  label: string;
  icon?: Component;
  tone?: string;
};

const filters = computed<FilterOption[]>(() => {
  const counts = props.summary.filterCounts;
  return [
    { value: 'all', label: t('sections.jobs.compared.filters.all', { count: counts.all }) },
    {
      value: 'pays_more',
      label: t('sections.jobs.compared.filters.pays_more', { count: counts.pays_more }),
      icon: TrendingUpIcon,
      tone: 'text-positive-600'
    },
    {
      value: 'no_move',
      label: t('sections.jobs.compared.filters.no_move', { count: counts.no_move }),
      icon: MapPinIcon,
      tone: 'text-secondary-600'
    },
    {
      value: 'worth_move',
      label: t('sections.jobs.compared.filters.worth_move', { count: counts.worth_move }),
      icon: CompassIcon,
      tone: 'text-warning-500'
    }
  ];
});

const onSort = (event: Event): void => {
  const value = (event.target as HTMLSelectElement).value;
  if (isSignedInJobSortMode(value)) {
    emit('update:sortMode', value);
  }
};
</script>
