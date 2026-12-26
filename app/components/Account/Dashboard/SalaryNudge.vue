<template>
  <section
    v-if="!hidden"
    class="flex flex-col gap-3 p-4 border-2 rounded-2xl border-warning-200 bg-warning-50 md:flex-row md:flex-wrap md:items-center"
    :data-reason="nudge.reason"
    data-testid="salary-nudge">
    <span class="grid text-white w-9 h-9 rounded-xl place-items-center bg-warning-500 shrink-0">
      <BanknoteIcon class="w-5 h-5" />
    </span>
    <div class="flex-1 min-w-0">
      <p class="text-sm font-black text-slate-900" data-testid="salary-nudge-question">
        {{
          $t('account.consumer.home.salary-nudge.question', {
            amount: formatCurrency(nudge.currentSalary, payCurrency)
          })
        }}
      </p>
      <p class="text-xs text-slate-600" data-testid="salary-nudge-reason">
        {{
          nudge.reason === 'role'
            ? $t('account.consumer.home.salary-nudge.reason-role', { role: nudge.newRoleTitle })
            : $t('account.consumer.home.salary-nudge.reason-year')
        }}
      </p>
      <p
        v-if="error"
        role="alert"
        class="mt-1 text-xs font-bold text-red-600"
        data-testid="salary-nudge-error">
        {{ error }}
      </p>
    </div>
    <form class="flex flex-wrap items-center gap-2 shrink-0" @submit.prevent="save">
      <label
        class="flex items-center gap-1 px-3 py-2 text-sm bg-white border rounded-lg border-slate-300 focus-within:border-primary-500">
        <span class="sr-only">{{ $t('account.consumer.home.salary-nudge.label') }}</span>
        <span class="text-slate-500" aria-hidden="true">{{ CURRENCY_SYMBOL[payCurrency] }}</span>
        <input
          v-model="amount"
          inputmode="numeric"
          autocomplete="off"
          class="w-24 outline-none"
          :disabled="busy !== null"
          data-testid="salary-nudge-input" />
      </label>
      <button
        type="submit"
        class="px-4 py-2 text-sm font-bold text-white rounded-lg bg-primary-600 hover:bg-primary-700 disabled:opacity-60"
        :disabled="busy !== null"
        data-testid="salary-nudge-save">
        {{
          busy === 'save'
            ? $t('account.consumer.home.salary-nudge.saving')
            : $t('account.consumer.home.salary-nudge.save')
        }}
      </button>
      <button
        type="button"
        class="px-3 py-2 text-sm font-bold rounded-lg text-primary-700 hover:bg-white disabled:opacity-60"
        :disabled="busy !== null"
        data-testid="salary-nudge-unchanged"
        @click="unchanged">
        {{ $t('account.consumer.home.salary-nudge.unchanged') }}
      </button>
      <button
        type="button"
        class="p-2 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-white disabled:opacity-60"
        :disabled="busy !== null"
        :title="$t('account.consumer.home.salary-nudge.dismiss')"
        :aria-label="$t('account.consumer.home.salary-nudge.dismiss')"
        data-testid="salary-nudge-dismiss"
        @click="dismiss">
        <XIcon class="w-4 h-4" />
      </button>
    </form>
    <!-- a new figure paid in another currency than where they live: the user confirms the gross
         there, starting from today's rate (openspec us-accounts-profile) -->
    <div v-if="needsConfirm" class="w-full space-y-2" data-testid="salary-nudge-confirm">
      <p v-if="previewText" class="text-xs text-slate-700" data-testid="salary-nudge-preview">
        {{ previewText }}
      </p>
      <!-- no rate today: they enter the gross themselves, as on the profile form -->
      <p
        v-else-if="rateFailed"
        class="text-xs text-slate-700"
        data-testid="salary-nudge-rate-failed">
        {{ $t('account.profile.pay.rate-failed') }}
      </p>
      <label class="flex flex-wrap items-center gap-2 text-xs font-bold text-slate-800">
        {{
          $t('account.profile.pay.home-salary-label', {
            currency: $t(`account.profile.pay.currency-word.${homeCurrency}`)
          })
        }}
        <span
          class="flex items-center gap-1 px-3 py-2 text-sm font-normal bg-white border rounded-lg border-slate-300 focus-within:border-primary-500">
          <span class="text-slate-500" aria-hidden="true">{{ CURRENCY_SYMBOL[homeCurrency] }}</span>
          <input
            v-model="homeAmount"
            inputmode="numeric"
            autocomplete="off"
            class="w-24 outline-none"
            :disabled="busy !== null"
            data-testid="salary-nudge-home-input"
            @input="homeEdited = true" />
        </span>
      </label>
    </div>
  </section>
</template>

<script setup lang="ts">
// "Is £58,000 still your salary?" under the dashboard banner (openspec dashboard-history), in the
// currency they're paid in (openspec us-accounts-profile). Save a
// new figure, confirm it hasn't changed, or dismiss it until the next reason. A save or confirm
// adds a salary entry, which ends the nudge; the parent stops showing it once it isn't due.
import { Banknote as BanknoteIcon, X as XIcon } from 'lucide-vue-next';
import type { PropType } from 'vue';
import type { SalaryNudge } from '~~/shared/utils/salaryHistory';
import { formatCurrency, formatShortDate } from '~/helpers/utility';
import {
  type ConsumerCurrency,
  homeCurrencyOf,
  normalizeConsumerSalary
} from '~~/shared/utils/consumerAccount';
import { convertCurrency, rateForDisplay } from '~~/shared/utils/exchangeRate';

type DueNudge = Extract<SalaryNudge, { due: true }>;

const props = defineProps({
  nudge: { type: Object as PropType<DueNudge>, required: true }
});

const { t, locale } = useI18n();
const { confirmUnchanged, dismissNudge, saveSalary } = useSalaryHistory();
const { profile } = useConsumerAccount();
const CURRENCY_SYMBOL: Record<ConsumerCurrency, string> = { GBP: '£', USD: '$' };
// the figure is what they're paid, in the pay currency (openspec us-accounts-profile)
const payCurrency = computed<ConsumerCurrency>(() => profile.value?.payCurrency ?? 'GBP');
const homeCurrency = computed<ConsumerCurrency>(() =>
  profile.value ? homeCurrencyOf(profile.value) : 'GBP'
);

const amount = ref(props.nudge.currentSalary.toLocaleString('en-GB'));
const busy = ref<'save' | 'unchanged' | 'dismiss' | null>(null);
const error = ref('');
// a dismissal the server didn't need (the nudge was no longer due there) still hides it here
const hidden = ref(false);

const run = async (
  kind: 'save' | 'unchanged' | 'dismiss',
  action: () => Promise<unknown>,
  failedKey: string
): Promise<void> => {
  busy.value = kind;
  error.value = '';
  try {
    await action();
    if (kind === 'dismiss') {
      hidden.value = true;
    }
  } catch {
    error.value = t(failedKey);
  } finally {
    busy.value = null;
  }
};

// "58,000", "£58000" or "$58,000" all read as 58000
const readAmount = (value: string): number | null =>
  normalizeConsumerSalary(Number(value.replace(/[£$,\s]/g, '')));
const typed = computed(() => readAmount(amount.value));
const needsConfirm = computed(
  () =>
    payCurrency.value !== homeCurrency.value &&
    typed.value !== null &&
    typed.value !== props.nudge.currentSalary
);

const { rate, failed: rateFailed, loadRate } = useExchangeRate();
const homeAmount = ref('');
const homeEdited = ref(false);
const suggestedHome = computed(() =>
  rate.value && typed.value !== null
    ? Math.round(
        convertCurrency(typed.value, payCurrency.value, homeCurrency.value, rate.value.usdPerGbp)
      )
    : null
);
const previewText = computed(() => {
  if (!rate.value || typed.value === null || suggestedHome.value === null) {
    return '';
  }
  const display = rateForDisplay(payCurrency.value, homeCurrency.value, rate.value.usdPerGbp);
  return t('account.profile.pay.preview', {
    paid: formatCurrency(typed.value, payCurrency.value),
    home: formatCurrency(suggestedHome.value, homeCurrency.value),
    rateLine: `${formatCurrency(1, payCurrency.value)} = ${formatCurrency(display, homeCurrency.value, 4)}`,
    date: formatShortDate(`${rate.value.date}T00:00:00Z`, locale.value, { timeZone: 'UTC' })
  });
});
watch(needsConfirm, (value) => {
  if (value) {
    void loadRate();
  }
});
watch(suggestedHome, (value) => {
  if (value !== null && !homeEdited.value) {
    homeAmount.value = value.toLocaleString('en-GB');
  }
});

const save = async (): Promise<void> => {
  const salary = typed.value;
  if (salary === null) {
    error.value = t('account.consumer.home.salary-nudge.invalid');
    return;
  }
  if (payCurrency.value === homeCurrency.value) {
    await run('save', () => saveSalary(salary), 'account.consumer.home.salary-nudge.failed');
    return;
  }
  // the same figure keeps the gross they confirmed; a new one needs it confirmed again
  if (salary === props.nudge.currentSalary) {
    await unchanged();
    return;
  }
  const home = readAmount(homeAmount.value);
  if (home === null) {
    error.value = t('account.profile.errors.home-salary', {
      currency: t(`account.profile.pay.currency-word.${homeCurrency.value}`)
    });
    return;
  }
  await run('save', () => saveSalary(salary, home), 'account.consumer.home.salary-nudge.failed');
};

const unchanged = (): Promise<void> =>
  run('unchanged', confirmUnchanged, 'account.consumer.home.salary-nudge.failed');

const dismiss = (): Promise<void> =>
  run('dismiss', dismissNudge, 'account.consumer.home.salary-nudge.dismiss-failed');
</script>
