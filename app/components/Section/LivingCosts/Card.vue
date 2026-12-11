<template>
  <div
    class="flex flex-col gap-3 p-4 md:p-5 bg-white border border-slate-200 rounded-2xl shadow-sm"
    :data-testid="`living-costs-${testId}`">
    <div class="flex items-center gap-2">
      <div class="p-1.5 bg-primary-50 rounded-lg text-primary-600">
        <component :is="icon" class="w-4 h-4" aria-hidden="true" />
      </div>
      <h3 class="text-xs font-bold text-slate-500 uppercase tracking-wide">{{ title }}</h3>
    </div>

    <div class="flex flex-col gap-1 flex-1">
      <slot />
    </div>

    <p v-if="note" class="text-2xs text-slate-500" :data-testid="`living-costs-${testId}-note`">
      {{ note }}
    </p>

    <NuxtLink
      :to="`/data-sources#${sourceAnchor}`"
      class="text-2xs text-slate-400 hover:text-primary-600 hover:underline transition-colors">
      {{ $t('living-costs.source', { dataset: sourceDataset, period: sourcePeriod }) }}
    </NuxtLink>
  </div>
</template>

<script setup lang="ts">
import type { Component } from 'vue';

defineProps<{
  title: string;
  icon: Component;
  testId: string;
  /** Anchor on /data-sources, e.g. `house-prices`. */
  sourceAnchor: string;
  sourceDataset: string;
  sourcePeriod: string;
  /** E.g. the "estimated" note when the pay figure isn't a published regional one. */
  note?: string | null;
}>();
</script>
