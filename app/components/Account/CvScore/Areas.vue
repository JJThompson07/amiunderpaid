<template>
  <!-- How the score adds up (openspec cv-score): one bar per area, weighted by band, each opening
       onto every reason and tip; or the same as a table. -->
  <section
    class="p-6 bg-white border shadow-xl md:p-8 rounded-3xl border-slate-200"
    data-testid="cv-score-areas">
    <div class="flex flex-wrap items-start justify-between gap-3">
      <div class="flex items-start gap-3">
        <span
          class="grid w-9 h-9 rounded-xl place-items-center bg-primary-100 text-primary-700 shrink-0">
          <FileTextIcon class="w-5 h-5" />
        </span>
        <div>
          <h2 class="text-xl font-black text-slate-900">
            {{ $t('account.cv-score.areas.title') }}
          </h2>
          <p class="mt-1 text-sm text-slate-600">
            {{
              $t('account.cv-score.areas.body', {
                band: $t(`account.cv-profile.band.names.${score.band}`)
              })
            }}
          </p>
        </div>
      </div>
      <button
        type="button"
        class="px-3 py-1.5 text-xs font-bold border rounded-lg border-slate-200 text-slate-600 hover:bg-slate-50"
        data-testid="cv-score-toggle-table"
        @click="asTable = !asTable">
        {{
          asTable ? $t('account.cv-score.areas.show-bars') : $t('account.cv-score.areas.show-table')
        }}
      </button>
    </div>

    <table v-if="asTable" class="w-full mt-5 text-sm" data-testid="cv-score-table">
      <thead>
        <tr class="text-xs text-left uppercase text-slate-500">
          <th class="py-2">{{ $t('account.cv-score.areas.area') }}</th>
          <th class="py-2 text-right">{{ $t('account.cv-score.areas.points') }}</th>
          <th class="py-2 text-right">{{ $t('account.cv-score.areas.max') }}</th>
        </tr>
      </thead>
      <tbody class="divide-y divide-slate-100">
        <tr v-for="area in score.areas" :key="area.id">
          <td class="py-2">{{ $t(`account.cv-score.areas.names.${area.id}`) }}</td>
          <td class="py-2 text-right tabular-nums">{{ area.score }}</td>
          <td class="py-2 text-right tabular-nums text-slate-500">{{ area.maxScore }}</td>
        </tr>
        <tr class="font-black">
          <td class="py-2">{{ $t('account.cv-score.areas.total') }}</td>
          <td class="py-2 text-right tabular-nums">{{ score.total }}</td>
          <td class="py-2 text-right tabular-nums">100</td>
        </tr>
      </tbody>
    </table>

    <div v-else class="mt-5 space-y-3">
      <div
        v-for="area in score.areas"
        :key="area.id"
        class="border rounded-2xl"
        :class="open.has(area.id) ? 'border-primary-300 bg-primary-50/40' : 'border-slate-200'"
        :data-testid="`cv-score-area-${area.id}`">
        <button
          type="button"
          class="flex items-center w-full gap-3 p-4 text-left"
          :aria-expanded="open.has(area.id)"
          :title="
            $t('account.cv-score.areas.score-title', {
              area: $t(`account.cv-score.areas.names.${area.id}`),
              score: area.score,
              max: area.maxScore
            })
          "
          @click="toggle(area.id)">
          <span
            class="grid w-8 h-8 rounded-lg place-items-center bg-slate-100 text-slate-600 shrink-0">
            <component :is="ICONS[area.id]" class="w-4 h-4" />
          </span>
          <div class="flex-1 min-w-0">
            <div class="flex items-baseline justify-between gap-2">
              <p class="text-sm font-black text-slate-900">
                {{ $t(`account.cv-score.areas.names.${area.id}`) }}
                <span
                  v-if="area.id === 'skills' && score.skillsRatingMode === 'general'"
                  class="ml-1 px-1.5 py-0.5 text-[10px] font-bold rounded bg-secondary-100 text-secondary-700"
                  data-testid="cv-score-general-rating">
                  {{ $t('account.cv-score.areas.general-rating') }}
                </span>
              </p>
              <p class="text-sm font-bold text-slate-700 tabular-nums">
                {{ $t('account.cv-score.areas.score', { score: area.score, max: area.maxScore }) }}
              </p>
            </div>
            <div class="h-2 mt-2 overflow-hidden rounded-full bg-slate-100">
              <div
                class="h-2 rounded-full bg-primary-600"
                :style="{ width: `${Math.round((area.score / area.maxScore) * 100)}%` }" />
            </div>
          </div>
          <ChevronDownIcon
            class="w-4 h-4 transition-transform duration-300 text-slate-400"
            :class="open.has(area.id) ? 'rotate-180' : ''" />
        </button>
        <!-- CSS Grid 0fr -> 1fr: opens to the exact content height (CODE_STANDARDS §5) -->
        <div
          class="grid transition-all duration-300 ease-in-out"
          :class="open.has(area.id) ? 'grid-rows-[1fr] opacity-100' : 'grid-rows-[0fr] opacity-0'"
          :inert="!open.has(area.id)">
          <div class="overflow-hidden">
            <ul class="px-4 pb-4 space-y-2">
              <AccountCvScoreReason
                v-for="reason in areaReasons(area)"
                :key="reason.id"
                :reason="reason"
                :answerable="answerable"
                :busy="busy"
                @answer="(answer) => emit('answer', answer)" />
              <li v-if="area.reasons.length === 0" class="text-xs text-slate-500">
                {{ $t('account.cv-score.areas.full-marks') }}
              </li>
            </ul>
          </div>
        </div>
      </div>
    </div>
  </section>
</template>

<script setup lang="ts">
import {
  Calendar as CalendarIcon,
  ChevronDown as ChevronDownIcon,
  Eye as EyeIcon,
  FileText as FileTextIcon,
  Sparkles as SparklesIcon,
  Trophy as TrophyIcon
} from 'lucide-vue-next';
import type { PropType } from 'vue';
import { areaReasons } from '~/helpers/cvScoreView';
import type { CvScoreAnswerRequest, CvScoreAreaId, CvScoreResult } from '~~/shared/utils/cvScore';

const props = defineProps({
  score: { type: Object as PropType<CvScoreResult>, required: true },
  answerable: { type: Boolean, default: false },
  busy: { type: Boolean, default: false },
  /** A reason to open and scroll to: the dashboard's "Answer now" (openspec dashboard). */
  focusQuestionId: { type: String as PropType<string | null>, default: null }
});
const emit = defineEmits<{ answer: [answer: CvScoreAnswerRequest] }>();

const ICONS: Record<CvScoreAreaId, typeof TrophyIcon> = {
  achievements: TrophyIcon,
  completeness: FileTextIcon,
  skills: SparklesIcon,
  timeline: CalendarIcon,
  readability: EyeIcon
};

const asTable = ref(false);
const open = ref(new Set<CvScoreAreaId>());
const toggle = (id: CvScoreAreaId): void => {
  const next = new Set(open.value);
  if (!next.delete(id)) {
    next.add(id);
  }
  open.value = next;
};

// Open the question's area, then bring it into view once the area has opened. An id that isn't
// on this score (answered since, or made up) is ignored.
watch(
  () => props.focusQuestionId,
  async (id) => {
    const area = id
      ? props.score.areas.find((item) => item.reasons.some((reason) => reason.id === id))
      : undefined;
    if (!id || !area) {
      return;
    }
    asTable.value = false;
    open.value = new Set([...open.value, area.id]);
    await nextTick();
    document.getElementById(`question-${id}`)?.scrollIntoView({ block: 'center' });
  },
  { immediate: true }
);
</script>
