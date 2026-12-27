<template>
  <SectionLivingCostsCard
    :title="$t('living-costs.rent.title')"
    :icon="Home"
    test-id="rent"
    source-anchor="private-rents"
    :source-dataset="$t('living-costs.rent.dataset')"
    :source-period="rent ? formatMonth(rent.month) : '–'"
    :note="rent ? note : null">
    <template v-if="rent">
      <span v-if="share !== null" class="font-black text-2xl text-slate-900">
        {{ $t('living-costs.rent.share', { pct: formatShare(share) }) }}
      </span>
      <span v-if="share !== null && pay" class="text-xs text-slate-500">
        {{ $t('living-costs.at-role-median', { pay: formatGbp(pay) }) }}
      </span>
      <span class="text-sm text-slate-700">
        {{ $t('living-costs.rent.average', { amount: formatGbp(rent.average) }) }}
      </span>
      <span class="text-2xs text-slate-400">
        {{ $t('living-costs.area-note', { area: rent.name }) }}
      </span>

      <ClientOnly>
        <span
          v-if="userShare !== null"
          class="mt-2 pt-2 border-t border-slate-100 text-sm font-bold text-primary-700"
          data-testid="living-costs-rent-yours">
          {{ $t('living-costs.rent.yours', { pct: formatShare(userShare) }) }}
        </span>
        <!-- signed in: their own region's figure alongside (openspec jobs-and-salary-pages) -->
        <span
          v-if="typeof homeShare === 'number' && homeName"
          class="text-xs font-bold text-slate-500"
          data-testid="living-costs-rent-home">
          {{ $t('living-costs.rent.home', { pct: formatShare(homeShare), area: homeName }) }}
        </span>
      </ClientOnly>
    </template>
    <span v-else class="text-sm text-slate-500">{{ $t('living-costs.no-data') }}</span>
  </SectionLivingCostsCard>
</template>

<script setup lang="ts">
import { Home } from 'lucide-vue-next';
import type { UkEngineEconomics } from '~~/server/utils/engine/economics';
import { formatGbp, formatMonth, formatShare } from '~/composables/useLivingCosts';

const props = defineProps<{
  economics: UkEngineEconomics;
  userShare: number | null;
  note: string | null;
  /** Their own region's figure and its name, signed in, when it isn't this page's region. */
  homeShare?: number | null;
  homeName?: string | null;
}>();

const rent = computed(() => props.economics.rent);
const share = computed(() => props.economics.atRoleMedian?.rentShareOfTakeHome ?? null);
const pay = computed(() => props.economics.atRoleMedian?.annualPay ?? null);
</script>
