<template>
  <div class="min-h-screen pt-24 pb-12 bg-slate-50">
    <SectionSharedBackdrop bg-from="from-slate-900/15" />
    <div class="max-w-3xl px-4 mx-auto relative">
      <div class="mb-12 text-center">
        <h1 class="text-3xl font-black text-slate-900 md:text-4xl">
          {{ $t('data-sources.heading') }}
        </h1>
        <p class="mt-4 text-lg text-slate-500">
          {{ $t('data-sources.description') }}
        </p>
      </div>

      <div class="grid grid-cols-1 gap-6 md:grid-cols-2">
        <!-- Source 1: the country's live job board (Reed UK, Jooble US) -->
        <div class="p-6 bg-white border border-slate-200 shadow-sm rounded-2xl relative">
          <div
            class="absolute top-0 right-0 px-3 py-1 bg-secondary-100 text-secondary-700 text-xs font-bold uppercase tracking-wider rounded-bl-xl flex items-center gap-1 animate-pulse">
            {{ $t('common.live-data') }}
          </div>
          <div
            class="w-10 h-10 flex items-center justify-center rounded-lg bg-secondary-50 text-secondary-600 mb-4">
            <Search class="w-6 h-6" />
          </div>
          <h3 class="text-lg font-bold text-slate-900">{{ $t('data-sources.live.heading') }}</h3>
          <p class="mt-2 text-sm text-slate-500">
            {{ $t('data-sources.live.body') }}
          </p>
        </div>

        <!-- Source 2: ONS -->
        <div class="p-6 bg-white border border-slate-200 shadow-sm rounded-2xl">
          <div
            class="w-10 h-10 flex items-center justify-center rounded-lg bg-secondary-50 text-primary-600 mb-4">
            <Building2 class="w-6 h-6" />
          </div>
          <h3 class="text-lg font-bold text-slate-900">{{ $t('data-sources.ons.heading') }}</h3>
          <p class="mt-2 text-sm text-slate-500">
            {{ $t('data-sources.ons.body') }}
          </p>
        </div>

        <!-- Source 3: BLS -->
        <div class="p-6 bg-white border border-slate-200 shadow-sm rounded-2xl">
          <div
            class="w-10 h-10 flex items-center justify-center rounded-lg bg-secondary-50 text-secondary-600 mb-4">
            <Flag class="w-6 h-6" />
          </div>
          <h3 class="text-lg font-bold text-slate-900">{{ $t('data-sources.bls.heading') }}</h3>
          <p class="mt-2 text-sm text-slate-500">
            {{ $t('data-sources.bls.body') }}
          </p>
        </div>

        <!-- Source 4: industry trends (ONS AWE by industry, BLS CES) -->
        <div class="p-6 bg-white border border-slate-200 shadow-sm rounded-2xl">
          <div
            class="w-10 h-10 flex items-center justify-center rounded-lg bg-secondary-50 text-primary-600 mb-4">
            <TrendingUp class="w-6 h-6" />
          </div>
          <h3 class="text-lg font-bold text-slate-900">{{ $t('data-sources.trends.heading') }}</h3>
          <p class="mt-2 text-sm text-slate-500">
            {{ $t('data-sources.trends.body') }}
          </p>
        </div>

        <!-- Source 5: Coming Soon -->
        <div
          class="p-6 bg-slate-50 border border-slate-200 border-dashed shadow-none rounded-2xl opacity-75">
          <div
            class="w-10 h-10 flex items-center justify-center rounded-lg bg-slate-200 text-slate-500 mb-4">
            <Users class="w-6 h-6" />
          </div>
          <h3 class="text-lg font-bold text-slate-700">{{ $t('data-sources.crowd.heading') }}</h3>
          <p class="mt-2 text-sm text-slate-500">
            <span
              class="font-bold text-secondary-600 uppercase text-2xs tracking-wide bg-secondary-50 px-2 py-0.5 rounded-full mr-1"
              >{{ $t('common.coming-soon') }}</span
            >
            {{ $t('data-sources.crowd.body') }}
          </p>
        </div>
      </div>

      <div class="mt-12 p-6 bg-slate-100 rounded-xl text-center">
        <p class="text-sm font-medium text-slate-600">
          {{ $t('data-sources.db-update') }}
          <span class="font-bold text-secondary-600">{{
            new Date(2026, 1).toLocaleDateString(locale, {
              year: 'numeric',
              month: 'long'
            })
          }}</span>
        </p>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
// ** imports **
import { Building2, Flag, Search, TrendingUp, Users } from 'lucide-vue-next';
const { locale, t } = useI18n();
useSeoMeta({
  title: t('meta.data-sources.title'),
  description: t('meta.data-sources.description')
});
</script>
