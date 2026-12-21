<template>
  <!-- One reason in an area (openspec cv-score): what cost points, or a tip that costs nothing, with
       the in-place answers it offers when the score shown is the latest version's. -->
  <!-- the id is the dashboard's "Answer now" target (openspec dashboard); scroll-mt clears the
       fixed header -->
  <li
    :id="`question-${reason.id}`"
    class="p-3 bg-white border rounded-xl border-slate-200 scroll-mt-24"
    data-testid="cv-score-reason">
    <div class="flex items-start justify-between gap-3">
      <p class="text-sm font-bold text-slate-800">{{ messages.text }}</p>
      <span
        class="shrink-0 px-2 py-0.5 text-[11px] font-bold rounded-full"
        :class="
          reason.pointsLost ? 'bg-warning-100 text-warning-800' : 'bg-slate-100 text-slate-500'
        ">
        {{
          reason.pointsLost
            ? $t('account.cv-score.areas.available', { points: reason.pointsLost })
            : $t('account.cv-score.areas.tip-only')
        }}
      </span>
    </div>
    <p class="mt-1 text-xs text-slate-600">{{ messages.tip }}</p>

    <div
      v-if="reason.action === 'missing_section' && answerable"
      class="flex flex-wrap items-center gap-2 mt-3">
      <span class="text-xs font-bold text-slate-700">{{
        $t('account.cv-score.answers.question')
      }}</span>
      <NuxtLink
        :to="`/account/profile#cv-profile-${reason.params.section}`"
        class="px-3 py-1.5 text-xs font-bold text-white rounded-lg bg-primary-600 hover:bg-primary-700">
        {{ $t(`account.cv-score.answers.add-${reason.params.section}`) }}
      </NuxtLink>
      <button
        type="button"
        :class="secondaryButton"
        :disabled="busy"
        data-testid="cv-score-not-relevant"
        @click="emit('answer', { action: 'not_relevant', section: section })">
        {{ $t('account.cv-score.answers.not-relevant') }}
      </button>
    </div>

    <div v-if="reason.action === 'role_order' && answerable" class="flex flex-wrap gap-2 mt-3">
      <button
        type="button"
        class="px-3 py-1.5 text-xs font-bold text-white rounded-lg bg-primary-600 hover:bg-primary-700 disabled:opacity-60"
        :disabled="busy"
        data-testid="cv-score-sort"
        @click="emit('answer', { action: 'sort_newest_first' })">
        {{ $t('account.cv-score.answers.sort') }}
      </button>
      <button
        type="button"
        :class="secondaryButton"
        :disabled="busy"
        data-testid="cv-score-keep-order"
        @click="emit('answer', { action: 'keep_role_order' })">
        {{ $t('account.cv-score.answers.keep-order') }}
      </button>
    </div>

    <div v-if="reason.action === 'spelling_flag' && answerable" class="flex flex-wrap gap-2 mt-3">
      <span
        class="inline-flex items-center gap-2 px-2.5 py-1 text-xs border rounded-lg border-slate-200">
        <b class="text-slate-800">{{ reason.params.text }}</b>
        <button
          type="button"
          class="font-bold text-primary-700 hover:text-primary-800 disabled:opacity-60"
          :disabled="busy"
          data-testid="cv-score-accept-word"
          @click="emit('answer', { action: 'accept_word', word: String(reason.params.word) })">
          {{ $t('account.cv-score.answers.correct') }}
        </button>
      </span>
    </div>

    <NuxtLink
      v-if="reason.action === 'pick_job_group'"
      to="/account/settings"
      class="inline-flex items-center gap-1 mt-3 text-xs font-bold text-primary-700"
      data-testid="cv-score-pick-group">
      {{ $t('account.cv-score.answers.pick-group') }}
      <ChevronRightIcon class="w-3.5 h-3.5" />
    </NuxtLink>
  </li>
</template>

<script setup lang="ts">
import { ChevronRight as ChevronRightIcon } from 'lucide-vue-next';
import type { PropType } from 'vue';
import { reasonMessages, type Translate } from '~/helpers/cvScoreView';
import type {
  CvNotRelevantSection,
  CvScoreAnswerRequest,
  CvScoreReason
} from '~~/shared/utils/cvScore';

const props = defineProps({
  reason: { type: Object as PropType<CvScoreReason>, required: true },
  answerable: { type: Boolean, default: false },
  busy: { type: Boolean, default: false }
});
const emit = defineEmits<{ answer: [answer: CvScoreAnswerRequest] }>();

const { t } = useI18n();
const messages = computed(() => reasonMessages(props.reason, t as Translate));
const section = computed(() => props.reason.params.section as CvNotRelevantSection);
const secondaryButton =
  'px-3 py-1.5 text-xs font-bold border rounded-lg border-slate-200 text-slate-600 hover:bg-slate-50 disabled:opacity-60';
</script>
