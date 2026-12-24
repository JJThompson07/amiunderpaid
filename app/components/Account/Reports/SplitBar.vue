<template>
  <!-- An area's points as one bar (openspec report-framework): earned, then one block per reason
       that lost points. Bold draws it in white on the card's colour, Light in teal and amber. -->
  <div
    class="flex gap-0.5 overflow-hidden rounded-full"
    :class="thin ? 'h-2' : 'h-3'"
    role="img"
    :aria-label="$t('account.reports.area.bar-label', { score: earned, missed })"
    data-testid="report-split-bar">
    <div
      v-for="(segment, index) in segments"
      :key="index"
      :class="classOf(segment)"
      :style="{ flex: segment.points }"
      :data-kind="segment.kind" />
  </div>
</template>

<script setup lang="ts">
import type { PropType } from 'vue';
import type { ReportStyle, SplitBarSegment } from '~~/shared/utils/reports';

const props = defineProps({
  segments: { type: Array as PropType<SplitBarSegment[]>, required: true },
  reportStyle: { type: String as PropType<ReportStyle>, default: 'light' },
  /** On the public page's dark panel: white like Bold. */
  onDark: { type: Boolean, default: false },
  thin: { type: Boolean, default: false }
});

const earned = computed(() =>
  props.segments.reduce((sum, segment) => sum + (segment.kind === 'earned' ? segment.points : 0), 0)
);
const missed = computed(() =>
  props.segments.reduce((sum, segment) => sum + (segment.kind === 'missed' ? segment.points : 0), 0)
);

const classOf = (segment: SplitBarSegment): string => {
  const white = props.reportStyle === 'bold' || props.onDark;
  if (segment.kind === 'earned') {
    return white ? 'bg-white' : 'bg-primary-500';
  }
  return white ? 'bg-white/25' : 'bg-warning-200';
};
</script>
