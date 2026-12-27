<template>
  <!-- "How far your pay goes" for someone living in the US (openspec us-take-home-living,
       us-living.html screen 1): take-home under the state's taxes, Census rent and home value,
       and pay against the division's CPI. Figures arrive exact and are rounded here. -->
  <div class="grid gap-4 min-[900px]:grid-cols-2">
    <!-- take-home -->
    <article class="min-w-0 p-5 bg-white shadow-sm rounded-3xl" data-testid="living-take-home">
      <h2 class="flex items-center gap-2 font-black text-slate-900">
        <BanknoteIcon class="w-5 h-5 text-secondary-600" aria-hidden="true" />
        {{ $t('account.living.take-home.title') }}
      </h2>
      <p class="mt-2 text-3xl font-black text-slate-900" data-testid="living-take-home-value">
        {{ money(ready.takeHome.monthly) }}
        <span class="text-sm font-bold text-slate-400">
          {{ $t('account.living.take-home.a-month') }}
        </span>
      </p>
      <p class="mt-1 text-xs text-slate-500" data-testid="living-take-home-detail">
        {{ takeHomeDetail }}
        <!-- the form starts from the saved profile, so it opens only once that has loaded -->
        <button
          v-if="!editing && editable"
          type="button"
          class="font-bold text-primary-700 hover:text-primary-800"
          data-testid="living-take-home-edit"
          @click="emit('edit')">
          {{ $t('account.living.take-home.edit') }}
        </button>
      </p>
      <p class="mt-1 text-xs text-slate-400" data-testid="living-tax-year">
        {{ $t('account.living.us.tax-year', { year: ready.takeHome.taxYear }) }}
      </p>
      <div v-if="editing && editable" class="p-4 mt-3 border rounded-2xl border-slate-200">
        <AccountUsTakeHomeForm cancellable @saved="emit('saved')" @cancel="emit('cancel')" />
      </div>
      <div
        v-if="typicalTakeHome"
        class="p-3 mt-3 text-sm rounded-xl bg-slate-50"
        data-testid="living-take-home-typical">
        {{ typicalTakeHome }}
      </div>
      <p
        v-if="ready.takeHome.taxes401k && ready.takeHome.retirement401kPct > 0"
        class="mt-2 text-xs text-slate-400"
        data-testid="living-401k-taxed-note">
        {{
          $t('account.consumer.settings.us-take-home.retirement-taxed-note', {
            state: ready.takeHome.stateName
          })
        }}
      </p>
      <p
        v-if="ready.takeHome.hasLocalIncomeTax"
        class="mt-2 text-xs text-slate-400"
        data-testid="living-local-tax-note">
        {{ $t('account.living.us.local-tax', { state: ready.takeHome.stateName }) }}
      </p>
    </article>

    <!-- rent -->
    <article class="min-w-0 p-5 bg-white shadow-sm rounded-3xl" data-testid="living-rent">
      <h2 class="flex items-center gap-2 font-black text-slate-900">
        <MapPinIcon class="w-5 h-5 text-secondary-600" aria-hidden="true" />
        {{ $t('account.living.rent.title') }}
      </h2>
      <template v-if="ready.rent">
        <p class="mt-2 text-3xl font-black" :class="toneClass(ready.rent.withinGuide)">
          {{ formatShare(ready.rent.share) }}%
          <span class="text-sm font-bold text-slate-400">
            {{ $t('account.living.rent.of-take-home') }}
          </span>
        </p>
        <div class="relative h-3 mt-3 rounded-full bg-slate-100" aria-hidden="true">
          <div
            class="h-full rounded-full"
            :class="ready.rent.withinGuide ? 'bg-positive-500' : 'bg-warning-500'"
            :style="{ width: `${rentBar}%` }" />
          <span class="absolute -top-1 h-5 w-0.5 bg-slate-700" style="left: 30%" />
        </div>
        <div class="relative h-4 mt-1 font-bold uppercase text-3xs text-slate-400">
          <span class="absolute left-0">{{ $t('account.living.rent.scale-start') }}</span>
          <span class="absolute -translate-x-1/2" style="left: 30%">
            {{ $t('account.living.rent.guide-marker') }}
          </span>
          <span class="absolute right-0">{{ $t('account.living.rent.scale-end') }}</span>
        </div>
        <p class="mt-2 text-xs text-slate-500" data-testid="living-rent-source">
          {{
            $t('account.living.us.rent-source', {
              state: ready.takeHome.stateName,
              amount: money(ready.rent.average),
              year: ready.rent.year
            })
          }}
        </p>
        <div class="p-3 mt-3 text-sm rounded-xl bg-slate-50" data-testid="living-rent-left">
          {{
            // decided on the dollars shown: rent a few cents over take-home leaves "$0"
            displayPounds(ready.rent.leftAfterRent) >= 0
              ? $t('account.living.rent.left', { amount: money(ready.rent.leftAfterRent) })
              : $t('account.living.rent.over-take-home', {
                  amount: money(-ready.rent.leftAfterRent)
                })
          }}
          <template v-if="ready.rent.atTypicalShare !== null">
            {{ $t('account.living.rent.typical', { pct: formatShare(ready.rent.atTypicalShare) }) }}
          </template>
        </div>
      </template>
      <p v-else class="mt-3 text-sm text-slate-600" data-testid="living-rent-none">
        {{
          ready.takeHome.monthly > 0
            ? $t('account.living.us.no-figure')
            : $t('account.living.rent.no-take-home')
        }}
      </p>
    </article>

    <!-- home values: owners' estimates, so no lender line -->
    <article class="min-w-0 p-5 bg-white shadow-sm rounded-3xl" data-testid="living-house">
      <h2 class="flex items-center gap-2 font-black text-slate-900">
        <HomeIcon class="w-5 h-5 text-secondary-600" aria-hidden="true" />
        {{ $t('account.living.us.home-title') }}
      </h2>
      <template v-if="ready.homeValue">
        <p class="mt-2 text-3xl font-black text-slate-900">
          {{ formatRatio(ready.homeValue.ratio, locale) }}×
          <span class="text-sm font-bold text-slate-400">
            {{ $t('account.living.house.your-salary') }}
          </span>
        </p>
        <p class="mt-1 text-xs text-slate-500" data-testid="living-house-source">
          {{
            $t('account.living.us.home-source', {
              state: ready.takeHome.stateName,
              amount: money(ready.homeValue.average, 1000),
              year: ready.homeValue.year
            })
          }}
        </p>
        <div
          v-if="ready.homeValue.atTypicalRatio !== null"
          class="p-3 mt-3 text-sm rounded-xl bg-slate-50"
          data-testid="living-house-typical">
          {{
            $t('account.living.house.typical', {
              ratio: formatRatio(ready.homeValue.atTypicalRatio, locale)
            })
          }}
        </div>
        <p class="mt-2 text-xs text-slate-400" data-testid="living-house-no-lender">
          {{ $t('account.living.us.no-lender') }}
        </p>
      </template>
      <p v-else class="mt-3 text-sm text-slate-600" data-testid="living-house-none">
        {{ $t('account.living.us.no-figure') }}
      </p>
    </article>

    <AccountMoneyPricesCard
      :pay="ready.payVsPrices"
      :latest-month="latestMonth"
      currency="USD"
      :cpi-scope="ready.cpiScope" />
  </div>
</template>

<script setup lang="ts">
import { Banknote as BanknoteIcon, Home as HomeIcon, MapPin as MapPinIcon } from 'lucide-vue-next';
import type { PropType } from 'vue';
import { displayPounds, type UsMoneyAndPlaceReady } from '~~/shared/utils/moneyAndPlace';
import {
  formatMoney,
  formatPensionPct,
  formatRatio,
  formatShare
} from '~/helpers/moneyAndPlaceView';

const props = defineProps({
  ready: { type: Object as PropType<UsMoneyAndPlaceReady>, required: true },
  latestMonth: { type: String as PropType<string | null>, default: null },
  /** The inline take-home form is open. */
  editing: { type: Boolean, default: false },
  /** The saved profile has loaded, so the form can start from it. */
  editable: { type: Boolean, default: false }
});
const emit = defineEmits<{ (e: 'edit' | 'saved' | 'cancel'): void }>();

const { t, locale } = useI18n();

const money = (value: number, step = 1): string => formatMoney(value, step, 'USD');
const toneClass = (withinGuide: boolean): string =>
  withinGuide ? 'text-positive-700' : 'text-warning-800';
const rentBar = computed(() => Math.min(100, Math.max(0, (props.ready.rent?.share ?? 0) * 100)));

// "After federal and California income tax, Social Security, Medicare, California SDI and a 5%
// 401(k). Filing as single." Each part only when it applies.
const takeHomeDetail = computed(() => {
  const takeHome = props.ready.takeHome;
  const parts = [
    takeHome.hasStateIncomeTax
      ? t('account.living.us.income-tax', { state: takeHome.stateName })
      : t('account.living.us.federal-income-tax'),
    t('account.living.us.social-security'),
    t('account.living.us.medicare'),
    ...takeHome.payrollTaxes.map((id) => t(`account.living.us.payroll-taxes.${id}`)),
    ...(takeHome.retirement401kPct > 0
      ? [
          t('account.living.us.retirement', {
            pct: formatPensionPct(takeHome.retirement401kPct, locale.value)
          })
        ]
      : [])
  ];
  const list = new Intl.ListFormat(locale.value, { type: 'conjunction' }).format(parts);
  return [
    t('account.living.us.after', { list }),
    takeHome.assumedDefaults
      ? t('account.living.us.assumed')
      : t(`account.living.us.filing.${takeHome.filingStatus}`)
  ].join(' ');
});

const typicalTakeHome = computed(() => {
  const { typicalPay, takeHome, place } = props.ready;
  const atTypical = takeHome.atTypicalMonthly;
  if (!typicalPay || atTypical === null) {
    return '';
  }
  const difference = atTypical - takeHome.monthly;
  const params = {
    where: typicalPay.national
      ? t('account.living.across-us')
      : t('account.living.in-region', { region: place.work.name }),
    typical: money(typicalPay.annualPay),
    amount: money(atTypical),
    difference: money(Math.abs(difference))
  };
  // the words follow the difference as shown: a few cents either way reads as the same
  const shown = displayPounds(Math.abs(difference));
  return t(
    `account.living.take-home.typical.${shown === 0 ? 'same' : difference > 0 ? 'more' : 'less'}`,
    params
  );
});
</script>
