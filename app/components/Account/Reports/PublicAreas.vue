<template>
  <!-- The areas on a public link (openspec report-framework): icon, name, label and bar only. No
       reasons: they quote the CV. -->
  <ul class="space-y-3" data-testid="report-public-areas">
    <li v-for="area in areas" :key="area.id" class="min-w-0" :data-area="area.id">
      <div class="flex items-center gap-3">
        <AccountReportsAreaIcon :area-id="area.id" on-colour small />
        <p class="flex-1 min-w-0 text-sm font-bold truncate">
          {{ $t(`account.cv-score.areas.names.${area.id}`) }}
          <span class="ml-1 text-xs font-semibold text-primary-100">{{
            $t(`account.reports.strength.${areaStrength(area.score, area.maxScore)}`)
          }}</span>
        </p>
        <p class="text-sm font-black shrink-0">
          {{ $t('account.reports.area.score', { score: area.score, max: area.maxScore }) }}
        </p>
      </div>
      <AccountReportsSplitBar class="mt-1.5" thin on-dark :segments="barOf(area)" />
    </li>
  </ul>
</template>

<script setup lang="ts">
import type { PropType } from 'vue';
import { areaStrength } from '~~/shared/utils/reports';
import type { PublicHeadlineView, SplitBarSegment } from '~~/shared/utils/reports';

defineProps({
  areas: { type: Array as PropType<PublicHeadlineView['areas']>, required: true }
});

// the public view has no reasons, so the missed points are one block
const barOf = (area: PublicHeadlineView['areas'][number]): SplitBarSegment[] => {
  const missed = Math.max(0, area.maxScore - area.score);
  return [
    { kind: 'earned', points: area.score },
    ...(missed ? [{ kind: 'missed' as const, points: missed, reasonId: null }] : [])
  ];
};
</script>
