<template>
  <div
    :key="route.fullPath"
    class="min-h-screen pt-16 pb-8 bg-slate-50 flex flex-col relative gap-6 max-w-7xl mx-auto">
    <SectionSharedBackdrop />

    <AmILocationBreadcrumbs
      class="relative"
      :route="route"
      :display-title="displayTitle"
      :country="country"
      :location="location" />

    <div class="flex flex-wrap gap-2 justify-between items-end">
      <h1 class="relative text-3xl md:text-6xl text-white font-bold px-4 sm:whitespace-nowrap">
        {{ displayTitle }}
      </h1>
      <h2
        class="relative sm:text-lg md:text-xl text-white font-bold px-4 capitalize sm:whitespace-nowrap">
        {{ jobType }} - {{ contractType }}
      </h2>
    </div>

    <LazySectionNoData
      v-if="!pending && !marketLoading && !hasGovernmentData && !hasJobsData"
      :title="displayTitle"
      :location="location"
      :country="country"
      @select="handleAmbiguitySelect" />

    <div
      v-show="!pending && (hasGovernmentData || hasJobsData)"
      class="relative flex flex-col gap-6 lg:gap-8 px-4 xl:px-0 mt-2 w-full">
      <!-- 0. Signed in: the saved salary, after hydration only (openspec jobs-and-salary-pages) -->
      <ClientOnly>
        <SectionResultsSavedSalaryBar
          v-if="savedProfileState !== 'off'"
          :loading="savedProfileState === 'loading'"
          :saved-salary="savedSalary"
          :currency="country === 'USA' ? 'USD' : 'GBP'"
          :rate="savedSalaryRate"
          :converted-from="
            savedSalaryRate && savedProfile
              ? { amount: savedProfile.salary, currency: savedProfile.currency }
              : null
          "
          :settings="savedSettingsFor"
          :override-salary="overrideSalary"
          :location="location"
          :home-region="homeRegion"
          @try="tryAnotherFigure"
          @reset="useSavedSalary" />
      </ClientOnly>

      <!-- 1. KPI Summary Row -->
      <SectionResultsKpiSummary
        :user-salary="userSalary"
        :currency-symbol="currencySymbol"
        :has-jobs-data="hasJobsData"
        :live-market-average="meanSalary"
        :has-government-data="hasGovernmentData"
        :gov-market-average="marketAverage"
        :market-high="marketHigh"
        :diff-percent-gov="diffPercent" />

      <!-- 2. MCA Score -->
      <div class="w-full">
        <SectionScoreMca
          v-if="mcaScore && userSalary"
          :verdict="mcaScore"
          :user-salary="userSalary"
          :currency-symbol="currencySymbol"
          :matched-title="matchedTitle"
          :location="location"
          :regional-basis="regionalBasis" />
      </div>

      <!-- 4. Market Data (live listings distribution + Government benchmark). From md up the cards
           sit on one grid whose five rows (header, info, figures, verdict, footer) each card
           shares through subgrid, so the two variance boxes line up whatever the live card shows
           above its figures. -->
      <div
        class="flex flex-col gap-6 w-full md:grid md:grid-flow-col md:auto-cols-fr md:grid-rows-[auto_auto_auto_auto_1fr] md:gap-y-0">
        <div
          v-if="hasJobsData"
          class="flex flex-col flex-1 min-w-0 gap-3 market-section md:row-span-5 md:grid md:grid-rows-subgrid">
          <LazySectionMarketComparison
            class="flex-1"
            :buckets="histogramBuckets"
            :histogram-range="histogramRange"
            :histogram-max-count="histogramMaxCount"
            :histogram-total-count="histogramTotalCount"
            :is-underpaid="isUnderpaidMarket(userSalary)"
            :currency-symbol="currencySymbol"
            :average-salary="meanSalary"
            :current-salary="userSalary"
            :loading="marketLoading"
            :country="country"
            :location="location"
            :display-title="displayTitle"
            :jobs-count="jobsCount"
            :percentiles="livePercentiles"
            :sample-size="liveSampleSize"
            :live-basis="liveBasis" />
        </div>

        <div
          v-if="hasGovernmentData && !showUserSelection"
          class="flex flex-col flex-1 min-w-0 gap-3 government-section relative md:row-span-5 md:grid md:grid-rows-subgrid">
          <LazySectionGovernmentComparison
            class="overflow-hidden flex-1"
            :is-fallback="!hasJobsData"
            :display-title="displayTitle"
            :location="location"
            :country="country"
            :user-salary="userSalary"
            :market-average="marketAverage"
            :currency-symbol="currencySymbol"
            :matched-title="matchedTitle"
            :matched-location="matchedLocation"
            :search-title="searchTitle"
            :market-data-year="marketDataYear"
            :diff-percent="diffPercent"
            :is-underpaid="isUnderpaid"
            :market-low="marketLow"
            :market-high="marketHigh"
            @user-select="showUserSelection = true" />
        </div>

        <div
          v-if="(hasJobsData && !hasGovernmentData && !resolving && !pending) || showUserSelection"
          class="flex flex-col flex-1 min-w-0 gap-3 relative md:row-span-5">
          <LazySectionGovernmentUserSelection
            class="flex-1 w-full"
            :industry="industry"
            :country="country"
            :can-cancel="hasGovernmentData"
            @select="handleAmbiguitySelect"
            @cancel="showUserSelection = false" />
        </div>
      </div>

      <!-- 4b. Living costs: UK pages with a location (openspec amiunderpaid-seo-funnel) and US
           state pages once US figures are stored (us-take-home-living), for every visitor -->
      <SectionLivingCostsSection
        v-if="country === 'UK' && location && economics"
        :economics="economics"
        :location="location"
        :user-salary="userSalary"
        :saved-profile="savedProfile" />
      <SectionLivingCostsUsSection
        v-else-if="country === 'USA' && location && usEconomics"
        :economics="usEconomics"
        :user-salary="userSalary"
        :saved-settings="savedUsSettings" />

      <!-- 5. Job Listings (With AmICarousel Restored!) -->
      <div v-if="jobListings.length" class="w-full flex flex-col gap-3 min-w-0">
        <h3 class="relative text-xl md:text-2xl text-slate-900 font-bold sm:whitespace-nowrap px-1">
          <a
            :href="PROVIDER_ATTRIBUTION[dataProvider].href"
            target="_blank"
            rel="noopener noreferrer"
            class="text-primary-500 hover:text-primary-700 transition-colors duration-500 ease-in-out"
            >{{ $t('sections.jobs.jobs') }}</a
          >
          {{ $t(PROVIDER_ATTRIBUTION[dataProvider].labelKey) }}
        </h3>

        <span class="text-slate-500 text-2xs uppercase">
          {{ $t('sections.jobs.caption') }}
        </span>
        <!-- the other country's adverts, signed in: the ECB rate they were converted at, after
             hydration only, so the cached page stays user-blind (us-job-comparisons) -->
        <ClientOnly>
          <p v-if="jobsRateText" class="text-xs text-slate-500" data-testid="salary-jobs-rate">
            {{ jobsRateText }}
          </p>
        </ClientOnly>

        <!-- 👇 AmICarousel returns to give desktop users navigation arrows! -->
        <AmICarousel>
          <div v-for="listing in jobListings" :key="listing.id" class="w-full">
            <SectionReedJobListing
              v-if="dataProvider === 'reed'"
              :listing="listing"
              :user-salary="userSalary"
              :market-average="marketAverage"
              :currency-symbol="currencySymbol"
              :comparison="comparedJobs.comparisonFor(listing)" />
            <SectionJoobleJobListing
              v-else
              :listing="listing"
              :user-salary="userSalary"
              :market-average="marketAverage"
              :currency-symbol="currencySymbol"
              :comparison="comparedJobs.comparisonFor(listing)" />
          </div>
        </AmICarousel>

        <div class="flex justify-end">
          <NuxtLink
            :to="`/jobs/${route.params.title}/${route.params.country}${route.params.location ? `/${route.params.location}` : ''}`"
            class="text-sm font-medium text-primary-500 hover:text-primary-700 hover:underline transition-colors duration-300">
            {{ $t('sections.jobs.view-more-roles', { displayTitle }) }}
          </NuxtLink>
        </div>
      </div>

      <!-- 6. Action / Negotiation -->
      <div class="flex flex-col gap-6 w-full mt-4">
        <LazySectionNegotiation
          v-show="hasGovernmentData || hasJobsData"
          :title="displayTitle"
          :current-salary="userSalary"
          :market-average="meanSalary || marketAverage"
          :currency-symbol="currencySymbol"
          :country="country" />
        <!-- per visitor (sign-in state, ?compare): after hydration only, CODE_STANDARDS §2 -->
        <ClientOnly>
          <AccountNowWhatCta
            v-if="showNowWhatCta"
            :title="searchTitle || displayTitle"
            :soc-code="isGenericFallback ? undefined : matchedIdCode"
            :matched-role="isGenericFallback ? undefined : matchedTitle || undefined"
            :work-region-gss="ctaWorkRegionGss"
            :salary="userSalary" />
        </ClientOnly>
      </div>

      <div
        class="flex flex-col items-center justify-center gap-1 mt-4 lg:mt-12 text-2xs text-center text-slate-400">
        <p class="flex items-center gap-1">
          <Info class="w-3 h-3" />
          {{ $t('common.data.disclaimer') }}
        </p>
        <span class="font-medium opacity-80">
          Data as of
          {{ new Date().toLocaleDateString(undefined, { month: 'long', year: 'numeric' }) }}
        </span>
      </div>
    </div>

    <ClientOnly>
      <AmILoader v-if="pending || marketLoading" :message="$t('common.searching')" />
    </ClientOnly>

    <!-- Delayed lead affiliate offer (once per session; see useAffiliateOfferToast) -->
    <ToastAffiliateOffer
      v-if="affiliateToastOffer && affiliateToastCopy"
      :model-value="isAffiliateToastVisible"
      :partner="affiliateToastOffer.slug"
      :url="affiliateToastOffer.url"
      :copy-keys="affiliateToastCopy"
      @cta="onAffiliateToastCta"
      @dismiss="onAffiliateToastDismiss" />
  </div>
</template>

<script setup lang="ts">
import { countryOrigin } from '~~/shared/utils/hostRouting';
import { usAccountsActive } from '~~/shared/utils/usAccounts';
import { usStateByName } from '~~/shared/utils/usStates';
import type { SavedUsTakeHomeSettings } from '~/composables/useUsLivingCosts';
import { advertRateLine } from '~/helpers/jobComparisonView';
import { PROVIDER_ATTRIBUTION } from '~~/shared/utils/market-data';
import { Info } from 'lucide-vue-next';
import { computed, onMounted, watch } from 'vue';
import { calculateSalaryVerdict } from '~~/shared/utils/verdict';

const route = useRoute();
const { locale, t } = useI18n();

// 🚀 Inject the Engine
const {
  pending,
  marketLoading,
  resolving,
  showUserSelection,
  userSalary,
  displayTitle,
  country,
  location,
  searchTitle,
  jobType,
  contractType,
  currencySymbol,
  matchedTitle,
  matchedIdCode,
  isGenericFallback,
  matchedLocation,
  marketDataYear,
  industry,
  hasGovernmentData,
  hasJobsData,
  mcaScore,
  diffPercent,
  isUnderpaid,
  marketAverage,
  marketLow,
  marketHigh,
  regionalBasis,
  livePercentiles,
  liveSampleSize,
  liveBasis,
  economics,
  jobListings,
  histogramBuckets,
  histogramRange,
  histogramMaxCount,
  histogramTotalCount,
  meanSalary,
  jobsCount,
  dataProvider,
  handleAmbiguitySelect,
  isUnderpaidMarket,
  savedProfile,
  savedProfileState,
  savedSalary,
  savedSalaryRate,
  usEconomics,
  overrideSalary,
  tryAnotherFigure,
  useSavedSalary
} = await useLocationEngine();

// Signed in (openspec jobs-and-salary-pages): their own region beside the page's, and the job
// cards compared with them, after hydration only. Everyone else sees the page as before.
// their own take-home settings on a page for the country they live in; on the other country's,
// their pension or 401(k) % carried across with that country's usual settings otherwise
// (`takeHomeSettingsFor`, us-job-comparisons), as the job cards do
const savedSettingsFor = computed<'uk' | 'us' | 'default'>(() => {
  const home = savedProfile.value?.country;
  if (country.value === 'USA') {
    return home === 'usa' ? 'us' : 'default';
  }
  return home === 'usa' ? 'default' : 'uk';
});

// signed in and living in the US: their filing status and 401(k) on US pages. Living in the UK:
// their settings carried across (their pension % as a 401(k)), with no state of their own. Signed
// out: the page's defaults (single, no 401(k))
const savedUsSettings = computed<SavedUsTakeHomeSettings | null>(() => {
  const saved = savedProfile.value;
  if (saved?.country === 'uk') {
    return saved.abroadTakeHome ? { ...saved.abroadTakeHome, carried: true, home: null } : null;
  }
  if (saved?.country !== 'usa') {
    return null;
  }
  // on another state's page, their own state's figures go alongside (openspec us-take-home-living)
  const living = saved.place.living;
  const elsewhere = usEconomics.value && living.gss !== usEconomics.value.stateCode;
  return {
    filingStatus: saved.takeHome.filingStatus,
    retirement401kPct: saved.takeHome.retirement401kPct,
    home: elsewhere
      ? {
          name: living.name,
          stateCode: living.gss,
          rentAverage: saved.rent?.average ?? null,
          homeValueAverage: saved.homeValue?.average ?? null
        }
      : null
  };
});

const homeRegion = computed<string | null>(() => {
  // only when a living-costs section is shown with their own figures alongside, so the bar never
  // points at figures that aren't there
  if (savedProfile.value?.country === 'usa') {
    return savedUsSettings.value?.home?.name ?? null;
  }
  const living = savedProfile.value?.country === 'uk' ? savedProfile.value.place.living : null;
  const shown = economics.value && location.value;
  return shown && living && living.gss !== economics.value?.regionGss ? living.name : null;
});
const comparedJobs = useJobComparisons({
  country: () => country.value,
  title: () => searchTitle.value || displayTitle.value,
  soc: () => (isGenericFallback.value ? undefined : (matchedIdCode.value ?? undefined)),
  exact: () => jobListings.value,
  overrideSalary: () => overrideSalary.value
});
const jobsRateText = computed(() => {
  const baseline = comparedJobs.baseline.value;
  return comparedJobs.active.value && baseline?.rate
    ? advertRateLine(baseline.rate, baseline.advertCurrency, baseline.currency, t, locale.value)
    : '';
});

// UK consumer accounts (Platform decision 7), and US ones once their switch is on too (openspec
// us-accounts-profile), from the route's country, never the host
const publicConfig = useRuntimeConfig().public;
const consumerAccountsEnabled = publicConfig.consumerAccountsEnabled === true;
const usAccountsOn = usAccountsActive(publicConfig);
const showNowWhatCta = computed(
  () =>
    consumerAccountsEnabled &&
    (country.value === 'UK' || (country.value === 'USA' && usAccountsOn)) &&
    !pending.value &&
    (hasGovernmentData.value || hasJobsData.value)
);
// the profile's work place to start from: the UK region, or the US state the page is for
const ctaWorkRegionGss = computed(() =>
  country.value === 'USA'
    ? // the page's own state first: a state without its own figures matches 'National'
      (usStateByName(location.value)?.code ?? usStateByName(matchedLocation.value)?.code)
    : (economics.value?.regionGss ?? undefined)
);

// A new results page is a new page view: reset which affiliate cards count as seen. This runs
// in setup, before SectionNegotiation registers its cards, so it can't wipe this page's views.
useSeenAffiliateImpressions().resetSeenImpressions();

// Same baseline SectionNegotiation receives, so the toast and the grid agree on the verdict
const affiliateVerdict = computed(() =>
  calculateSalaryVerdict(userSalary.value, meanSalary.value || marketAverage.value)
);

const {
  copyKeys: affiliateToastCopy,
  isVisible: isAffiliateToastVisible,
  offer: affiliateToastOffer,
  onCtaClick: onAffiliateToastCta,
  onDismiss: onAffiliateToastDismiss
} = useAffiliateOfferToast({
  country,
  verdict: affiliateVerdict,
  isSettled: () =>
    !pending.value && !marketLoading.value && !resolving.value && !showUserSelection.value,
  hasResults: () => hasGovernmentData.value || hasJobsData.value
});

onMounted(() => {
  const { compare, ...remainingQuery } = route.query;
  if (Object.keys(remainingQuery).length > 0) {
    navigateTo(
      { path: route.path, query: compare ? { compare: compare } : undefined },
      { replace: true }
    );
  }
});

// Enrich the search log with post-search metrics once data arrives
const currentSearchId = useState<string>('currentSearchId');
const { updateSearchLog } = useUserLogging();

watch(
  [pending, marketLoading, currentSearchId],
  () => {
    if (pending.value || marketLoading.value) {
      return;
    }
    if (!currentSearchId.value) {
      return;
    }

    const hasData = hasGovernmentData.value || hasJobsData.value;

    updateSearchLog(currentSearchId.value, {
      mcaScore: typeof mcaScore.value?.score === 'number' ? mcaScore.value.score : null,
      marketAverage: typeof meanSalary.value === 'number' ? meanSalary.value : null,
      governmentAverage: typeof marketAverage.value === 'number' ? marketAverage.value : null,
      microPercentile:
        typeof mcaScore.value?.microPercentile === 'number' ? mcaScore.value.microPercentile : null,
      macroPercentile:
        typeof mcaScore.value?.macroPercentile === 'number' ? mcaScore.value.macroPercentile : null,
      livePercentile:
        typeof mcaScore.value?.livePercentile === 'number' ? mcaScore.value.livePercentile : null,
      searchSuccess: hasData,
      provider: dataProvider.value
    });

    // Clear to prevent duplicate triggers on re-renders
    currentSearchId.value = '';
  },
  { immediate: true }
);

// ** SEO **
// Absolute URLs come from the route's country, not the request host: ISR renders are host-blind
// (they baked `http://localhost` into cached og:image/JSON-LD before this)
const siteOrigin = countryOrigin(String(route.params.country), import.meta.dev);

useSeoMeta({
  title: () => {
    const locStr = location.value ? `${location.value}, ` : '';
    return t('meta.location.title', {
      displayTitle: displayTitle.value,
      locStr,
      country: country.value
    });
  },
  description: () => {
    const locStr = location.value || country.value;
    return t('meta.location.description', { displayTitle: displayTitle.value, locStr });
  },
  ogTitle: () => {
    const locStr = location.value ? `${location.value}, ` : '';
    return t('meta.location.ogTitle', {
      displayTitle: displayTitle.value,
      locStr,
      country: country.value
    });
  },
  ogDescription: () => {
    const locStr = location.value || country.value;
    return t('meta.location.ogDescription', { displayTitle: displayTitle.value, locStr });
  },
  ogImage: `${siteOrigin}/amiunderpaid-og.png`,
  twitterCard: 'summary',
  robots: () => {
    if (
      !resolving.value &&
      !marketLoading.value &&
      !hasGovernmentData.value &&
      !hasJobsData.value
    ) {
      return 'noindex';
    }
    return 'index, follow';
  }
});

useHead({
  script: [
    {
      type: 'application/ld+json',
      innerHTML: computed(() =>
        JSON.stringify({
          '@context': 'https://schema.org',
          '@type': 'BreadcrumbList',
          itemListElement: [
            { '@type': 'ListItem', position: 1, name: t('navbar.home'), item: siteOrigin },
            {
              '@type': 'ListItem',
              position: 2,
              name: t('meta.location.header.title', { displayTitle: displayTitle.value }),
              item: `${siteOrigin}${route.path}`
            },
            {
              '@type': 'ListItem',
              position: 3,
              name: displayTitle.value,
              item: `${siteOrigin}/salary/${route.params.title}/${route.params.country}`
            },
            {
              '@type': 'ListItem',
              position: 4,
              name: country.value,
              item: `${siteOrigin}/salary/${route.params.title}/${route.params.country}`
            },
            ...(location.value
              ? [
                  {
                    '@type': 'ListItem',
                    position: 5,
                    name: location.value,
                    item: `${siteOrigin}/salary/${route.params.title}/${route.params.country}/${route.params.location}`
                  }
                ]
              : [])
          ]
        })
      )
    }
  ]
});
</script>

<style scoped>
/* Modern utility to hide the physical scrollbar but keep native swipe functionality */
.hide-scrollbar::-webkit-scrollbar {
  display: none;
}
.hide-scrollbar {
  -ms-overflow-style: none;
  scrollbar-width: none;
}
</style>
