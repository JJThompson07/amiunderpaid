<template>
  <!-- The dashboard's "Your pay" (openspec dashboard): the saved salary against official figures
       for the saved job group and area, worked out on the server. Official figures only; the full
       pay check keeps live adverts. Loaded on its own, so a failure never hides the other cards. -->
  <section
    class="flex flex-col p-6 bg-white border shadow-xl md:p-8 rounded-3xl border-slate-200"
    data-testid="pay-card">
    <h2 class="flex items-center gap-3 text-lg font-black text-slate-900">
      <span class="grid w-9 h-9 rounded-xl place-items-center bg-warning-100 text-warning-800">
        <BanknoteIcon class="w-5 h-5" />
      </span>
      {{ $t('account.consumer.home.pay-card.title') }}
    </h2>

    <div v-if="failed" class="mt-3 space-y-2" data-testid="pay-card-error">
      <p class="text-sm font-semibold text-red-600">
        {{ $t('account.consumer.home.pay-card.load-error') }}
      </p>
      <button
        type="button"
        class="text-sm font-bold underline text-primary-700 hover:text-primary-800"
        data-testid="pay-card-retry"
        @click="load">
        {{ $t('account.consumer.home.pay-card.retry') }}
      </button>
    </div>
    <AmILoader v-else-if="!pay" />
    <div v-else-if="pay.status !== 'ready'" class="mt-3 space-y-3" data-testid="pay-card-missing">
      <p class="text-sm text-slate-600">
        {{
          pay.status === 'missing_salary'
            ? $t('account.consumer.home.pay-card.missing-salary')
            : $t('account.consumer.home.pay-card.missing-job-group')
        }}
      </p>
      <NuxtLink
        to="/account/settings#profile"
        class="inline-flex items-center gap-1 text-sm font-bold text-primary-600 hover:text-primary-700">
        {{ $t('account.consumer.home.pay-card.complete-link') }}
        <ChevronRightIcon class="w-4 h-4" />
      </NuxtLink>
    </div>
    <template v-else>
      <p class="mt-4 text-3xl font-black text-slate-900" data-testid="pay-card-salary">
        {{ formatCurrency(pay.homeSalary, pay.homeCurrency) }}
      </p>
      <AccountDashboardPayComparison
        class="mt-1"
        :comparison="pay.work"
        :home-salary="pay.homeSalary"
        testid="pay-card" />

      <!-- work and home in different countries: the same job where they live
           (openspec us-accounts-profile) -->
      <div
        v-if="pay.home"
        class="pt-5 mt-5 border-t border-slate-100"
        data-testid="pay-card-home-section">
        <p class="text-xs font-bold tracking-wide uppercase text-slate-400">
          {{ $t('account.consumer.home.pay-card.home-title') }}
        </p>
        <AccountDashboardPayComparison
          class="mt-2"
          :comparison="pay.home"
          :home-salary="pay.homeSalary"
          testid="pay-card-home" />
      </div>
      <p
        v-else-if="pay.homeNeedsJobGroup"
        class="pt-4 mt-4 text-xs border-t border-slate-100 text-slate-600"
        data-testid="pay-card-home-missing">
        {{ $t('account.consumer.home.pay-card.home-needs-job-group') }}
        <NuxtLink
          to="/account/settings#profile"
          class="font-bold text-primary-600 hover:text-primary-700">
          {{ $t('account.consumer.home.pay-card.complete-link') }}
        </NuxtLink>
      </p>
      <p
        v-if="pay.crossCountrySummary"
        class="p-3 mt-4 text-sm font-semibold rounded-xl bg-secondary-50 text-secondary-900"
        data-testid="pay-card-summary">
        {{
          $t(
            `account.consumer.home.pay-card.summary.${pay.crossCountrySummary.home}-${pay.crossCountrySummary.work}`,
            {
              homeArea: pay.crossCountrySummary.homeArea,
              workArea: pay.crossCountrySummary.workArea
            }
          )
        }}
      </p>
    </template>

    <NuxtLink
      v-if="!failed && checkPayRoute && pay?.status === 'ready'"
      :to="checkPayRoute"
      class="inline-flex items-center gap-1 pt-4 mt-auto text-sm font-bold text-primary-600 hover:text-primary-700"
      data-testid="pay-card-link">
      {{ $t('account.consumer.home.pay-card.link') }}
      <ChevronRightIcon class="w-4 h-4" />
    </NuxtLink>
  </section>
</template>

<script setup lang="ts">
import { Banknote as BanknoteIcon, ChevronRight as ChevronRightIcon } from 'lucide-vue-next';
import type { PropType } from 'vue';
import { type ConsumerSalaryRoute, formatCurrency } from '~/helpers/utility';

defineProps({
  checkPayRoute: { type: Object as PropType<ConsumerSalaryRoute | null>, default: null }
});

const { pay, loadPay } = useConsumerPay();
const failed = ref(false);

const load = async (): Promise<void> => {
  failed.value = false;
  try {
    await loadPay(true);
  } catch {
    failed.value = true;
  }
};
// always fresh on the dashboard: the profile may have changed since it was last loaded
onMounted(load);
// a salary saved from the nudge clears the summary on this page: ask again
// (openspec dashboard-history)
watch(pay, (value, previous) => {
  if (value === null && previous) {
    void load();
  }
});
</script>
