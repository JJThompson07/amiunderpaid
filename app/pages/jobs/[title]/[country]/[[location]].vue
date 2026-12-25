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
      :location="location"
      base-path="/jobs" />

    <div class="flex flex-wrap gap-2 justify-between items-end">
      <h1 class="relative text-3xl md:text-6xl text-white font-bold px-4 sm:whitespace-nowrap">
        {{ displayTitle }}
      </h1>
      <h2
        v-if="hasJobsData"
        class="relative sm:text-lg md:text-xl text-white font-bold px-4 sm:whitespace-nowrap">
        {{ $t('sections.jobs.count', { count: jobsCount }) }}
      </h2>
    </div>

    <div class="px-4">
      <BaseSearchForm mode="jobs" />
    </div>

    <AmICardNoData
      v-if="!pending && !loading && !hasJobsData"
      class="mx-4"
      :title="displayTitle"
      :location="location"
      :country="country"
      :heading="t('sections.jobs.no-results.heading')"
      :body="t('sections.jobs.no-results.body')"
      :show-button="false" />

    <div v-show="!pending && hasJobsData" class="relative flex flex-col gap-6 px-4 xl:px-0 mt-2">
      <div v-if="hasJobsData" class="flex flex-wrap gap-3 justify-between items-center">
        <NuxtLink
          :to="`/salary/${route.params.title}/${route.params.country}${location ? `/${route.params.location}` : ''}`"
          class="inline-flex items-center gap-2 w-fit px-4 py-2.5 text-sm font-medium text-primary-900 bg-primary-50 border border-primary-200 rounded-xl hover:bg-primary-100 hover:border-primary-300 transition-all duration-300">
          {{ $t('sections.jobs.view-salary-benchmark', { displayTitle }) }}
        </NuxtLink>

        <AmITabs
          v-if="!showCompared"
          v-model="sortMode"
          :options="sortOptions"
          bg-colour="bg-slate-200"
          text-colour="text-slate-500"
          hover-colour="hover:text-primary-400"
          button-colour="bg-primary-500"
          button-text-colour="text-white" />
      </div>

      <h3
        v-if="hasJobsData"
        class="relative text-xl md:text-2xl text-slate-900 font-bold sm:whitespace-nowrap px-1">
        <a
          :href="providerHref"
          target="_blank"
          rel="noopener noreferrer"
          class="text-primary-500 hover:text-primary-700 transition-colors duration-500 ease-in-out"
          >{{ $t('sections.jobs.jobs') }}</a
        >
        {{ providerAttribution }}
      </h3>

      <ClientOnly>
        <SectionJobsComparedSummary
          v-if="showCompared && compared.baseline.value"
          v-model:filter="compared.filter.value"
          v-model:sort-mode="compared.sortMode.value"
          :summary="compared.summary.value"
          :baseline="compared.baseline.value" />
      </ClientOnly>

      <div
        v-if="showCompared && !exactCards.length && !similarCards.length"
        class="flex flex-wrap items-center gap-3 p-4 text-sm bg-white rounded-2xl text-slate-600"
        data-testid="jobs-filter-empty">
        {{ $t('sections.jobs.compared.empty') }}
        <button
          type="button"
          class="font-bold text-primary-600 hover:text-primary-700"
          @click="compared.filter.value = 'all'">
          {{ $t('sections.jobs.compared.show-all') }}
        </button>
      </div>

      <div v-if="exactCards.length" class="flex flex-col gap-3" data-testid="jobs-tier-exact">
        <h4 class="text-lg md:text-xl text-slate-900 font-bold px-1">
          {{ $t('sections.jobs.tier.exact') }}
        </h4>
        <div class="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          <AmICardRole
            v-for="{ listing, comparison } in exactCards"
            :key="listing.id"
            :data-testid="`job-card-${listing.id}`"
            :data-job-id="listing.id"
            :title="listing.title"
            :company="listing.company.display_name"
            :contract="listing.contract_type"
            :schedule="listing.contract_time"
            :description="listing.description"
            :location="listing.location.display_name"
            :salary-min="listing.salary_min"
            :salary-max="listing.salary_max"
            :raw-salary="listing.raw_salary"
            :currency-symbol="currencySymbol"
            :url="listing.redirect_url"
            :comparison="comparison" />
        </div>
      </div>

      <div v-if="similarCards.length" class="flex flex-col gap-3" data-testid="jobs-tier-similar">
        <h4 class="text-lg md:text-xl text-slate-900 font-bold px-1">
          {{ $t('sections.jobs.tier.similar') }}
        </h4>
        <div class="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          <AmICardRole
            v-for="{ listing, comparison } in similarCards"
            :key="listing.id"
            :data-testid="`job-card-${listing.id}`"
            :data-job-id="listing.id"
            :title="listing.title"
            :company="listing.company.display_name"
            :contract="listing.contract_type"
            :schedule="listing.contract_time"
            :description="listing.description"
            :location="listing.location.display_name"
            :salary-min="listing.salary_min"
            :salary-max="listing.salary_max"
            :raw-salary="listing.raw_salary"
            :currency-symbol="currencySymbol"
            :url="listing.redirect_url"
            :comparison="comparison" />
        </div>
      </div>
    </div>

    <ClientOnly>
      <AmILoader v-if="pending || loading" :message="$t('common.searching')" />
    </ClientOnly>
  </div>
</template>

<script setup lang="ts">
import type { AdvertComparison } from '~~/shared/utils/jobComparison';
import { type JobListing, PROVIDER_ATTRIBUTION } from '~~/shared/utils/market-data';
import { countryOrigin } from '~~/shared/utils/hostRouting';
import { onMounted } from 'vue';

const route = useRoute();
const { t } = useI18n();

const {
  pending,
  loading,
  displayTitle,
  country,
  location,
  sortMode,
  searchTitle,
  exactListings,
  similarListings,
  govIdCode,
  sortedExactListings,
  sortedSimilarListings,
  hasJobsData,
  jobsCount,
  dataProvider
} = await useJobSearchEngine();

// Signed in with a saved salary (openspec jobs-and-salary-pages): every advert compared with the
// user, after hydration only. The server render and anyone else get the cards exactly as before.
const compared = useJobComparisons({
  country: () => country.value,
  title: () => searchTitle.value,
  soc: () => govIdCode.value,
  exact: () => exactListings.value,
  similar: () => similarListings.value
});
const mounted = ref(false);
onMounted(() => {
  mounted.value = true;
});
const showCompared = computed(() => mounted.value && compared.active.value);

type JobCard = { listing: JobListing; comparison: AdvertComparison | null };
const guestCards = (listings: JobListing[]): JobCard[] =>
  listings.map((listing) => ({ listing, comparison: null }));
const exactCards = computed<JobCard[]>(() =>
  showCompared.value ? compared.exact.value : guestCards(sortedExactListings.value)
);
const similarCards = computed<JobCard[]>(() =>
  showCompared.value ? compared.similar.value : guestCards(sortedSimilarListings.value)
);

const currencySymbol = computed<string>(() => (country.value === 'USA' ? '$' : '£'));

// Mirrors the provider-attribution link on the salary results page.
const providerHref = computed<string>(() => PROVIDER_ATTRIBUTION[dataProvider.value].href);
const providerAttribution = computed<string>(() =>
  t(PROVIDER_ATTRIBUTION[dataProvider.value].labelKey)
);

const sortOptions = computed(() => [
  { label: t('sections.jobs.sort.relevance'), value: 'relevance' },
  { label: t('sections.jobs.sort.salary_max'), value: 'salary_max' },
  { label: t('sections.jobs.sort.salary_min'), value: 'salary_min' }
]);

onMounted(() => {
  const { sort, ...remainingQuery } = route.query;
  if (Object.keys(remainingQuery).length > 0) {
    navigateTo({ path: route.path, query: sort ? { sort: sort } : undefined }, { replace: true });
  }
});

// ** SEO **
// Absolute URLs come from the route's country, not the request host: ISR renders are host-blind
// (they baked `http://localhost` into cached og:image/JSON-LD before this)
const siteOrigin = countryOrigin(String(route.params.country), import.meta.dev);

useSeoMeta({
  title: () => {
    const locStr = location.value ? `${location.value}, ` : '';
    return t('meta.jobs.title', {
      displayTitle: displayTitle.value,
      locStr,
      country: country.value
    });
  },
  description: () => {
    const locStr = location.value || country.value;
    return t('meta.jobs.description', { displayTitle: displayTitle.value, locStr });
  },
  ogTitle: () => {
    const locStr = location.value ? `${location.value}, ` : '';
    return t('meta.jobs.ogTitle', { displayTitle: displayTitle.value, locStr });
  },
  ogDescription: () => {
    const locStr = location.value || country.value;
    return t('meta.jobs.ogDescription', { displayTitle: displayTitle.value, locStr });
  },
  ogImage: `${siteOrigin}/amiunderpaid-og.png`,
  twitterCard: 'summary',
  robots: () =>
    !pending.value && !loading.value && !hasJobsData.value ? 'noindex' : 'index, follow'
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
              name: t('navbar.jobs'),
              item: `${siteOrigin}/jobs`
            },
            {
              '@type': 'ListItem',
              position: 3,
              name: displayTitle.value,
              item: `${siteOrigin}/jobs/${route.params.title}/${route.params.country}`
            },
            ...(location.value
              ? [
                  {
                    '@type': 'ListItem',
                    position: 4,
                    name: location.value,
                    item: `${siteOrigin}${route.path}`
                  }
                ]
              : [])
          ]
        })
      )
    },
    {
      type: 'application/ld+json',
      innerHTML: computed(() =>
        JSON.stringify({
          '@context': 'https://schema.org',
          '@type': 'ItemList',
          itemListElement: [...sortedExactListings.value, ...sortedSimilarListings.value].map(
            (listing, index) => ({
              '@type': 'ListItem',
              position: index + 1,
              url: listing.redirect_url,
              name: listing.title
            })
          )
        })
      )
    }
  ]
});
</script>
