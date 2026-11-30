<template>
  <div
    class="flex flex-col p-6 bg-white border shadow-sm rounded-3xl border-slate-200"
    :data-testid="`plan-${family}`">
    <h2 class="text-xl font-black text-slate-900">
      {{ $t(`developers.pricing.families.${family}.name`) }}
    </h2>
    <p class="mt-1 text-sm text-slate-500">
      {{ $t(`developers.pricing.families.${family}.blurb`) }}
    </p>

    <label v-if="levels.length > 1" class="block mt-5">
      <span class="text-xs font-bold tracking-wider uppercase text-slate-500">
        {{ $t('developers.pricing.level') }}
      </span>
      <select
        v-model="selected"
        class="w-full px-3 py-2 mt-1 text-sm bg-white border rounded-lg border-slate-200">
        <option v-for="level in levels" :key="level.level" :value="level.level">
          {{ $t('developers.pricing.included', { count: formatCount(level.monthlyIncluded) }) }}
        </option>
      </select>
    </label>

    <p class="mt-5 text-3xl font-black text-slate-900">
      <template v-if="family === 'enterprise'">{{ $t('developers.pricing.contact') }}</template>
      <template v-else-if="!current.priceGbp">{{ $t('developers.pricing.free') }}</template>
      <template v-else>{{
        $t('developers.pricing.per-month', { price: current.priceGbp })
      }}</template>
    </p>

    <ul class="flex-1 mt-5 space-y-2 text-sm text-slate-700">
      <li>
        {{
          current.monthlyIncluded === null
            ? $t('developers.pricing.unlimited')
            : $t('developers.pricing.included', { count: formatCount(current.monthlyIncluded) })
        }}
      </li>
      <li>{{ $t('developers.pricing.rps', { rps: current.rps }) }}</li>
      <li>{{ $t('developers.pricing.keys', { count: current.maxKeys }, current.maxKeys) }}</li>
      <li v-if="family === 'free'">{{ $t('developers.pricing.hard-stop') }}</li>
      <li v-else-if="family !== 'enterprise'">
        {{ $t('developers.pricing.overage', { rate: overageGbpPer1000 }) }}
      </li>
    </ul>

    <slot :level="current.level" />
  </div>
</template>

<script setup lang="ts">
import type { PropType } from 'vue';
import type { PlanSummary } from '~~/server/api/developer/plans.get';

const props = defineProps({
  family: { type: String as PropType<PlanSummary['family']>, required: true },
  levels: { type: Array as PropType<PlanSummary[]>, required: true },
  overageGbpPer1000: { type: Number, required: true }
});

const selected = ref(props.levels[0]?.level);
const current = computed<PlanSummary>(
  () => props.levels.find((level) => level.level === selected.value) ?? props.levels[0]!
);

const formatCount = (count: number | null): string => (count ?? 0).toLocaleString('en-GB');
</script>
