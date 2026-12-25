<template>
  <!-- "Your pay vs prices" (openspec money-and-place): the last change in pay against CPIH -->
  <article class="min-w-0 p-5 bg-white shadow-sm rounded-3xl" data-testid="living-prices">
    <h2 class="flex items-center gap-2 font-black text-slate-900">
      <TrendingUpIcon class="w-5 h-5 text-positive-600" aria-hidden="true" />
      {{ $t('account.living.prices.title') }}
    </h2>

    <template v-if="pay.status === 'ready'">
      <p class="mt-2 text-3xl font-black" :class="verdictClass(pay.verdict)">
        {{ formatSignedPct(pay.realChangePct, locale) }}
        <span class="text-sm font-bold text-slate-400">{{ realLabel(pay.verdict) }}</span>
      </p>
      <p class="mt-1 text-xs text-slate-500" data-testid="living-prices-detail">
        {{
          $t(`account.living.prices.${detailKey(pay)}`, {
            previous: formatMoney(pay.previous.amount),
            previousMonth: formatYearMonth(pay.previous.month, locale),
            latest: formatMoney(pay.latest.amount),
            latestMonth: formatYearMonth(pay.latest.month, locale),
            nominal: formatSignedPct(pay.nominalChangePct, locale),
            cpih: pricesChange(pay.cpihChangePct, locale).pct,
            endMonth: formatYearMonth(pay.cpihEndMonth, locale)
          })
        }}
      </p>
      <div class="p-3 mt-3 text-sm rounded-xl bg-slate-50" data-testid="living-prices-verdict">
        {{ $t(`account.living.prices.verdict.${pay.verdict}`) }}
        {{
          $t('account.living.prices.previous-money', {
            month: formatYearMonth(pay.previous.month, locale, 'long'),
            amount: formatMoney(
              pay.latestInPreviousMoney,
              previousMoneyStep(pay.latestInPreviousMoney)
            )
          })
        }}
      </div>
    </template>

    <template v-else-if="pay.status === 'no_rise'">
      <p class="mt-2 text-3xl font-black" :class="verdictClass(pay.verdict)">
        {{ formatSignedPct(pay.realChangePct, locale) }}
        <span class="text-sm font-bold text-slate-400">
          {{ $t('account.living.prices.no-rise.value') }}
        </span>
      </p>
      <div class="p-3 mt-3 text-sm rounded-xl bg-slate-50" data-testid="living-prices-no-rise">
        {{ noRiseText }}
      </div>
    </template>

    <form
      v-else-if="pay.status === 'needs_previous'"
      class="mt-3 space-y-3"
      novalidate
      data-testid="living-previous-form"
      @submit.prevent="addPrevious">
      <p class="text-sm text-slate-600">{{ $t('account.living.prices.needs-previous') }}</p>
      <div class="grid gap-3 sm:grid-cols-2">
        <label class="block min-w-0 text-sm font-bold text-slate-800">
          {{ $t('account.living.prices.previous-salary') }}
          <span
            class="flex items-center mt-1 bg-white border rounded-xl border-slate-200 focus-within:border-primary-500 focus-within:ring-2 focus-within:ring-primary-100">
            <span class="pl-3 text-slate-400" aria-hidden="true">£</span>
            <input
              v-model="previousSalary"
              type="number"
              inputmode="numeric"
              min="1"
              step="1"
              class="w-full min-w-0 px-2 py-2.5 text-sm font-normal bg-transparent outline-none rounded-xl"
              data-testid="living-previous-salary" />
          </span>
        </label>
        <label class="block min-w-0 text-sm font-bold text-slate-800">
          {{ $t('account.living.prices.previous-month') }}
          <input
            v-model="previousMonth"
            type="month"
            :max="maxMonth || undefined"
            class="block w-full px-3 py-2.5 mt-1 text-sm font-normal bg-white border outline-none rounded-xl border-slate-200 focus:border-primary-500 focus:ring-2 focus:ring-primary-100"
            data-testid="living-previous-month" />
        </label>
      </div>
      <p
        v-if="previousError"
        role="alert"
        class="p-3 text-sm font-bold text-red-600 border border-red-100 rounded-xl bg-red-50"
        data-testid="living-previous-error">
        {{ previousError }}
      </p>
      <button
        type="submit"
        :disabled="adding"
        class="px-4 py-2 text-sm font-bold text-white rounded-lg bg-primary-600 hover:bg-primary-700 disabled:opacity-60"
        data-testid="living-previous-add">
        {{
          adding
            ? $t('account.living.prices.previous-adding')
            : $t('account.living.prices.previous-add')
        }}
      </button>
    </form>

    <p v-else class="mt-3 text-sm text-slate-600" data-testid="living-prices-note">
      {{ note }}
    </p>

    <NuxtLink
      to="/account/progress"
      class="inline-block mt-3 text-xs font-bold text-primary-700 hover:text-primary-800"
      data-testid="living-prices-history">
      {{ $t('account.living.prices.history-link') }}
    </NuxtLink>
  </article>
</template>

<script setup lang="ts">
import { TrendingUp as TrendingUpIcon } from 'lucide-vue-next';
import type { PropType } from 'vue';
import { normalizeConsumerSalary } from '~~/shared/utils/consumerAccount';
import type { InflationVerdict, PayVsPrices } from '~~/shared/utils/moneyAndPlace';
import { parseSalaryMonth } from '~~/shared/utils/salaryHistory';
import { cvErrorReason } from '~/helpers/cvErrorMessage';
import {
  formatMoney,
  formatPctOne,
  formatSignedPct,
  formatYearMonth,
  previousMoneyStep,
  pricesChange
} from '~/helpers/moneyAndPlaceView';

const props = defineProps({
  pay: { type: Object as PropType<PayVsPrices>, required: true },
  /** The newest salary entry's month (`YYYY-MM`): an earlier salary must be before it. */
  latestMonth: { type: String as PropType<string | null>, default: null }
});

const { t, locale } = useI18n();
const { addPreviousSalary, errorMessage } = useSalaryHistory();

// "Prices rose …" or, when they fell between the two salaries, "Prices fell …"
const detailKey = (pay: { endMonthLag: boolean; cpihChangePct: number }): string =>
  `${pay.endMonthLag ? 'detail-lag' : 'detail'}${pricesChange(pay.cpihChangePct, locale.value).fell ? '-fell' : ''}`;

const verdictClass = (verdict: InflationVerdict): string =>
  verdict === 'behind'
    ? 'text-warning-800'
    : verdict === 'beat'
      ? 'text-positive-700'
      : 'text-slate-900';
const realLabel = (verdict: InflationVerdict): string =>
  t(
    `account.living.prices.${verdict === 'beat' ? 'real-rise' : verdict === 'behind' ? 'real-fall' : 'real-same'}`
  );

// an unchanged salary: prices rose (buys less), fell, or stayed put since it started
const noRiseText = computed(() => {
  if (props.pay.status !== 'no_rise') {
    return '';
  }
  const month = formatYearMonth(props.pay.sinceMonth, locale.value, 'long');
  if (props.pay.verdict === 'behind') {
    return t('account.living.prices.no-rise.behind', {
      month,
      pct: formatPctOne(props.pay.cpihChangePct, locale.value),
      less: formatPctOne(Math.abs(props.pay.realChangePct), locale.value)
    });
  }
  const prices = pricesChange(props.pay.cpihChangePct, locale.value);
  return prices.fell
    ? t('account.living.prices.no-rise.fell', { month, pct: prices.pct })
    : t('account.living.prices.no-rise.in-line', { month });
});

const note = computed(() => {
  switch (props.pay.status) {
    case 'same_month':
      return t('account.living.prices.same-month');
    case 'too_old':
      return t('account.living.prices.too-old', {
        month: formatYearMonth(props.pay.seriesStart ?? '', locale.value, 'long')
      });
    case 'not_published_yet':
      return t('account.living.prices.not-published');
    default:
      return t('account.living.prices.unavailable');
  }
});

// the month before the newest salary's, for the picker's upper bound
const maxMonth = computed(() => {
  const latest = parseSalaryMonth(props.latestMonth);
  if (!latest) {
    return '';
  }
  const [year, month] = latest.split('-').map(Number) as [number, number];
  const previous = new Date(Date.UTC(year, month - 2, 1));
  return `${previous.getUTCFullYear()}-${String(previous.getUTCMonth() + 1).padStart(2, '0')}`;
});

const previousSalary = ref<number | string>('');
const previousMonth = ref('');
const previousError = ref('');
const adding = ref(false);

// the newest salary's month comes from the history, which may have failed to load: say it
// without the month then, rather than "before ."
const monthError = (): string => {
  const latest = formatYearMonth(props.latestMonth ?? '', locale.value, 'long');
  return latest
    ? t('account.living.prices.previous-errors.month', { month: latest })
    : t('account.living.prices.previous-errors.month-earlier');
};

const addPrevious = async (): Promise<void> => {
  if (adding.value) {
    return;
  }
  // the server's own rules: whole pounds above 0, a real month before the newest salary's
  const amount = normalizeConsumerSalary(Number(previousSalary.value));
  if (amount === null) {
    previousError.value = t('account.living.prices.previous-errors.salary');
    return;
  }
  const month = parseSalaryMonth(previousMonth.value);
  if (!month || (props.latestMonth && month >= props.latestMonth)) {
    previousError.value = monthError();
    return;
  }
  adding.value = true;
  previousError.value = '';
  try {
    // the write clears "How far your pay goes", so the page reads it again
    await addPreviousSalary(amount, month);
  } catch (caught) {
    previousError.value =
      cvErrorReason(caught) === 'previous-not-earlier' ? monthError() : errorMessage(caught);
  } finally {
    adding.value = false;
  }
};
</script>
