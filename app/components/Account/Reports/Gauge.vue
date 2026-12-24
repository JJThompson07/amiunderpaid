<template>
  <!-- The score as a half-circle (openspec report-framework): the number is drawn inside, and the
       whole gauge is one labelled image. `onDark` is the public page's teal panel. -->
  <svg
    viewBox="0 0 200 120"
    class="w-full"
    role="img"
    :aria-label="$t('account.reports.gauge.label', { total })"
    data-testid="report-gauge">
    <path
      :d="ARC"
      fill="none"
      :stroke="onDark ? 'rgb(255 255 255 / 0.2)' : '#e2e8f0'"
      stroke-width="16"
      stroke-linecap="round" />
    <path
      :d="ARC"
      fill="none"
      :stroke="onDark ? '#ffffff' : '#1cabb0'"
      stroke-width="16"
      stroke-linecap="round"
      class="transition-all duration-700"
      :stroke-dasharray="LENGTH"
      :stroke-dashoffset="offset" />
    <text
      x="100"
      y="92"
      text-anchor="middle"
      font-size="40"
      font-weight="900"
      :fill="onDark ? '#ffffff' : '#0f172a'"
      data-testid="report-gauge-total">
      {{ total }}
    </text>
    <text
      x="100"
      y="112"
      text-anchor="middle"
      font-size="11"
      font-weight="700"
      :fill="onDark ? '#cef9f6' : '#64748b'">
      {{ $t('account.reports.gauge.out-of') }}
    </text>
  </svg>
</template>

<script setup lang="ts">
const props = defineProps({
  total: { type: Number, required: true },
  onDark: { type: Boolean, default: false }
});

const ARC = 'M20 100 A80 80 0 0 1 180 100';
const LENGTH = Number((Math.PI * 80).toFixed(2));
const offset = computed(() => {
  const share = Math.min(1, Math.max(0, props.total / 100));
  return Number((LENGTH * (1 - share)).toFixed(2));
});
</script>
