<template>
  <!-- The balance as a fuel gauge (openspec credits, design §6): full is the balance right after the
       last top-up; the amber end is the running-low zone. -->
  <section
    class="flex flex-col min-w-0 p-6 text-white shadow-xl rounded-3xl bg-gradient-to-br from-primary-600 via-primary-700 to-secondary-700"
    data-testid="credits-gauge">
    <h2 class="inline-flex items-center gap-1.5 text-xs font-bold text-primary-100">
      <CoinsIcon class="w-4 h-4" aria-hidden="true" />{{ $t('account.credits.gauge.title') }}
    </h2>
    <div
      class="relative w-full mx-auto mt-4 max-w-56"
      role="img"
      :aria-label="$t('account.credits.gauge.aria', { balance: gauge.balance, full: gauge.full })">
      <svg viewBox="0 0 200 124" class="w-full" aria-hidden="true">
        <path
          :d="ARC"
          fill="none"
          stroke="rgba(255,255,255,.18)"
          stroke-width="16"
          stroke-linecap="round"
          pathLength="100" />
        <path
          :d="ARC"
          fill="none"
          :stroke="AMBER"
          stroke-opacity=".55"
          stroke-width="16"
          pathLength="100"
          :stroke-dasharray="`${gauge.lowZonePercent} 100`"
          data-testid="credits-gauge-low" />
        <path
          v-if="gauge.percent > 0"
          :d="ARC"
          fill="none"
          :stroke="gauge.isLow ? AMBER : '#ffffff'"
          stroke-width="16"
          stroke-linecap="round"
          pathLength="100"
          :stroke-dasharray="`${gauge.percent} 100`"
          data-testid="credits-gauge-fill" />
        <text x="16" y="122" text-anchor="middle" font-size="9" font-weight="700" :fill="AMBER">
          LOW
        </text>
        <text
          x="184"
          y="122"
          text-anchor="middle"
          font-size="9"
          font-weight="700"
          fill="rgba(255,255,255,.7)"
          data-testid="credits-gauge-full">
          {{ gauge.full }}
        </text>
      </svg>
      <div class="absolute inset-x-0 text-center bottom-4">
        <p class="text-5xl font-black leading-none" data-testid="credits-balance">
          {{ gauge.balance }}
        </p>
        <p class="text-sm font-bold text-primary-100">{{ $t('account.credits.gauge.unit') }}</p>
      </div>
    </div>
    <p class="mt-2 text-xs text-center text-primary-100" data-testid="credits-gauge-note">
      {{ note }}
    </p>
    <div
      v-if="gauge.isLow"
      class="flex items-center justify-between gap-3 p-3 mt-4 text-sm rounded-xl bg-warning-100 text-warning-800"
      data-testid="credits-low">
      <span class="font-bold">{{ $t('account.credits.gauge.low') }}</span>
      <a
        href="#buy"
        class="px-3 py-1.5 text-xs font-bold text-white rounded-lg bg-warning-500 hover:bg-warning-800">
        {{ $t('account.credits.gauge.top-up') }}
      </a>
    </div>
  </section>
</template>

<script setup lang="ts">
import { CoinsIcon } from 'lucide-vue-next';
import type { CreditGauge } from '~~/shared/utils/credits';

const props = defineProps<{ gauge: CreditGauge }>();
const { locale, t } = useI18n();

// a half circle from the left end (empty) to the right (full)
const ARC = 'M 16 100 A 84 84 0 0 1 184 100';
const AMBER = '#f2da96';

// in the page's locale ("22 Dec", "Dec 22"); the year is clear from the history
const shortDay = (iso: string | null): string =>
  iso ? new Date(iso).toLocaleDateString(locale.value, { day: 'numeric', month: 'short' }) : '';

const note = computed(() => {
  const { balance, full, note: kind, lastTopUpAt } = props.gauge;
  switch (kind) {
    case 'welcome':
      return t('account.credits.gauge.notes.welcome', { count: balance });
    case 'full':
      return t('account.credits.gauge.notes.full', { date: shortDay(lastTopUpAt) });
    case 'empty':
      return t('account.credits.gauge.notes.empty');
    default:
      return t('account.credits.gauge.notes.remaining', { balance, full });
  }
});
</script>
