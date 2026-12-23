<template>
  <!-- "At a glance" (openspec report-framework): the strongest area, the one with most to gain,
       and what the three best fixes are worth. -->
  <div class="grid gap-3 @md:grid-cols-3" data-testid="report-glance">
    <div v-if="glance.strongest" class="min-w-0 p-3 rounded-2xl bg-positive-50">
      <p class="text-xs font-bold text-positive-700">
        {{ $t('account.reports.glance.strongest') }}
      </p>
      <p class="mt-1 font-black truncate">
        {{ $t(`account.cv-score.areas.names.${glance.strongest.id}`) }}
      </p>
      <p class="text-xs text-slate-500">
        {{
          $t('account.reports.glance.score-of', {
            score: glance.strongest.score,
            max: glance.strongest.maxScore
          })
        }}
      </p>
    </div>
    <div v-if="glance.mostToGain" class="min-w-0 p-3 rounded-2xl bg-warning-50">
      <p class="text-xs font-bold text-warning-800">
        {{ $t('account.reports.glance.most-to-gain') }}
      </p>
      <p class="mt-1 font-black truncate">
        {{ $t(`account.cv-score.areas.names.${glance.mostToGain.id}`) }}
      </p>
      <p class="text-xs text-slate-500">
        {{ $t('account.reports.glance.most-to-gain-points', { missed: glance.mostToGain.missed }) }}
      </p>
    </div>
    <div class="min-w-0 p-3 rounded-2xl bg-primary-50" data-testid="report-glance-fixes">
      <p class="text-xs font-bold text-primary-700">{{ $t('account.reports.glance.fixes') }}</p>
      <template v-if="glance.bestFixes.gain > 0">
        <p class="mt-1 font-black">
          {{ $t('account.reports.glance.fixes-gain', { gain: glance.bestFixes.gain }) }}
        </p>
        <p class="text-xs text-slate-500">
          {{
            $t('account.reports.glance.fixes-projected', { projected: glance.bestFixes.projected })
          }}
        </p>
      </template>
      <p v-else class="mt-1 font-black">{{ $t('account.reports.glance.fixes-none') }}</p>
    </div>
  </div>
</template>

<script setup lang="ts">
import type { PropType } from 'vue';
import type { CvScoreResult } from '~~/shared/utils/cvScore';
import { cvScoreAtAGlance } from '~~/shared/utils/reports';

const props = defineProps({
  score: { type: Object as PropType<CvScoreResult>, required: true }
});

const glance = computed(() => cvScoreAtAGlance(props.score));
</script>
