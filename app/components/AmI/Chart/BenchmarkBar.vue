<template>
  <!-- A value against three benchmark marks (openspec us-accounts-profile, design Decision 5): the
       marks sit inside the bar, so a value beyond an end mark shows past it, not at it. Every
       word comes in as a prop, so any card can use it in its own language and currency. -->
  <div v-if="layout" data-testid="benchmark-bar">
    <div
      role="meter"
      :aria-label="label"
      :aria-valuenow="salary"
      :aria-valuemin="Math.min(lowValue as number, salary)"
      :aria-valuemax="Math.max(highValue as number, salary)"
      :aria-valuetext="formatter(salary)"
      class="relative h-3 rounded-full"
      :class="trackClass">
      <span
        v-for="mark in marks"
        :key="mark.key"
        aria-hidden="true"
        class="absolute top-1/2 w-0.5 h-4 -translate-x-1/2 -translate-y-1/2 bg-slate-400"
        :style="{ left: `${mark.pct}%` }" />
      <span
        aria-hidden="true"
        class="absolute w-4 h-4 -translate-x-1/2 -translate-y-1/2 border-2 border-white rounded-full shadow top-1/2"
        :class="dotClass"
        :style="{ left: `${layout.position}%` }"
        data-testid="benchmark-bar-dot" />
    </div>
    <div class="relative mt-2 text-xs h-9 text-slate-500" aria-hidden="true">
      <span
        v-for="mark in marks"
        :key="mark.key"
        class="absolute"
        :class="mark.align"
        :style="{ left: `${mark.pct}%` }"
        :data-testid="`benchmark-bar-${mark.key}`">
        {{ mark.label }}<br />
        <b>{{ formatter(mark.value) }}</b>
      </span>
    </div>
    <p
      v-if="callout"
      class="mt-1 text-xs font-bold text-slate-700"
      data-testid="benchmark-bar-callout">
      {{ callout }}
    </p>
  </div>
</template>

<script setup lang="ts">
import { computed } from 'vue';
import type { PropType } from 'vue';
import { payBarLayout } from '~~/shared/utils/consumerPay';

const props = defineProps({
  lowValue: { type: Number as PropType<number | null>, default: null },
  midValue: { type: Number, required: true },
  highValue: { type: Number as PropType<number | null>, default: null },
  salary: { type: Number, required: true },
  lowLabel: { type: String, required: true },
  midLabel: { type: String, required: true },
  highLabel: { type: String, required: true },
  /** Where each mark sits on the bar, as a percentage. */
  lowPct: { type: Number, default: 12 },
  midPct: { type: Number, default: 50 },
  highPct: { type: Number, default: 88 },
  trackClass: {
    type: String,
    default: 'bg-linear-to-r from-negative-100 via-slate-100 to-positive-100'
  },
  dotClass: { type: String, default: 'bg-secondary-900' },
  formatter: {
    type: Function as PropType<(value: number) => string>,
    default: (value: number): string => String(value)
  },
  /** Shown under the bar when the value is below the low mark or above the high one. */
  belowLowText: { type: String, default: '' },
  aboveHighText: { type: String, default: '' },
  /** What the meter measures, for screen readers. */
  label: { type: String, required: true }
});

// null when the marks can't draw a bar: the component then renders nothing
const layout = computed(() =>
  payBarLayout({
    low: props.lowValue,
    mid: props.midValue,
    high: props.highValue,
    salary: props.salary,
    lowPct: props.lowPct,
    midPct: props.midPct,
    highPct: props.highPct
  })
);

// end labels lean inward so they stay inside a narrow card
const marks = computed(() => [
  {
    key: 'low',
    pct: props.lowPct,
    label: props.lowLabel,
    value: props.lowValue as number,
    align: '-translate-x-1/4'
  },
  {
    key: 'mid',
    pct: props.midPct,
    label: props.midLabel,
    value: props.midValue,
    align: '-translate-x-1/2 text-center'
  },
  {
    key: 'high',
    pct: props.highPct,
    label: props.highLabel,
    value: props.highValue as number,
    align: '-translate-x-3/4 text-right'
  }
]);

const callout = computed(() => {
  if (layout.value?.zone === 'below_low') {
    return props.belowLowText;
  }
  return layout.value?.zone === 'above_high' ? props.aboveHighText : '';
});
</script>
