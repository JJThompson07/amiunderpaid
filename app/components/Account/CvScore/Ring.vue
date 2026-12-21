<template>
  <!-- The CV score out of 100 as a ring (openspec cv-score): the number is the label, the arc only
       shows it, so the ring is hidden from screen readers and the number is read instead. -->
  <div
    class="relative grid w-32 h-32 place-items-center"
    :title="$t('account.cv-score.hero.ring-title', { score: total })"
    data-testid="cv-score-ring">
    <svg viewBox="0 0 120 120" class="absolute inset-0 w-full h-full -rotate-90" aria-hidden="true">
      <circle cx="60" cy="60" :r="RADIUS" fill="none" stroke-width="10" class="stroke-white/20" />
      <circle
        cx="60"
        cy="60"
        :r="RADIUS"
        fill="none"
        stroke-width="10"
        stroke-linecap="round"
        class="transition-all duration-700 stroke-white"
        :stroke-dasharray="CIRCUMFERENCE"
        :stroke-dashoffset="ringOffset(total, CIRCUMFERENCE)" />
    </svg>
    <div class="text-center">
      <p
        class="text-4xl font-black leading-none text-white tabular-nums"
        data-testid="cv-score-total">
        {{ total }}
      </p>
      <p class="mt-1 text-xs font-semibold text-white/80">
        {{ $t('account.cv-score.hero.out-of') }}
      </p>
    </div>
  </div>
</template>

<script setup lang="ts">
import { ringOffset } from '~/helpers/cvScoreView';

defineProps({ total: { type: Number, required: true } });

const RADIUS = 52;
const CIRCUMFERENCE = Number((2 * Math.PI * RADIUS).toFixed(1));
</script>
