<template>
  <div class="max-w-6xl px-4 py-12 mx-auto">
    <div class="max-w-2xl mx-auto text-center">
      <h1 class="text-3xl md:text-4xl font-black text-slate-900">
        {{ $t('developers.pricing.title') }}
      </h1>
      <p class="mt-3 text-slate-600">{{ $t('developers.pricing.subtitle') }}</p>
      <p
        v-if="data && !data.checkoutEnabled"
        class="inline-block px-3 py-1 mt-4 text-xs font-bold rounded-full bg-primary-100 text-primary-700">
        {{ $t('developers.pricing.coming-soon') }}
      </p>
    </div>

    <div v-if="data" class="grid gap-6 mt-12 md:grid-cols-2 lg:grid-cols-4">
      <DeveloperPlanCard
        v-for="family in FAMILIES"
        :key="family"
        :family="family"
        :levels="data.plans.filter((plan) => plan.family === family)"
        :overage-gbp-per1000="data.overageGbpPer1000">
        <template #default>
          <a
            v-if="family === 'enterprise'"
            href="mailto:support@amiunderpaid.com?subject=BenchmarkMyRole%20API%20Enterprise"
            class="block px-4 py-3 mt-6 text-sm font-bold text-center border rounded-lg border-slate-300 hover:bg-slate-50">
            {{ $t('developers.pricing.contact') }}
          </a>
          <NuxtLink
            v-else-if="family === 'free' || data.checkoutEnabled"
            to="/signup"
            class="block px-4 py-3 mt-6 text-sm font-bold text-center text-white rounded-lg bg-primary-600 hover:bg-primary-700">
            {{
              $t(family === 'free' ? 'developers.pricing.start-free' : 'developers.pricing.choose')
            }}
          </NuxtLink>
        </template>
      </DeveloperPlanCard>
    </div>

    <p class="mt-10 text-xs text-center text-slate-500">{{ $t('developers.pricing.vat') }}</p>
    <p class="mt-2 text-xs text-center text-slate-500">{{ $t('developers.pricing.billing') }}</p>
  </div>
</template>

<script setup lang="ts">
import type { PlansResponse } from '~~/server/api/developer/plans.get';

definePageMeta({ layout: 'developer' });
const { t } = useI18n();
useHead({ title: () => t('developers.meta.pages.pricing') });

const FAMILIES = ['free', 'hobby', 'team', 'enterprise'] as const;
const { data } = await useFetch<PlansResponse>('/api/developer/plans');
</script>
