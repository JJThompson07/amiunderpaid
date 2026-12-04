<template>
  <section class="flex flex-col gap-3 w-full" data-testid="living-costs">
    <div class="flex flex-col gap-1 px-1">
      <h2 class="text-xl md:text-2xl text-slate-900 font-bold">
        {{ $t('living-costs.title', { area: location }) }}
      </h2>
      <p class="text-sm text-slate-600">{{ $t('living-costs.intro') }}</p>
    </div>

    <div class="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3 md:gap-4">
      <SectionLivingCostsTakeHome
        v-model:student-loan="studentLoan"
        v-model:pension-pct="pensionPct"
        v-model:pension-method="pensionMethod"
        :economics="economics"
        :user-take-home="userTakeHome"
        :note="payNote" />
      <SectionLivingCostsRentBurden
        :economics="economics"
        :user-share="userRentShare"
        :note="payNote" />
      <SectionLivingCostsHousePrice
        :economics="economics"
        :user-ratio="userHousePriceToEarnings"
        :note="payNote" />
      <SectionLivingCostsInflation :economics="economics" />
    </div>
  </section>
</template>

<script setup lang="ts">
import type { EngineEconomics } from '~~/server/utils/engine/economics';
import type { RegionalBasis } from '~~/server/utils/engine/types';

const props = defineProps<{
  economics: EngineEconomics;
  /** The page's location as displayed, e.g. "Manchester". */
  location: string;
  userSalary: number;
}>();

const { t } = useI18n();

const {
  studentLoan,
  pensionPct,
  pensionMethod,
  userTakeHome,
  userRentShare,
  userHousePriceToEarnings
} = useLivingCosts(toRef(props, 'economics'), toRef(props, 'userSalary'));

// The same note the pay card shows for an estimated regional figure (design: estimated inputs
// are disclosed); a national figure says so too, since the ratios then aren't area-specific
const ESTIMATED: RegionalBasis[] = ['regional-estimated', 'regional-parent'];
const payNote = computed<string | null>(() => {
  const basis = props.economics.atRoleMedian?.basis;
  if (!basis) {
    return null;
  }
  if (ESTIMATED.includes(basis)) {
    return t('mca.breakdowns.micro.estimated');
  }
  return basis === 'national' ? t('living-costs.national-pay') : null;
});
</script>
