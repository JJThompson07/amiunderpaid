<template>
  <!-- Living costs on a US state page (openspec us-take-home-living, us-living.html screen 4):
       path-only figures at the role's typical pay, so safe in the cached HTML; the visitor's own
       ("Yours") figures render after hydration only. -->
  <section class="flex flex-col gap-3 w-full" data-testid="living-costs">
    <div class="flex flex-col gap-1 px-1">
      <h2 class="text-xl md:text-2xl text-slate-900 font-bold">
        {{ $t('living-costs.title', { area: economics.stateName }) }}
      </h2>
      <p class="text-sm text-slate-600">{{ $t('living-costs.intro') }}</p>
    </div>

    <div class="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3 md:gap-4">
      <!-- take-home under the state's taxes -->
      <SectionLivingCostsCard
        :title="$t('living-costs.take-home.title')"
        :icon="Wallet"
        test-id="take-home"
        source-anchor="us-tax-rates"
        :source-dataset="$t('living-costs.us.take-home-dataset')"
        :source-period="economics.taxYear"
        :note="payNote">
        <template v-if="atRole">
          <span class="font-black text-2xl text-slate-900">
            {{ $t('living-costs.per-month', { amount: formatUsd(atRole.takeHomeMonthly) }) }}
          </span>
          <span class="text-xs text-slate-500">
            {{ $t('living-costs.at-role-median', { pay: formatUsd(atRole.annualPay) }) }}
          </span>
        </template>
        <span v-else class="text-sm text-slate-500">{{ $t('living-costs.us.no-data') }}</span>
        <span class="text-2xs text-slate-400" data-testid="living-costs-us-assumed">
          {{ $t('living-costs.us.assumed') }}
        </span>
        <span
          v-if="economics.hasLocalIncomeTax"
          class="text-2xs text-slate-400"
          data-testid="living-costs-local-tax">
          {{ $t('living-costs.us.local-tax', { state: economics.stateName }) }}
        </span>
        <ClientOnly>
          <span
            v-if="userTakeHome"
            class="mt-2 pt-2 border-t border-slate-100 text-sm font-bold text-primary-700"
            data-testid="living-costs-take-home-yours">
            {{ $t('living-costs.take-home.yours', { salary: formatUsd(userTakeHome.gross) }) }}:
            {{ $t('living-costs.per-month', { amount: formatUsd(userTakeHome.netMonthly) }) }}
          </span>
          <span
            v-if="userTakeHome && usingSaved"
            class="text-2xs text-slate-400"
            data-testid="living-costs-us-saved">
            {{ $t('living-costs.us.saved-settings') }}
          </span>
        </ClientOnly>
      </SectionLivingCostsCard>

      <!-- rent share -->
      <SectionLivingCostsCard
        :title="$t('living-costs.rent.title')"
        :icon="Home"
        test-id="rent"
        source-anchor="census-acs"
        :source-dataset="$t('living-costs.us.census-dataset')"
        :source-period="economics.rent ? String(economics.rent.year) : '–'"
        :note="economics.rent ? payNote : null">
        <template v-if="economics.rent">
          <span v-if="atRole?.rentShareOfTakeHome" class="font-black text-2xl text-slate-900">
            {{ $t('living-costs.rent.share', { pct: formatShare(atRole.rentShareOfTakeHome) }) }}
          </span>
          <span class="text-sm text-slate-700">
            {{ $t('living-costs.us.rent-typical', { amount: formatUsd(economics.rent.average) }) }}
          </span>
          <ClientOnly>
            <span
              v-if="userRentShare !== null"
              class="mt-2 pt-2 border-t border-slate-100 text-sm font-bold text-primary-700"
              data-testid="living-costs-rent-yours">
              {{ $t('living-costs.rent.yours', { pct: formatShare(userRentShare) }) }}
            </span>
            <span
              v-if="homeName && homeRentShare !== null"
              class="text-sm text-slate-600"
              data-testid="living-costs-rent-home">
              {{
                $t('living-costs.rent.home', { pct: formatShare(homeRentShare), area: homeName })
              }}
            </span>
          </ClientOnly>
        </template>
        <span v-else class="text-sm text-slate-500">{{ $t('living-costs.us.no-data') }}</span>
      </SectionLivingCostsCard>

      <!-- home value against pay: owners' estimates, no lender multiple -->
      <SectionLivingCostsCard
        :title="$t('living-costs.us.home-title')"
        :icon="Building"
        test-id="house-price"
        source-anchor="census-acs"
        :source-dataset="$t('living-costs.us.census-dataset')"
        :source-period="economics.homeValue ? String(economics.homeValue.year) : '–'"
        :note="economics.homeValue ? $t('living-costs.us.home-note') : null">
        <template v-if="economics.homeValue">
          <span v-if="atRole?.homeValueToEarnings" class="font-black text-2xl text-slate-900">
            {{
              $t('living-costs.house-price.ratio', { ratio: atRole.homeValueToEarnings.toFixed(1) })
            }}
          </span>
          <span class="text-sm text-slate-700">
            {{
              $t('living-costs.us.home-typical', { amount: formatUsd(economics.homeValue.average) })
            }}
          </span>
          <ClientOnly>
            <span
              v-if="userHomeValueToEarnings !== null"
              class="mt-2 pt-2 border-t border-slate-100 text-sm font-bold text-primary-700"
              data-testid="living-costs-house-price-yours">
              {{
                $t('living-costs.house-price.yours', { ratio: userHomeValueToEarnings.toFixed(1) })
              }}
            </span>
            <span
              v-if="homeName && homeHomeValueToEarnings !== null"
              class="text-sm text-slate-600"
              data-testid="living-costs-house-price-home">
              {{
                $t('living-costs.house-price.home', {
                  ratio: homeHomeValueToEarnings.toFixed(1),
                  area: homeName
                })
              }}
            </span>
          </ClientOnly>
        </template>
        <span v-else class="text-sm text-slate-500">{{ $t('living-costs.us.no-data') }}</span>
      </SectionLivingCostsCard>

      <!-- the division's CPI against the role's BLS pay change -->
      <SectionLivingCostsCard
        :title="$t('living-costs.inflation.title')"
        :icon="TrendingUp"
        test-id="inflation"
        source-anchor="bls-cpi"
        :source-dataset="$t('living-costs.us.cpi-dataset')"
        :source-period="inflationPeriod">
        <template v-if="economics.cpi">
          <div class="flex items-baseline justify-between gap-2">
            <span class="text-xs text-slate-500">
              {{ $t('living-costs.us.prices', { division: economics.cpi.divisionName }) }}
            </span>
            <span class="font-black text-xl text-slate-900">
              {{ signed(economics.cpi.annualChangePct) }}
            </span>
          </div>
          <div v-if="economics.payYear" class="flex items-baseline justify-between gap-2">
            <span class="text-xs text-slate-500">
              {{
                $t('living-costs.inflation.pay', {
                  from: economics.payYear - 1,
                  to: economics.payYear
                })
              }}
            </span>
            <span class="font-black text-xl text-slate-900">
              {{ signed(economics.payChangeYoY) }}
            </span>
          </div>
          <span class="text-sm font-medium" :class="VERDICT_CLASS[comparison]">
            {{ $t(`living-costs.inflation.${comparison}`) }}
          </span>
        </template>
        <span v-else class="text-sm text-slate-500">{{ $t('living-costs.us.no-data') }}</span>
      </SectionLivingCostsCard>
    </div>

    <div class="px-1">
      <p class="text-xs text-slate-500" data-testid="living-costs-sources">
        {{ $t('living-costs.us.sources') }}
      </p>
      <!-- every figure here is worked out from statistics (Josh, 27 Dec 2026), UK and US -->
      <p class="mt-1 text-xs font-bold text-slate-600" data-testid="living-costs-best-estimate">
        {{ $t('living-costs.best-estimate') }}
      </p>
    </div>
  </section>
</template>

<script setup lang="ts">
import { Building, Home, TrendingUp, Wallet } from 'lucide-vue-next';
import type { UsEngineEconomics } from '~~/server/utils/engine/economics';
import {
  comparePayToPrices,
  formatMonth,
  formatShare,
  type PayVsPrices
} from '~/composables/useLivingCosts';
import type { SavedUsTakeHomeSettings } from '~/composables/useUsLivingCosts';

const props = defineProps<{
  economics: UsEngineEconomics;
  userSalary: number;
  /** Signed in and living in the US, after hydration: their filing status and 401(k). */
  savedSettings?: SavedUsTakeHomeSettings | null;
}>();

const { t } = useI18n();

const {
  usingSaved,
  userTakeHome,
  userRentShare,
  userHomeValueToEarnings,
  homeName,
  homeRentShare,
  homeHomeValueToEarnings
} = useUsLivingCosts(
  toRef(props, 'economics'),
  toRef(props, 'userSalary'),
  toRef(props, 'savedSettings')
);

const atRole = computed(() => props.economics.atRoleMedian);

// Fixed en-US formatting: the page is cached and served on both sites, so the server and client
// must write it the same way
const formatUsd = (value: number): string => `$${Math.round(value).toLocaleString('en-US')}`;

// a figure for the whole US says so, since the ratios then aren't for this state
const payNote = computed<string | null>(() =>
  atRole.value?.basis === 'national' ? t('living-costs.us.national-pay') : null
);

const signed = (pct: number | null): string =>
  pct === null
    ? '–'
    : t('living-costs.inflation.change', { sign: pct > 0 ? '+' : '', pct: `${pct}%` });

const inflationPeriod = computed(() => {
  const parts = [
    props.economics.cpi ? formatMonth(props.economics.cpi.month) : null,
    props.economics.payYear
  ].filter((part) => part !== null);
  return parts.length ? parts.join('; ') : '–';
});

const comparison = computed(() =>
  comparePayToPrices(props.economics.payChangeYoY, props.economics.cpi?.annualChangePct)
);
const VERDICT_CLASS: Record<PayVsPrices, string> = {
  'pay-ahead': 'text-emerald-700',
  'in-line': 'text-slate-700',
  'prices-ahead': 'text-amber-700',
  'no-comparison': 'text-slate-500'
};
</script>
