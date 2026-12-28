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
        :home-share="homeRentShare"
        :home-name="homeName"
        :note="payNote" />
      <SectionLivingCostsHousePrice
        :economics="economics"
        :user-ratio="userHousePriceToEarnings"
        :home-ratio="homeHousePriceToEarnings"
        :home-name="homeName"
        :note="payNote" />
      <SectionLivingCostsInflation :economics="economics" />
    </div>
    <!-- every figure here is worked out from statistics (Josh, 27 Dec 2026), UK and US; each
         card names its own source -->
    <p class="px-1 text-xs font-bold text-slate-600" data-testid="living-costs-best-estimate">
      {{ $t('living-costs.best-estimate') }}
    </p>
  </section>
</template>

<script setup lang="ts">
import type { UkEngineEconomics } from '~~/server/utils/engine/economics';
import type { RegionalBasis } from '~~/server/utils/engine/types';
import { type MoneyAndPlaceReady, taxRegionForGss } from '~~/shared/utils/moneyAndPlace';
import type { SavedTakeHomeSettings } from '~/composables/useLivingCosts';

const props = defineProps<{
  economics: UkEngineEconomics;
  /** The page's location as displayed, e.g. "Manchester". */
  location: string;
  userSalary: number;
  /**
   * Signed in, after hydration: their saved settings and own region (openspec jobs-and-salary-pages).
   * Living in the US, their settings carried across to the UK, with no region of their own here
   * (us-job-comparisons).
   */
  savedProfile?: MoneyAndPlaceReady | null;
}>();

const { t } = useI18n();

// their own region goes alongside only when it isn't this page's
const saved = computed<SavedTakeHomeSettings | null>(() => {
  const profile = props.savedProfile;
  if (!profile) {
    return null;
  }
  if (profile.country === 'usa') {
    return profile.abroadTakeHome ? { ...profile.abroadTakeHome, home: null } : null;
  }
  const living = profile.place.living;
  return {
    studentLoan: profile.takeHome.studentLoan,
    pensionPct: profile.takeHome.pensionPct,
    pensionMethod: profile.takeHome.pensionMethod,
    home:
      living.gss === props.economics.regionGss
        ? null
        : {
            name: living.name,
            taxRegion: taxRegionForGss(living.gss),
            rentAverage: profile.rent?.average ?? null,
            housePriceAverage: profile.housePrice?.average ?? null
          }
  };
});

const {
  studentLoan,
  pensionPct,
  pensionMethod,
  userTakeHome,
  userRentShare,
  userHousePriceToEarnings,
  homeName,
  homeRentShare,
  homeHousePriceToEarnings
} = useLivingCosts(toRef(props, 'economics'), toRef(props, 'userSalary'), saved);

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
