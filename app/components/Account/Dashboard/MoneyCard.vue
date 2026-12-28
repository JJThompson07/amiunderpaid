<template>
  <!-- "How far your pay goes" (openspec money-and-place): what the saved pay is worth where they
       live, worked out on the server from official figures. Loaded on its own, so a failure never
       hides the other cards. Figures arrive exact and are rounded here for display only. -->
  <section
    class="flex flex-col gap-4 p-6 bg-white border shadow-xl md:p-8 rounded-3xl border-slate-200"
    data-testid="money-card">
    <header class="flex items-center gap-3">
      <span class="grid w-9 h-9 text-white rounded-xl place-items-center bg-secondary-600 shrink-0">
        <BanknoteIcon class="w-5 h-5" />
      </span>
      <div class="min-w-0">
        <h2 class="text-lg font-black text-slate-900">{{ $t('account.money.card.title') }}</h2>
        <p v-if="subtitle" class="text-xs text-slate-500" data-testid="money-card-where">
          {{ subtitle }}
        </p>
      </div>
    </header>

    <div v-if="failed" class="space-y-2" data-testid="money-card-error">
      <p class="text-sm font-semibold text-red-600">{{ $t('account.money.card.load-error') }}</p>
      <button
        type="button"
        class="text-sm font-bold underline text-primary-700 hover:text-primary-800"
        data-testid="money-card-retry"
        @click="load">
        {{ $t('account.money.card.retry') }}
      </button>
    </div>
    <AmILoader v-else-if="!data" />
    <div v-else-if="data.status === 'missing_place'" data-testid="money-card-no-place">
      <p class="text-sm text-slate-600">{{ $t('account.money.card.no-place-body') }}</p>
      <NuxtLink
        to="/account/settings#profile"
        class="inline-flex items-center gap-2 px-4 py-2 mt-3 text-sm font-bold text-white rounded-lg bg-primary-600 hover:bg-primary-700"
        data-testid="money-card-no-place-link">
        <MapPinIcon class="w-4 h-4" aria-hidden="true" />
        {{ $t('account.money.card.no-place-link') }}
      </NuxtLink>
      <p class="mt-2 text-xs text-slate-400">{{ $t('account.money.card.no-place-note') }}</p>
    </div>
    <div v-else-if="data.status === 'missing_salary'" data-testid="money-card-no-salary">
      <p class="text-sm text-slate-600">{{ $t('account.money.card.no-salary-body') }}</p>
      <NuxtLink
        to="/account/settings#profile"
        class="inline-flex items-center gap-2 px-4 py-2 mt-3 text-sm font-bold text-white rounded-lg bg-primary-600 hover:bg-primary-700"
        data-testid="money-card-no-salary-link">
        <BanknoteIcon class="w-4 h-4" aria-hidden="true" />
        {{ $t('account.money.card.no-salary-link') }}
      </NuxtLink>
    </div>
    <!-- living in the US while US accounts are off (openspec us-accounts-profile) -->
    <p
      v-else-if="data.status === 'coming_soon'"
      class="text-sm text-slate-600"
      data-testid="money-card-coming-soon">
      {{ $t('account.money.card.coming-soon') }}
    </p>
    <template v-else>
      <AccountMoneySummaryBanner :summary="data.summary" :country="data.country" compact />
      <dl class="grid grid-cols-2 gap-2" data-testid="money-card-figures">
        <div class="min-w-0 p-3 rounded-2xl bg-slate-50" data-testid="money-card-take-home">
          <dt class="text-xs text-slate-500">{{ $t('account.money.card.take-home') }}</dt>
          <dd class="text-xl font-black text-slate-900">
            {{ formatMoney(data.takeHome.monthly, 1, data.currency)
            }}<span class="text-xs font-bold text-slate-400">{{
              $t('account.money.card.per-month')
            }}</span>
          </dd>
        </div>
        <div class="min-w-0 p-3 rounded-2xl bg-slate-50" data-testid="money-card-rent">
          <dt class="text-xs text-slate-500">{{ $t('account.money.card.rent-share') }}</dt>
          <template v-if="data.rent">
            <dd class="text-xl font-black" :class="toneClass(data.rent.withinGuide)">
              {{ formatShare(data.rent.share) }}%
            </dd>
            <dd class="font-bold uppercase text-3xs text-slate-400">
              {{ $t('account.money.card.rent-guide') }}
            </dd>
          </template>
          <template v-else>
            <dd class="text-xl font-black text-slate-400">{{ $t('account.money.card.dash') }}</dd>
            <dd class="font-bold uppercase text-3xs text-slate-400">
              {{ $t('account.money.card.no-figure') }}
            </dd>
          </template>
        </div>
        <div class="min-w-0 p-3 rounded-2xl bg-slate-50" data-testid="money-card-house">
          <dt class="text-xs text-slate-500">
            {{ $t(`account.money.card.${data.country === 'usa' ? 'home-value' : 'house'}`) }}
          </dt>
          <!-- US home values are owners' estimates: no lender multiple (us-take-home-living) -->
          <template v-if="data.country === 'usa' && data.homeValue">
            <dd class="text-xl font-black text-slate-900">
              {{ formatRatio(data.homeValue.ratio, locale) }}×
            </dd>
            <dd class="font-bold uppercase text-3xs text-slate-400">
              {{ $t('account.money.card.home-value-note') }}
            </dd>
          </template>
          <template v-else-if="data.country === 'uk' && data.housePrice">
            <dd class="text-xl font-black" :class="toneClass(data.housePrice.withinGuide)">
              {{ formatRatio(data.housePrice.ratio, locale) }}×
            </dd>
            <dd class="font-bold uppercase text-3xs text-slate-400">
              {{ $t('account.money.card.house-guide') }}
            </dd>
          </template>
          <template v-else>
            <dd class="text-xl font-black text-slate-400">{{ $t('account.money.card.dash') }}</dd>
            <dd class="font-bold uppercase text-3xs text-slate-400">
              {{ $t('account.money.card.no-figure') }}
            </dd>
          </template>
        </div>
        <div class="min-w-0 p-3 rounded-2xl bg-slate-50" data-testid="money-card-prices">
          <dt class="text-xs text-slate-500">{{ $t('account.money.card.prices') }}</dt>
          <dd class="text-xl font-black" :class="prices.className">{{ prices.value }}</dd>
          <dd class="font-bold uppercase text-3xs text-slate-400">{{ prices.label }}</dd>
        </div>
      </dl>
    </template>

    <div
      v-if="!failed && data?.status === 'ready'"
      class="flex flex-wrap items-center mt-auto gap-x-5 gap-y-2">
      <NuxtLink
        to="/account/living"
        class="inline-flex items-center gap-1 text-sm font-bold text-primary-600 hover:text-primary-700"
        data-testid="money-card-link">
        {{ $t('account.money.card.link') }}
        <ChevronRightIcon class="w-4 h-4" />
      </NuxtLink>
      <!-- 9b: adverts for the saved job where they work -->
      <NuxtLink
        v-if="jobsRoute"
        :to="jobsRoute"
        class="inline-flex items-center gap-1 text-sm font-bold text-primary-600 hover:text-primary-700"
        data-testid="money-card-jobs">
        {{ $t('account.money.card.jobs') }}
        <ChevronRightIcon class="w-4 h-4" />
      </NuxtLink>
    </div>
  </section>
</template>

<script setup lang="ts">
import {
  Banknote as BanknoteIcon,
  ChevronRight as ChevronRightIcon,
  MapPin as MapPinIcon
} from 'lucide-vue-next';
import {
  formatMoney,
  formatRatio,
  formatShare,
  formatSignedPct,
  formatYearMonth
} from '~/helpers/moneyAndPlaceView';
import { buildConsumerJobsRoute } from '~/helpers/utility';
import { usAccountsActive } from '~~/shared/utils/usAccounts';

const { t, locale } = useI18n();
const { moneyAndPlace: data, loadMoneyAndPlace } = useMoneyAndPlace();
// the dashboard has loaded the profile; the link needs a saved job title and work region
const { profile } = useConsumerAccount();
const ready = computed(() => (data.value?.status === 'ready' ? data.value : null));
// adverts for the saved job where they work, in either country: a US job once US accounts are on
// (us-job-comparisons)
const usAccountsOn = usAccountsActive(useRuntimeConfig().public);
const jobsRoute = computed(() =>
  profile.value && (profile.value.country === 'uk' || usAccountsOn)
    ? buildConsumerJobsRoute(profile.value)
    : null
);
const failed = ref(false);

const load = async (): Promise<void> => {
  failed.value = false;
  try {
    await loadMoneyAndPlace(true);
  } catch {
    failed.value = true;
  }
};
// always fresh on the dashboard: the profile or salary may have changed since it was last loaded
onMounted(load);
// a salary saved from the nudge clears it on this page: ask again. Signing out clears it too,
// before the card goes: no reload then, or it would flash its error on the way out
const user = useCurrentUser();
watch(data, (value, previous) => {
  if (value === null && previous && user.value) {
    void load();
  }
});

const subtitle = computed(() => {
  // living in the US the figures wait for 10b, but the card still says which place it's for
  const place =
    ready.value?.place ?? (data.value?.status === 'coming_soon' ? data.value.place : null);
  if (data.value?.status === 'missing_place') {
    return t('account.money.card.where.none');
  }
  if (!place) {
    return '';
  }
  if (place.placeMode === 'both') {
    return t('account.money.card.where.both', { region: place.living.name });
  }
  return t(`account.money.card.where.${place.placeMode}`, { region: place.work.name });
});

const toneClass = (withinGuide: boolean): string =>
  withinGuide ? 'text-positive-700' : 'text-warning-800';

// the fourth tile: the real change when there is one, else a dash and why
const prices = computed(() => {
  const pay = ready.value?.payVsPrices;
  const dash = t('account.money.card.dash');
  if (pay?.status === 'ready') {
    return {
      value: formatSignedPct(pay.realChangePct, locale.value),
      label: t('account.money.card.prices-real', {
        month: formatYearMonth(pay.previous.month, locale.value)
      }),
      className: pay.verdict === 'behind' ? 'text-warning-800' : 'text-positive-700'
    };
  }
  if (pay?.status === 'no_rise') {
    return {
      value: formatSignedPct(pay.realChangePct, locale.value),
      label: t('account.money.card.prices-no-rise', {
        month: formatYearMonth(pay.sinceMonth, locale.value)
      }),
      className: pay.verdict === 'behind' ? 'text-warning-800' : 'text-slate-900'
    };
  }
  const reason: Record<string, string> = {
    needs_previous: 'prices-needs-previous',
    same_month: 'prices-same-month',
    too_old: 'prices-too-old',
    not_published_yet: 'prices-not-published',
    unavailable: 'prices-unavailable'
  };
  return {
    value: dash,
    label: t(`account.money.card.${reason[pay?.status ?? 'unavailable']}`),
    className: 'text-slate-400'
  };
});
</script>
