<template>
  <!-- The CV score out of 100 as a ring (openspec cv-score): the number is the label, the arc only
       shows it, so the ring is hidden from screen readers and the number is read instead. The
       `card` variant is the dashboard's smaller ring on a white card (openspec dashboard). -->
  <div
    class="relative grid place-items-center shrink-0"
    :class="card ? 'w-24 h-24' : 'w-32 h-32'"
    :title="$t('account.cv-score.hero.ring-title', { score: total })"
    :data-testid="card ? 'cv-score-card-ring' : 'cv-score-ring'">
    <svg viewBox="0 0 120 120" class="absolute inset-0 w-full h-full -rotate-90" aria-hidden="true">
      <circle
        cx="60"
        cy="60"
        :r="RADIUS"
        fill="none"
        stroke-width="10"
        :class="card ? 'stroke-slate-200' : 'stroke-white/20'" />
      <circle
        cx="60"
        cy="60"
        :r="RADIUS"
        fill="none"
        stroke-width="10"
        stroke-linecap="round"
        class="transition-all duration-700"
        :class="card ? 'stroke-primary-600' : 'stroke-white'"
        :stroke-dasharray="CIRCUMFERENCE"
        :stroke-dashoffset="ringOffset(total, CIRCUMFERENCE)" />
    </svg>
    <div class="text-center">
      <p
        class="font-black leading-none tabular-nums"
        :class="card ? 'text-2xl text-slate-900' : 'text-4xl text-white'"
        :data-testid="card ? 'cv-score-card-total' : 'cv-score-total'">
        {{ total }}
      </p>
      <p v-if="!card" class="mt-1 text-xs font-semibold text-white/80">
        {{ $t('account.cv-score.hero.out-of') }}
      </p>
    </div>
  </div>
</template>

<script setup lang="ts">
import type { PropType } from 'vue';
import { ringOffset } from '~/helpers/cvScoreView';

const props = defineProps({
  total: { type: Number, required: true },
  variant: { type: String as PropType<'hero' | 'card'>, default: 'hero' }
});

const card = computed(() => props.variant === 'card');
const RADIUS = 52;
const CIRCUMFERENCE = Number((2 * Math.PI * RADIUS).toFixed(1));
</script>
