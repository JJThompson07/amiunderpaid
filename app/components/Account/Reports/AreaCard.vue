<template>
  <!-- One area of the report (openspec report-framework): its icon, a Strong / Good / Room to grow
       label, the score, a bar split into points earned and one block per missed reason, then ✓
       what earned points and −n what lost them. Bold is a coloured card; Light a white one. -->
  <article
    class="relative min-w-0 p-5 overflow-hidden"
    :class="
      bold
        ? 'text-white shadow-xl rounded-3xl'
        : 'bg-white border shadow-sm rounded-2xl border-slate-200'
    "
    :style="bold ? { background: gradient } : undefined"
    :data-area="area.id"
    :data-style="reportStyle"
    data-testid="report-area-card">
    <template v-if="bold">
      <span class="absolute w-40 h-40 rounded-full -right-10 -top-14 bg-white/10" />
      <span class="absolute rounded-full w-28 h-28 right-24 -bottom-16 bg-white/5" />
    </template>
    <div class="relative">
      <div class="flex items-center gap-3">
        <AccountReportsAreaIcon :area-id="area.id" :on-colour="bold" />
        <div class="flex-1 min-w-0">
          <p class="font-black truncate">{{ $t(`account.cv-score.areas.names.${area.id}`) }}</p>
          <span
            class="inline-block mt-0.5 px-2 py-0.5 text-xs font-bold rounded-full"
            :class="bold ? 'bg-white/20' : STRENGTH_CLASS[strength]"
            data-testid="report-area-strength">
            {{ $t(`account.reports.strength.${strength}`) }}
          </span>
        </div>
        <p
          class="font-black leading-none shrink-0"
          :class="bold ? 'text-3xl' : 'text-sm'"
          data-testid="report-area-score">
          {{ area.score
          }}<span :class="bold ? 'text-base font-bold text-white/60' : 'text-slate-400'"
            >/{{ area.maxScore }}</span
          >
        </p>
      </div>
      <AccountReportsSplitBar class="mt-4" :segments="segments" :report-style="reportStyle" />
      <ul class="mt-4 space-y-1.5 text-sm">
        <li
          v-for="(line, index) in hits"
          :key="`hit-${index}`"
          class="flex gap-2"
          data-testid="report-area-hit">
          <span
            v-if="bold"
            class="grid w-5 h-5 text-xs font-black rounded-full place-items-center bg-white/20 shrink-0"
            aria-hidden="true"
            >✓</span
          >
          <span v-else class="font-bold text-positive-600 shrink-0" aria-hidden="true">✓</span>
          <span class="min-w-0">{{ line }}</span>
        </li>
        <li
          v-for="reason in misses"
          :key="reason.id"
          class="flex gap-2"
          data-testid="report-area-miss">
          <span
            class="shrink-0"
            :class="
              bold
                ? 'grid h-5 px-1.5 text-xs font-black rounded-full place-items-center bg-black/20'
                : 'font-bold text-warning-500'
            "
            >{{ $t('account.reports.area.lost', { points: reason.pointsLost }) }}</span
          >
          <span class="min-w-0" :class="bold ? 'text-white/85' : 'text-slate-600'">{{
            reasonMessages(reason, t).text
          }}</span>
        </li>
        <li
          v-if="!hits.length && !misses.length"
          class="text-sm"
          :class="bold ? 'text-white/85' : 'text-slate-500'">
          {{ $t('account.reports.area.nothing-lost') }}
        </li>
      </ul>
    </div>
  </article>
</template>

<script setup lang="ts">
import type { PropType } from 'vue';
import type { CvScoreArea } from '~~/shared/utils/cvScore';
import { reasonMessages } from '~~/shared/utils/cvScoreMessages';
import { areaStrength, reportAreaStyle, splitBarSegments } from '~~/shared/utils/reports';
import type { AreaStrength, ReportStyle } from '~~/shared/utils/reports';
import { highlightMessages } from '~/helpers/reportView';

const props = defineProps({
  area: { type: Object as PropType<CvScoreArea>, required: true },
  reportStyle: { type: String as PropType<ReportStyle>, default: 'bold' }
});

const { t } = useI18n();

const STRENGTH_CLASS: Record<AreaStrength, string> = {
  strong: 'bg-positive-100 text-positive-700',
  good: 'bg-primary-100 text-primary-700',
  grow: 'bg-warning-100 text-warning-800'
};

const bold = computed(() => props.reportStyle === 'bold');
const strength = computed(() => areaStrength(props.area.score, props.area.maxScore));
const segments = computed(() => splitBarSegments(props.area));
const hits = computed(() => highlightMessages(props.area, t));
// only reasons that cost points: a tip that costs nothing stays on the score page
const misses = computed(() =>
  [...props.area.reasons]
    .filter((reason) => reason.pointsLost > 0)
    .sort((a, b) => b.pointsLost - a.pointsLost)
);
const gradient = computed(() => {
  const [from, via, to] = reportAreaStyle(props.area.id).grad;
  return `linear-gradient(135deg, ${from}, ${via} 55%, ${to})`;
});
</script>
