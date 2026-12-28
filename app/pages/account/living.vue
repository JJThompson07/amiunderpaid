<template>
  <AccountPageShell>
    <NuxtLink
      to="/account"
      class="inline-flex items-center gap-1 text-sm font-bold text-primary-600 hover:text-primary-700"
      data-testid="living-back">
      <ArrowLeftIcon class="w-4 h-4" />
      {{ $t('account.living.back') }}
    </NuxtLink>
    <div class="min-w-0">
      <h1 class="text-3xl font-black tracking-tight text-slate-900">
        {{ $t('account.living.title') }}
      </h1>
      <p v-if="shown" class="mt-1 text-sm text-slate-600" data-testid="living-subtitle">
        {{ subtitle }} ·
        <NuxtLink
          to="/account/settings#profile"
          class="font-bold text-primary-700 hover:text-primary-800"
          data-testid="living-change">
          {{ $t('account.living.change') }}
        </NuxtLink>
      </p>
    </div>

    <div v-if="failed" class="space-y-2" data-testid="living-error">
      <p class="text-sm font-semibold text-red-600">{{ $t('account.living.load-error') }}</p>
      <button
        type="button"
        class="text-sm font-bold underline text-primary-700 hover:text-primary-800"
        data-testid="living-retry"
        @click="load">
        {{ $t('account.living.retry') }}
      </button>
    </div>
    <AmILoader v-else-if="!data" />
    <!-- living in the US while US accounts are off (openspec us-accounts-profile) -->
    <div
      v-else-if="data.status === 'coming_soon'"
      class="p-6 bg-white shadow-sm rounded-3xl"
      data-testid="living-coming-soon">
      <p class="text-sm text-slate-600">{{ $t('account.money.card.coming-soon') }}</p>
      <NuxtLink
        to="/account"
        class="inline-flex items-center gap-2 px-4 py-2 mt-3 text-sm font-bold text-white rounded-lg bg-primary-600 hover:bg-primary-700"
        data-testid="living-coming-soon-link">
        {{ $t('account.money.card.coming-soon-link') }}
      </NuxtLink>
    </div>
    <div
      v-else-if="data.status !== 'ready'"
      class="p-6 bg-white shadow-sm rounded-3xl"
      data-testid="living-missing">
      <p class="text-sm text-slate-600">
        {{
          data.status === 'missing_place'
            ? $t('account.money.card.no-place-body')
            : $t('account.money.card.no-salary-body')
        }}
      </p>
      <NuxtLink
        to="/account/settings#profile"
        class="inline-flex items-center gap-2 px-4 py-2 mt-3 text-sm font-bold text-white rounded-lg bg-primary-600 hover:bg-primary-700">
        {{
          data.status === 'missing_place'
            ? $t('account.money.card.no-place-link')
            : $t('account.money.card.no-salary-link')
        }}
      </NuxtLink>
    </div>

    <template v-else-if="shown">
      <AccountMoneySummaryBanner :summary="shown.summary" :country="shown.country" />

      <!-- living in the US (openspec us-take-home-living) -->
      <AccountMoneyUsCards
        v-if="usReady"
        :ready="usReady"
        :latest-month="latestMonth"
        :editing="editing"
        :editable="Boolean(profile)"
        @edit="editing = true"
        @saved="editing = false"
        @cancel="editing = false" />

      <div v-else-if="ready" class="grid gap-4 min-[900px]:grid-cols-2">
        <!-- take-home -->
        <article class="min-w-0 p-5 bg-white shadow-sm rounded-3xl" data-testid="living-take-home">
          <h2 class="flex items-center gap-2 font-black text-slate-900">
            <BanknoteIcon class="w-5 h-5 text-secondary-600" aria-hidden="true" />
            {{ $t('account.living.take-home.title') }}
          </h2>
          <p class="mt-2 text-3xl font-black text-slate-900" data-testid="living-take-home-value">
            {{ formatMoney(ready.takeHome.monthly) }}
            <span class="text-sm font-bold text-slate-400">
              {{ $t('account.living.take-home.a-month') }}
            </span>
          </p>
          <p class="mt-1 text-xs text-slate-500" data-testid="living-take-home-detail">
            {{ takeHomeDetail }}
            <!-- the form starts from the saved profile, so it opens only once that has loaded -->
            <button
              v-if="!editing && profile"
              type="button"
              class="font-bold text-primary-700 hover:text-primary-800"
              data-testid="living-take-home-edit"
              @click="editing = true">
              {{ $t('account.living.take-home.edit') }}
            </button>
          </p>
          <p class="mt-1 text-xs text-slate-400" data-testid="living-tax-bands">
            {{ $t(`living-costs.take-home.tax-region.${ready.takeHome.taxRegion}`, { taxYear }) }}
          </p>
          <div v-if="editing && profile" class="p-4 mt-3 border rounded-2xl border-slate-200">
            <AccountTakeHomeForm cancellable @saved="editing = false" @cancel="editing = false" />
          </div>
          <p
            v-if="ready.takeHome.pensionReliefClaimable > 0"
            class="mt-2 text-xs text-slate-500"
            data-testid="living-relief-note">
            {{
              $t('living-costs.take-home.pension.relief-note', {
                amount: formatMoney(ready.takeHome.pensionReliefClaimable)
              })
            }}
          </p>
          <div
            v-if="typicalTakeHome"
            class="p-3 mt-3 text-sm rounded-xl bg-slate-50"
            data-testid="living-take-home-typical">
            {{ typicalTakeHome }}
          </div>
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
                $t('account.living.rent.source', {
                  region: ready.place.living.name,
                  amount: formatMoney(ready.rent.average),
                  month: formatYearMonth(ready.rent.month, locale)
                })
              }}
            </p>
            <div class="p-3 mt-3 text-sm rounded-xl bg-slate-50" data-testid="living-rent-left">
              {{
                // decided on the pounds shown: rent a few pence over take-home leaves "£0"
                displayPounds(ready.rent.leftAfterRent) >= 0
                  ? $t('account.living.rent.left', {
                      amount: formatMoney(ready.rent.leftAfterRent)
                    })
                  : $t('account.living.rent.over-take-home', {
                      amount: formatMoney(-ready.rent.leftAfterRent)
                    })
              }}
              <template v-if="ready.rent.atTypicalShare !== null">
                {{
                  $t('account.living.rent.typical', {
                    pct: formatShare(ready.rent.atTypicalShare)
                  })
                }}
              </template>
            </div>
          </template>
          <p v-else class="mt-3 text-sm text-slate-600" data-testid="living-rent-none">
            {{
              ready.takeHome.monthly > 0
                ? $t('account.living.no-figure')
                : $t('account.living.rent.no-take-home')
            }}
          </p>
        </article>

        <!-- house prices -->
        <article class="min-w-0 p-5 bg-white shadow-sm rounded-3xl" data-testid="living-house">
          <h2 class="flex items-center gap-2 font-black text-slate-900">
            <HomeIcon class="w-5 h-5 text-secondary-600" aria-hidden="true" />
            {{ $t('account.living.house.title') }}
          </h2>
          <template v-if="ready.housePrice">
            <p class="mt-2 text-3xl font-black" :class="toneClass(ready.housePrice.withinGuide)">
              {{ formatRatio(ready.housePrice.ratio, locale) }}×
              <span class="text-sm font-bold text-slate-400">
                {{ $t('account.living.house.your-salary') }}
              </span>
            </p>
            <p class="mt-1 text-xs text-slate-500" data-testid="living-house-source">
              {{
                $t('account.living.house.source', {
                  region: ready.place.living.name,
                  amount: formatMoney(ready.housePrice.average, 1000),
                  month: formatYearMonth(ready.housePrice.month, locale)
                })
              }}
            </p>
            <div class="p-3 mt-3 text-sm rounded-xl bg-slate-50" data-testid="living-house-lenders">
              {{
                $t('account.living.house.lenders', {
                  multiple: formatRatio(MORTGAGE_SALARY_MULTIPLE, locale),
                  amount: formatMoney(ready.housePrice.lenderMax, 1000)
                })
              }}
              <template v-if="ready.housePrice.atTypicalRatio !== null">
                {{
                  $t('account.living.house.typical', {
                    ratio: formatRatio(ready.housePrice.atTypicalRatio, locale)
                  })
                }}
              </template>
            </div>
          </template>
          <p v-else class="mt-3 text-sm text-slate-600" data-testid="living-house-none">
            {{ $t('account.living.no-figure') }}
          </p>
        </article>

        <AccountMoneyPricesCard :pay="ready.payVsPrices" :latest-month="latestMonth" />
      </div>

      <!-- what comes next: 9b's adverts for the saved job where they work (compared on /jobs after
           sign-in), and 9c's regions ranked for the saved job -->
      <section
        class="grid gap-3 p-4 bg-white border rounded-2xl border-slate-200"
        data-testid="living-next">
        <div v-if="jobsRoute" class="flex flex-wrap items-center gap-3" data-testid="living-jobs">
          <NuxtLink
            :to="jobsRoute"
            class="inline-flex items-center gap-2 px-4 py-2 text-sm font-bold text-white rounded-lg bg-primary-600 hover:bg-primary-700"
            data-testid="living-jobs-link">
            <BriefcaseIcon class="w-4 h-4" />
            {{ $t('account.living.jobs') }}
          </NuxtLink>
          <p class="min-w-0 text-sm text-slate-500">{{ $t('account.living.jobs-hint') }}</p>
        </div>
        <div class="flex flex-wrap items-center gap-3" data-testid="living-regions">
          <NuxtLink
            to="/account/regions"
            class="inline-flex items-center gap-2 px-4 py-2 text-sm font-bold bg-white border rounded-lg text-primary-700 border-primary-200 hover:bg-primary-50"
            data-testid="living-regions-link">
            <CompassIcon class="w-4 h-4" />
            {{ $t('account.living.regions') }}
          </NuxtLink>
          <p class="min-w-0 text-sm text-slate-500">
            {{ $t(usReady ? 'account.living.us.regions-hint' : 'account.living.regions-hint') }}
          </p>
        </div>
      </section>

      <div>
        <p class="text-xs text-slate-400" data-testid="living-sources">
          {{
            usReady
              ? $t('account.living.us.sources', { state: usReady.takeHome.stateName })
              : $t('account.living.sources')
          }}
        </p>
        <!-- every figure here is worked out from statistics (Josh, 27 Dec 2026), UK and US -->
        <p class="mt-1 text-xs font-bold text-slate-600" data-testid="living-best-estimate">
          {{ $t('account.living.best-estimate') }}
        </p>
      </div>
    </template>
  </AccountPageShell>
</template>

<script setup lang="ts">
// "How far your pay goes" in full (openspec money-and-place, Phase 9a): take-home, rent and house
// prices where they live, and pay against prices, for the signed-in user only. Nothing personal
// goes in the title or any analytics event. Figures arrive exact and are rounded here for display.
import {
  ArrowLeft as ArrowLeftIcon,
  Banknote as BanknoteIcon,
  Briefcase as BriefcaseIcon,
  Compass as CompassIcon,
  Home as HomeIcon,
  MapPin as MapPinIcon
} from 'lucide-vue-next';
import { displayPounds, MORTGAGE_SALARY_MULTIPLE } from '~~/shared/utils/moneyAndPlace';
import { CURRENT_TAX_YEAR } from '~~/shared/utils/takeHomePay';
import {
  formatMoney,
  formatPensionPct,
  formatRatio,
  formatShare,
  formatYearMonth
} from '~/helpers/moneyAndPlaceView';
import { buildConsumerJobsRoute, formatCurrency } from '~/helpers/utility';
import { usAccountsActive } from '~~/shared/utils/usAccounts';

definePageMeta({ middleware: ['consumer-enabled', 'consumer'] });
const { t, locale } = useI18n();
useSeoMeta({ title: () => t('account.living.meta.title'), robots: 'noindex, nofollow' });

const { moneyAndPlace: data, loadMoneyAndPlace } = useMoneyAndPlace();
const { entries, loadHistory } = useSalaryHistory();
const { loadProfile, profile } = useConsumerAccount();
const failed = ref(false);
const editing = ref(false);
// the saved job title in the work region; none without both
// in either country: a US job once US accounts are on (us-job-comparisons)
const usAccountsOn = usAccountsActive(useRuntimeConfig().public);
const jobsRoute = computed(() =>
  profile.value && shown.value && (profile.value.country === 'uk' || usAccountsOn)
    ? buildConsumerJobsRoute(profile.value)
    : null
);
const taxYear = CURRENT_TAX_YEAR.replace('-', '–');

const load = async (): Promise<void> => {
  failed.value = false;
  try {
    await loadMoneyAndPlace(true);
  } catch {
    failed.value = true;
  }
};
onMounted(() => {
  void load();
  // only for the earlier-salary form's month limit; the server checks it too
  loadHistory().catch(() => undefined);
  // the take-home form starts from the saved profile: on a reload or a direct visit nothing has
  // loaded it yet, and a form started blank would save over their loan and pension
  if (!profile.value) {
    loadProfile().catch(() => undefined);
  }
});
// saving take-home settings or an earlier salary clears it: read it again. The cleared page shows
// the loader, which unmounts the take-home form before its `saved` reaches us, so close it here:
// only a save that worked clears the figures (a failed one leaves the form open with its error).
// Signing out clears it too: no reload then.
const user = useCurrentUser();
watch(data, (value, previous) => {
  if (value !== null || !previous) {
    return;
  }
  editing.value = false;
  if (user.value) {
    void load();
  }
});

// what's shown, and its UK or US reading (openspec us-take-home-living)
const shown = computed(() => (data.value?.status === 'ready' ? data.value : null));
const ready = computed(() => (shown.value?.country === 'uk' ? shown.value : null));
const usReady = computed(() => (shown.value?.country === 'usa' ? shown.value : null));
const latestMonth = computed(() => entries.value[0]?.date.slice(0, 7) ?? null);

const subtitle = computed(() => {
  const value = shown.value;
  if (!value) {
    return '';
  }
  // the confirmed gross where they live, in its currency
  const salary = formatCurrency(value.salary, value.currency);
  const { work, living } = value.place;
  return value.place.placeMode === 'both'
    ? t('account.living.subtitle.both', { salary, work: work.name, home: living.name })
    : t(`account.living.subtitle.${value.place.placeMode}`, { salary, work: work.name });
});

const toneClass = (withinGuide: boolean): string =>
  withinGuide ? 'text-positive-700' : 'text-warning-800';

const rentBar = computed(() => Math.min(100, Math.max(0, (ready.value?.rent?.share ?? 0) * 100)));

const takeHomeDetail = computed(() => {
  const takeHome = ready.value?.takeHome;
  if (!takeHome) {
    return '';
  }
  const loan = takeHome.studentLoan
    ? t(`account.living.take-home.loans.${takeHome.studentLoan}`)
    : null;
  const pension = takeHome.pensionPct > 0;
  const params = {
    loan,
    pct: formatPensionPct(takeHome.pensionPct, locale.value),
    method: t(`account.living.take-home.methods.${takeHome.pensionMethod}`)
  };
  if (loan && pension) {
    return t('account.living.take-home.detail.both', params);
  }
  if (loan) {
    return t('account.living.take-home.detail.loan', params);
  }
  return pension
    ? t('account.living.take-home.detail.pension', params)
    : t('account.living.take-home.detail.none');
});

const typicalTakeHome = computed(() => {
  const value = ready.value;
  const atTypical = value?.takeHome.atTypicalMonthly;
  if (!value?.typicalPay || atTypical === null || atTypical === undefined) {
    return '';
  }
  const difference = atTypical - value.takeHome.monthly;
  const params = {
    where: value.typicalPay.national
      ? t('account.living.across-uk')
      : t('account.living.in-region', { region: value.place.work.name }),
    typical: formatMoney(value.typicalPay.annualPay),
    amount: formatMoney(atTypical),
    difference: formatMoney(Math.abs(difference))
  };
  // the words follow the difference as shown: a few pence either way reads as the same
  const shown = displayPounds(Math.abs(difference));
  return t(
    `account.living.take-home.typical.${shown === 0 ? 'same' : difference > 0 ? 'more' : 'less'}`,
    params
  );
});
</script>
