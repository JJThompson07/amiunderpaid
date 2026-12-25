<template>
  <form class="space-y-4" novalidate data-testid="take-home-form" @submit.prevent="save">
    <label class="block text-sm font-bold text-slate-800">
      {{ $t('account.consumer.settings.take-home.student-loan') }}
      <select
        v-model="studentLoan"
        class="block w-full px-3 py-2.5 mt-1 text-sm font-normal bg-white border outline-none rounded-xl border-slate-200 focus:border-primary-500 focus:ring-2 focus:ring-primary-100"
        data-testid="take-home-student-loan">
        <option value="none">{{ $t('living-costs.take-home.plans.none') }}</option>
        <option v-for="plan in STUDENT_LOAN_PLANS" :key="plan" :value="plan">
          {{ $t(`living-costs.take-home.plans.${plan}`) }}
        </option>
      </select>
    </label>
    <div class="grid gap-3 sm:grid-cols-2">
      <label class="block min-w-0 text-sm font-bold text-slate-800">
        {{ $t('account.consumer.settings.take-home.pension') }}
        <span
          class="flex items-center mt-1 bg-white border rounded-xl border-slate-200 focus-within:border-primary-500 focus-within:ring-2 focus-within:ring-primary-100">
          <input
            v-model="pensionPct"
            type="number"
            inputmode="decimal"
            min="0"
            max="100"
            step="any"
            :aria-invalid="pensionInvalid"
            class="w-full min-w-0 px-3 py-2.5 text-sm font-normal bg-transparent outline-none rounded-xl"
            data-testid="take-home-pension-pct" />
          <span class="pr-3 text-slate-400" aria-hidden="true">
            {{ $t('account.consumer.settings.take-home.pension-suffix') }}
          </span>
        </span>
      </label>
      <label class="block min-w-0 text-sm font-bold text-slate-800">
        {{ $t('account.consumer.settings.take-home.method') }}
        <select
          v-model="pensionMethod"
          class="block w-full px-3 py-2.5 mt-1 text-sm font-normal bg-white border outline-none rounded-xl border-slate-200 focus:border-primary-500 focus:ring-2 focus:ring-primary-100"
          data-testid="take-home-pension-method">
          <option v-for="method in PENSION_METHODS" :key="method" :value="method">
            {{ $t(`living-costs.take-home.pension.methods.${method}`) }}
          </option>
        </select>
      </label>
    </div>
    <p
      v-if="error"
      role="alert"
      class="p-3 text-sm font-bold text-red-600 border border-red-100 rounded-xl bg-red-50"
      data-testid="take-home-error">
      {{ error }}
    </p>
    <div class="flex flex-wrap items-center gap-3">
      <button
        type="submit"
        :disabled="busy"
        class="px-4 py-2 text-sm font-bold text-white rounded-lg bg-primary-600 hover:bg-primary-700 disabled:opacity-60"
        data-testid="take-home-save">
        {{
          busy
            ? $t('account.consumer.settings.take-home.saving')
            : $t('account.consumer.settings.take-home.save')
        }}
      </button>
      <button
        v-if="cancellable"
        type="button"
        class="text-sm font-bold text-slate-500 hover:text-slate-800"
        data-testid="take-home-cancel"
        @click="emit('cancel')">
        {{ $t('account.consumer.settings.take-home.cancel') }}
      </button>
    </div>
  </form>
</template>

<script setup lang="ts">
import { normalizePensionPct, STUDENT_LOAN_PLANS } from '~~/shared/utils/consumerAccount';
import {
  PENSION_METHODS,
  type PensionMethod,
  type StudentLoanPlan
} from '~~/shared/utils/takeHomePay';

// Student loan and pension for take-home (openspec money-and-place), saved on the account: used in
// settings (#take-home) and inline on /account/living. Account views never read or write the
// public pages' browser-stored settings (useLivingCosts).
defineProps<{ cancellable?: boolean }>();
const emit = defineEmits<{ (e: 'saved' | 'cancel'): void }>();

const { t } = useI18n();
const { showToast } = useSystemToast();
const { errorMessage, profile, updateProfile } = useConsumerAccount();

const studentLoan = ref<StudentLoanPlan | 'none'>(profile.value?.studentLoan ?? 'none');
const pensionPct = ref<number | string>(profile.value?.pensionPct ?? '');
const pensionMethod = ref<PensionMethod>(profile.value?.pensionMethod ?? 'salary_sacrifice');
const pensionInvalid = ref(false);
const busy = ref(false);
const error = ref('');

const save = async (): Promise<void> => {
  if (busy.value) {
    return;
  }
  // empty is "no pension"; otherwise 0 to 100, kept exactly as typed (the server's own rule)
  const typed = String(pensionPct.value).trim();
  const pct = typed === '' ? null : normalizePensionPct(Number(typed));
  pensionInvalid.value = pct === undefined;
  if (pct === undefined) {
    error.value = t('account.consumer.settings.take-home.errors.pension-pct');
    return;
  }
  busy.value = true;
  error.value = '';
  try {
    const updated = await updateProfile({
      studentLoan: studentLoan.value,
      pensionPct: pct,
      pensionMethod: pct === null ? null : pensionMethod.value
    });
    studentLoan.value = updated.studentLoan ?? 'none';
    pensionPct.value = updated.pensionPct ?? '';
    pensionMethod.value = updated.pensionMethod ?? 'salary_sacrifice';
    showToast(
      t('account.consumer.settings.take-home.title'),
      t('account.consumer.settings.take-home.saved'),
      'success'
    );
    emit('saved');
  } catch (caught) {
    error.value = errorMessage(caught);
  } finally {
    busy.value = false;
  }
};
</script>
