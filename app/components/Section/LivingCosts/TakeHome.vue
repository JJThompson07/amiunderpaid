<template>
  <SectionLivingCostsCard
    :title="$t('living-costs.take-home.title')"
    :icon="Wallet"
    test-id="take-home"
    source-anchor="tax-rates"
    :source-dataset="$t('living-costs.take-home.dataset')"
    :source-period="taxYear"
    :note="note">
    <template v-if="economics.atRoleMedian">
      <span class="font-black text-2xl text-slate-900">
        {{
          $t('living-costs.per-month', {
            amount: formatGbp(economics.atRoleMedian.takeHomeMonthly)
          })
        }}
      </span>
      <span class="text-xs text-slate-500">
        {{
          $t('living-costs.at-role-median', { pay: formatGbp(economics.atRoleMedian.annualPay) })
        }}
      </span>
    </template>
    <span v-else class="text-sm text-slate-500">{{ $t('living-costs.no-data') }}</span>

    <span class="text-2xs text-slate-400">
      {{ $t(`living-costs.take-home.tax-region.${economics.taxRegion}`, { taxYear }) }}
    </span>

    <!-- The visitor's salary only exists after hydration (ISR ignores ?compare) -->
    <ClientOnly>
      <div
        v-if="userTakeHome"
        class="mt-2 pt-2 border-t border-slate-100 flex flex-col gap-2"
        data-testid="living-costs-take-home-yours">
        <span class="text-sm font-bold text-primary-700">
          {{ $t('living-costs.take-home.yours', { salary: formatGbp(userTakeHome.gross) }) }}:
          {{ $t('living-costs.per-month', { amount: formatGbp(userTakeHome.netMonthly) }) }}
        </span>
        <label class="flex items-center gap-2 text-xs text-slate-600">
          {{ $t('living-costs.take-home.student-loan') }}
          <select
            v-model="studentLoan"
            class="px-2 py-1 text-xs border border-slate-200 rounded-lg bg-white"
            data-testid="living-costs-student-loan">
            <option v-for="plan in STUDENT_LOAN_OPTIONS" :key="plan" :value="plan">
              {{ $t(`living-costs.take-home.plans.${plan}`) }}
            </option>
          </select>
        </label>
        <div class="flex flex-wrap items-center gap-2 text-xs text-slate-600">
          <label class="flex items-center gap-2">
            {{ $t('living-costs.take-home.pension.label') }}
            <input
              :value="pensionInput"
              type="number"
              min="0"
              max="100"
              step="0.5"
              inputmode="decimal"
              class="w-16 px-2 py-1 text-xs border border-slate-200 rounded-lg bg-white"
              data-testid="living-costs-pension-pct"
              @input="onPensionInput"
              @blur="pensionInput = String(pensionPct)" />
          </label>
          <label class="flex items-center gap-2">
            <span class="sr-only">{{ $t('living-costs.take-home.pension.method') }}</span>
            <select
              v-model="pensionMethod"
              :disabled="pensionPct === 0"
              class="px-2 py-1 text-xs border border-slate-200 rounded-lg bg-white disabled:opacity-50"
              data-testid="living-costs-pension-method">
              <option v-for="method in PENSION_METHODS" :key="method" :value="method">
                {{ $t(`living-costs.take-home.pension.methods.${method}`) }}
              </option>
            </select>
          </label>
        </div>
        <span
          v-if="Math.round(userTakeHome.pensionReliefClaimable) > 0"
          class="text-2xs text-slate-500"
          data-testid="living-costs-pension-relief">
          {{
            $t('living-costs.take-home.pension.relief-note', {
              amount: formatGbp(userTakeHome.pensionReliefClaimable)
            })
          }}
        </span>
      </div>
    </ClientOnly>
  </SectionLivingCostsCard>
</template>

<script setup lang="ts">
import { Wallet } from 'lucide-vue-next';
import type { PensionMethod, TakeHome } from '~~/shared/utils/takeHomePay';
import { CURRENT_TAX_YEAR, PENSION_METHODS } from '~~/shared/utils/takeHomePay';
import type { UkEngineEconomics } from '~~/server/utils/engine/economics';
import type { StudentLoanOption } from '~/composables/useLivingCosts';
import { clampPensionPct, formatGbp, STUDENT_LOAN_OPTIONS } from '~/composables/useLivingCosts';

defineProps<{
  economics: UkEngineEconomics;
  userTakeHome: TakeHome | null;
  note: string | null;
}>();

const studentLoan = defineModel<StudentLoanOption>('studentLoan', { required: true });
const pensionPct = defineModel<number>('pensionPct', { required: true });
const pensionMethod = defineModel<PensionMethod>('pensionMethod', { required: true });

// The box keeps what the visitor typed (an empty box mid-edit, or 150) while the figures use the
// clamped %; binding v-model to the clamped value would rewrite the box under them. It's tidied to
// the clamped value on blur, and follows the % when it changes from elsewhere.
const pensionInput = ref(String(pensionPct.value));
const onPensionInput = (event: Event): void => {
  const text = (event.target as HTMLInputElement).value;
  pensionInput.value = text;
  pensionPct.value = clampPensionPct(text);
};
watch(pensionPct, (pct) => {
  if (clampPensionPct(pensionInput.value) !== pct) {
    pensionInput.value = String(pct);
  }
});

const taxYear = CURRENT_TAX_YEAR.replace('-', '–');
</script>
