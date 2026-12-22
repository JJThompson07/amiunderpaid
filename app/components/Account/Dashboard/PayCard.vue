<template>
  <!-- The dashboard's "Your pay" (openspec dashboard): the saved salary against official figures
       for the saved job group and area, worked out on the server. Official figures only; the full
       pay check keeps live adverts. Loaded on its own, so a failure never hides the other cards. -->
  <section
    class="flex flex-col p-6 bg-white border shadow-xl md:p-8 rounded-3xl border-slate-200"
    data-testid="pay-card">
    <h2 class="flex items-center gap-3 text-lg font-black text-slate-900">
      <span class="grid w-9 h-9 rounded-xl place-items-center bg-warning-100 text-warning-800">
        <BanknoteIcon class="w-5 h-5" />
      </span>
      {{ $t('account.consumer.home.pay-card.title') }}
    </h2>

    <div v-if="failed" class="mt-3 space-y-2" data-testid="pay-card-error">
      <p class="text-sm font-semibold text-red-600">
        {{ $t('account.consumer.home.pay-card.load-error') }}
      </p>
      <button
        type="button"
        class="text-sm font-bold underline text-primary-700 hover:text-primary-800"
        data-testid="pay-card-retry"
        @click="load">
        {{ $t('account.consumer.home.pay-card.retry') }}
      </button>
    </div>
    <AmILoader v-else-if="!pay" />
    <div v-else-if="pay.status !== 'ready'" class="mt-3 space-y-3" data-testid="pay-card-missing">
      <p class="text-sm text-slate-600">
        {{
          pay.status === 'missing_salary'
            ? $t('account.consumer.home.pay-card.missing-salary')
            : $t('account.consumer.home.pay-card.missing-job-group')
        }}
      </p>
      <NuxtLink
        to="/account/settings#profile"
        class="inline-flex items-center gap-1 text-sm font-bold text-primary-600 hover:text-primary-700">
        {{ $t('account.consumer.home.pay-card.complete-link') }}
        <ChevronRightIcon class="w-4 h-4" />
      </NuxtLink>
    </div>
    <template v-else>
      <p class="mt-4 text-3xl font-black text-slate-900" data-testid="pay-card-salary">
        {{ formatPounds(pay.salary) }}
      </p>
      <p
        class="inline-flex items-center gap-1 mt-1 text-sm font-bold"
        :class="pay.difference < 0 ? 'text-warning-800' : 'text-positive-700'"
        data-testid="pay-card-difference">
        <component :is="differenceIcon" class="w-4 h-4" aria-hidden="true" />
        {{ differenceText }}
      </p>
      <p class="mt-1 text-xs text-slate-500" data-testid="pay-card-context">
        {{
          national
            ? $t('account.consumer.home.pay-card.context-national', { role: pay.jobGroupName })
            : $t('account.consumer.home.pay-card.context', {
                role: pay.jobGroupName,
                area: pay.areaName
              })
        }}
      </p>
      <p
        v-if="national"
        class="flex items-start gap-1.5 mt-2 text-xs text-slate-600"
        data-testid="pay-card-fallback">
        <span
          class="px-2 py-0.5 font-bold rounded-full bg-secondary-100 text-secondary-700 shrink-0">
          {{ $t('account.consumer.home.pay-card.national-badge') }}
        </span>
        <span v-if="pay.accountLocation" class="pt-0.5">
          {{ $t('account.consumer.home.pay-card.national-note', { area: pay.accountLocation }) }}
        </span>
      </p>

      <!-- lower quarter to upper quarter, typical pay in the middle -->
      <div v-if="barPosition !== null" class="mt-5" data-testid="pay-card-bar">
        <div
          class="relative h-2.5 rounded-full bg-linear-to-r from-warning-200 via-primary-200 to-positive-100">
          <span
            aria-hidden="true"
            class="absolute top-1/2 left-1/2 w-0.5 h-4 -translate-x-1/2 -translate-y-1/2 bg-slate-400" />
          <span
            aria-hidden="true"
            class="absolute w-4 h-4 -translate-x-1/2 -translate-y-1/2 border-2 border-white rounded-full shadow top-1/2 bg-primary-700"
            :style="{ left: `${barPosition}%` }" />
        </div>
        <div class="flex justify-between mt-2 text-xs text-slate-500">
          <span>{{ formatPounds(pay.lowerQuarter) }}</span>
          <span class="font-bold text-slate-700">{{ typicalText }}</span>
          <span>{{ formatPounds(pay.upperQuarter) }}</span>
        </div>
      </div>
      <p v-else class="mt-5 text-xs font-bold text-slate-700">{{ typicalText }}</p>

      <p
        class="flex items-center gap-1.5 mt-4 text-xs text-slate-500"
        data-testid="pay-card-source">
        <InfoIcon class="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
        {{
          pay.dataYear
            ? $t('account.consumer.home.pay-card.source', { year: pay.dataYear })
            : $t('account.consumer.home.pay-card.source-no-year')
        }}
      </p>
    </template>

    <NuxtLink
      v-if="!failed && checkPayRoute && pay?.status === 'ready'"
      :to="checkPayRoute"
      class="inline-flex items-center gap-1 pt-4 mt-auto text-sm font-bold text-primary-600 hover:text-primary-700"
      data-testid="pay-card-link">
      {{ $t('account.consumer.home.pay-card.link') }}
      <ChevronRightIcon class="w-4 h-4" />
    </NuxtLink>
  </section>
</template>

<script setup lang="ts">
import {
  Banknote as BanknoteIcon,
  ChevronRight as ChevronRightIcon,
  Info as InfoIcon,
  Minus as MinusIcon,
  TrendingDown as TrendingDownIcon,
  TrendingUp as TrendingUpIcon
} from 'lucide-vue-next';
import type { PropType } from 'vue';
import { type ConsumerSalaryRoute, formatPounds } from '~/helpers/utility';
import { payBarPosition } from '~~/shared/utils/consumerPay';

defineProps({
  checkPayRoute: { type: Object as PropType<ConsumerSalaryRoute | null>, default: null }
});

const { t } = useI18n();
const { pay, loadPay } = useConsumerPay();
const failed = ref(false);

const load = async (): Promise<void> => {
  failed.value = false;
  try {
    await loadPay(true);
  } catch {
    failed.value = true;
  }
};
// always fresh on the dashboard: the profile may have changed since it was last loaded
onMounted(load);
// a salary saved from the nudge clears the summary on this page: ask again
// (openspec dashboard-history)
watch(pay, (value, previous) => {
  if (value === null && previous) {
    void load();
  }
});

const ready = computed(() => (pay.value?.status === 'ready' ? pay.value : null));
const national = computed(() => ready.value?.basis === 'national');

const differenceIcon = computed(() =>
  !ready.value || ready.value.difference === 0
    ? MinusIcon
    : ready.value.difference > 0
      ? TrendingUpIcon
      : TrendingDownIcon
);
const differenceText = computed(() => {
  const difference = ready.value?.difference ?? 0;
  if (difference === 0) {
    return t('account.consumer.home.pay-card.in-line');
  }
  return t(
    difference > 0
      ? 'account.consumer.home.pay-card.above'
      : 'account.consumer.home.pay-card.below',
    { amount: formatPounds(Math.abs(difference)) }
  );
});
const typicalText = computed(() =>
  t('account.consumer.home.pay-card.typical', {
    amount: formatPounds(ready.value?.typicalPay ?? 0)
  })
);
const barPosition = computed(() =>
  ready.value
    ? payBarPosition(
        ready.value.salary,
        ready.value.lowerQuarter,
        ready.value.typicalPay,
        ready.value.upperQuarter
      )
    : null
);
</script>
