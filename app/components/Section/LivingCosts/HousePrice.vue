<template>
  <SectionLivingCostsCard
    :title="$t('living-costs.house-price.title')"
    :icon="Building2"
    test-id="house-price"
    source-anchor="house-prices"
    :source-dataset="$t('living-costs.house-price.dataset')"
    :source-period="housePrice ? formatMonth(housePrice.month) : '–'"
    :note="housePrice ? note : null">
    <template v-if="housePrice">
      <span v-if="ratio !== null" class="font-black text-2xl text-slate-900">
        {{ $t('living-costs.house-price.ratio', { ratio: formatRatio(ratio) }) }}
      </span>
      <span v-if="ratio !== null && pay" class="text-xs text-slate-500">
        {{ $t('living-costs.at-role-median', { pay: formatGbp(pay) }) }}
      </span>
      <span class="text-sm text-slate-700">
        {{ $t('living-costs.house-price.average', { amount: formatGbp(housePrice.average) }) }}
      </span>
      <span class="text-2xs text-slate-400">
        {{ $t('living-costs.area-note', { area: housePrice.name }) }}
      </span>

      <ClientOnly>
        <span
          v-if="userRatio !== null"
          class="mt-2 pt-2 border-t border-slate-100 text-sm font-bold text-primary-700"
          data-testid="living-costs-house-price-yours">
          {{ $t('living-costs.house-price.yours', { ratio: formatRatio(userRatio) }) }}
        </span>
        <!-- signed in: their own region's figure alongside (openspec jobs-and-salary-pages) -->
        <span
          v-if="typeof homeRatio === 'number' && homeName"
          class="text-xs font-bold text-slate-500"
          data-testid="living-costs-house-price-home">
          {{
            $t('living-costs.house-price.home', { ratio: formatRatio(homeRatio), area: homeName })
          }}
        </span>
      </ClientOnly>
    </template>
    <span v-else class="text-sm text-slate-500">{{ $t('living-costs.no-data') }}</span>
  </SectionLivingCostsCard>
</template>

<script setup lang="ts">
import { Building2 } from 'lucide-vue-next';
import type { UkEngineEconomics } from '~~/server/utils/engine/economics';
import { formatGbp, formatMonth } from '~/composables/useLivingCosts';

const props = defineProps<{
  economics: UkEngineEconomics;
  userRatio: number | null;
  note: string | null;
  /** Their own region's figure and its name, signed in, when it isn't this page's region. */
  homeRatio?: number | null;
  homeName?: string | null;
}>();

const housePrice = computed(() => props.economics.housePrice);
const ratio = computed(() => props.economics.atRoleMedian?.housePriceToEarnings ?? null);
const pay = computed(() => props.economics.atRoleMedian?.annualPay ?? null);

const formatRatio = (value: number): string => value.toFixed(1);
</script>
