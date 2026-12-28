<template>
  <div class="min-h-screen pt-24 pb-12 bg-slate-50">
    <SectionSharedBackdrop bg-from="from-slate-900/15" />
    <div class="max-w-4xl px-4 mx-auto relative">
      <div class="mb-12 text-center">
        <h1 class="text-3xl font-black text-slate-900 md:text-4xl">
          {{ $t('data-sources.heading') }}
        </h1>
        <p class="mt-4 text-lg text-slate-500">
          {{ $t('data-sources.description') }}
        </p>
      </div>

      <section v-for="group in groups" :key="group.id" class="mb-12">
        <h2 class="mb-4 text-xl font-bold text-slate-900">
          {{ $t(`data-sources.groups.${group.id}`) }}
        </h2>
        <div class="grid grid-cols-1 gap-6 md:grid-cols-2">
          <!-- Each card's id is the anchor the Living costs source lines link to -->
          <article
            v-for="source in group.sources"
            :id="source.id"
            :key="source.id"
            class="relative flex flex-col p-6 bg-white border border-slate-200 shadow-sm rounded-2xl scroll-mt-24"
            :data-testid="`data-source-${source.id}`">
            <div
              v-if="source.live"
              class="absolute top-0 right-0 px-3 py-1 bg-secondary-100 text-secondary-700 text-xs font-bold uppercase tracking-wider rounded-bl-xl">
              {{ $t('common.live-data') }}
            </div>
            <div
              class="w-10 h-10 flex items-center justify-center rounded-lg bg-secondary-50 text-primary-600 mb-4">
              <component :is="source.icon" class="w-6 h-6" aria-hidden="true" />
            </div>
            <h3 class="text-lg font-bold text-slate-900">
              {{ $t(`data-sources.sources.${source.id}.heading`) }}
            </h3>
            <p class="mt-2 text-sm text-slate-500">
              {{ $t(`data-sources.sources.${source.id}.body`) }}
            </p>
            <p class="mt-2 text-xs text-slate-400">
              {{
                $t('data-sources.updated', {
                  cadence: $t(`data-sources.sources.${source.id}.cadence`)
                })
              }}
            </p>
            <p class="mt-3 text-xs text-slate-500" :class="{ 'flex-1': !source.modified }">
              {{ $t(`data-sources.sources.${source.id}.attribution`) }}
            </p>
            <!-- a reused source we've changed says so (ESCO's licence asks for it) -->
            <p
              v-if="source.modified"
              class="mt-1 text-xs text-slate-500 flex-1"
              :data-testid="`data-source-${source.id}-modified`">
              {{ $t(`data-sources.sources.${source.id}.modified`) }}
            </p>
            <a
              :href="source.href"
              target="_blank"
              rel="noopener noreferrer"
              class="mt-3 self-start text-xs font-bold text-primary-600 hover:underline">
              {{ $t('data-sources.visit') }}
            </a>
          </article>
        </div>
      </section>

      <div
        class="mb-12 p-6 bg-slate-50 border border-slate-200 border-dashed rounded-2xl opacity-75">
        <h3 class="text-lg font-bold text-slate-700">{{ $t('data-sources.crowd.heading') }}</h3>
        <p class="mt-2 text-sm text-slate-500">
          <span
            class="font-bold text-secondary-600 uppercase text-2xs tracking-wide bg-secondary-50 px-2 py-0.5 rounded-full mr-1"
            >{{ $t('common.coming-soon') }}</span
          >
          {{ $t('data-sources.crowd.body') }}
        </p>
      </div>

      <section class="mb-12 p-6 bg-slate-100 rounded-xl" data-testid="data-sources-licence">
        <h2 class="text-lg font-bold text-slate-900">{{ $t('data-sources.licence.heading') }}</h2>
        <p class="mt-2 text-sm text-slate-600">{{ $t('data-sources.licence.body') }}</p>
        <p v-if="consumerAccountsEnabled" class="mt-2 text-sm text-slate-600">
          {{ $t('data-sources.licence.esco') }}
        </p>
        <p v-if="usAccountsOn" class="mt-2 text-sm text-slate-600" data-testid="data-sources-onet">
          {{ $t('data-sources.licence.onet') }}
          <a
            :href="CC_BY_URL"
            target="_blank"
            rel="noopener noreferrer"
            class="font-bold text-primary-600 hover:underline">
            {{ $t('data-sources.licence.cc-by') }}
          </a>
        </p>
        <a
          :href="OGL_URL"
          target="_blank"
          rel="noopener noreferrer"
          class="inline-block mt-2 text-sm font-bold text-primary-600 hover:underline">
          {{ $t('data-sources.licence.ogl') }}
        </a>
      </section>

      <AmIBenchmarkMyRoleCta placement="data-sources" variant="panel" />
    </div>
  </div>
</template>

<script setup lang="ts">
import type { Component } from 'vue';
import {
  Banknote,
  Building2,
  Calculator,
  Flag,
  Home,
  Landmark,
  Layers,
  Search,
  TrendingUp
} from 'lucide-vue-next';
import { PROVIDER_ATTRIBUTION } from '~~/shared/utils/market-data';
import { usAccountsActive } from '~~/shared/utils/usAccounts';

type Source = {
  id: string;
  icon: Component;
  href: string;
  live?: boolean;
  /** We've changed the data: the card adds `sources.<id>.modified`. */
  modified?: boolean;
  /** Shown only while the logged-in consumer section is switched on. */
  consumerAccounts?: boolean;
  /** Shown only while US accounts are switched on too (openspec us-accounts-profile). */
  usAccounts?: boolean;
};

const OGL_URL = 'https://www.nationalarchives.gov.uk/doc/open-government-licence/version/3/';
const CC_BY_URL = 'https://creativecommons.org/licenses/by/4.0/';

// The anchors (`id`) are part of the Living costs cards' source links: keep them stable
const GROUPS: { id: 'uk' | 'usa'; sources: Source[] }[] = [
  {
    id: 'uk',
    sources: [
      {
        id: 'ashe',
        icon: Building2,
        href: 'https://www.ons.gov.uk/employmentandlabourmarket/peopleinwork/earningsandworkinghours'
      },
      {
        id: 'earn03',
        icon: TrendingUp,
        href: 'https://www.ons.gov.uk/employmentandlabourmarket/peopleinwork/earningsandworkinghours/datasets/averageweeklyearningsbyindustryearn03'
      },
      {
        id: 'cpih',
        icon: TrendingUp,
        href: 'https://www.ons.gov.uk/economy/inflationandpriceindices'
      },
      {
        id: 'private-rents',
        icon: Home,
        href: 'https://www.ons.gov.uk/economy/inflationandpriceindices/bulletins/privaterentandhousepricesuk/latest'
      },
      {
        id: 'house-prices',
        icon: Landmark,
        href: 'https://www.gov.uk/government/collections/uk-house-price-index-reports'
      },
      {
        id: 'tax-rates',
        icon: Calculator,
        href: 'https://www.gov.uk/guidance/rates-and-thresholds-for-employers-2026-to-2027'
      },
      { id: 'reed', icon: Search, href: PROVIDER_ATTRIBUTION.reed.href, live: true },
      // ESCO skills joined to UK SOC units (openspec skills-data-import): only the user section
      // shows ESCO-derived data, so its credit waits for the same switch
      {
        id: 'esco',
        icon: Layers,
        href: 'https://esco.ec.europa.eu/',
        modified: true,
        consumerAccounts: true
      }
    ]
  },
  {
    id: 'usa',
    sources: [
      { id: 'bls-oews', icon: Flag, href: 'https://www.bls.gov/oes/' },
      { id: 'bls-ces', icon: TrendingUp, href: 'https://www.bls.gov/ces/' },
      // living costs on US salary pages (openspec us-take-home-living): shown always, so the
      // cached pages' source links land on a card
      {
        id: 'census-acs',
        icon: Home,
        href: 'https://www.census.gov/programs-surveys/acs'
      },
      { id: 'bls-cpi', icon: TrendingUp, href: 'https://www.bls.gov/cpi/' },
      { id: 'us-tax-rates', icon: Calculator, href: 'https://www.irs.gov/' },
      { id: 'jooble', icon: Search, href: PROVIDER_ATTRIBUTION.jooble.href, live: true },
      // the dollar/pound rate for accounts paid in another currency (openspec exchange-rates):
      // the ECB asks to be cited and for a derived rate to say so
      {
        id: 'ecb-fx',
        icon: Banknote,
        href: 'https://data.ecb.europa.eu/',
        modified: true,
        usAccounts: true
      },
      // the link that gives US job groups ESCO skills (openspec us-cv-skills): O*NET's CC BY 4.0
      // terms ask for the USDOL/ETA credit and a note of what we changed
      {
        id: 'onet-crosswalk',
        icon: Layers,
        href: 'https://www.onetcenter.org/crosswalks.html',
        modified: true,
        usAccounts: true
      }
    ]
  }
];

const publicConfig = useRuntimeConfig().public;
const consumerAccountsEnabled = publicConfig.consumerAccountsEnabled === true;
const usAccountsOn = usAccountsActive(publicConfig);
const groups = GROUPS.map((group) => ({
  ...group,
  sources: group.sources.filter(
    (source) =>
      (!source.consumerAccounts || consumerAccountsEnabled) && (!source.usAccounts || usAccountsOn)
  )
}));

const { t } = useI18n();
useSeoMeta({
  title: t('meta.data-sources.title'),
  description: t('meta.data-sources.description')
});
</script>
