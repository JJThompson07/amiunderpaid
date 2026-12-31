<template>
  <!-- One move's skill gaps (openspec paths-gaps-and-report): the job's essential skills their CV
       didn't show, or, without a scored CV, those the job before doesn't list. Worked out in the
       browser from data the page already has; the first few, then the rest on a tap. -->
  <div
    class="px-2.5 py-2 text-xs leading-snug border rounded-xl border-slate-200 bg-white/70 text-slate-700"
    data-testid="path-step-gaps">
    <p class="font-bold text-slate-900">{{ heading }}</p>
    <p v-if="line.empty" class="mt-0.5" data-testid="path-step-gaps-empty">{{ line.empty }}</p>
    <template v-else>
      <ul class="flex flex-wrap gap-1 mt-1">
        <li
          v-for="item in line.items"
          :key="item"
          class="px-1.5 py-0.5 rounded-md bg-slate-100"
          data-testid="path-step-gap">
          {{ item }}
        </li>
      </ul>
      <button
        v-if="line.more"
        type="button"
        class="mt-1 font-bold underline text-primary-700 hover:text-primary-800"
        data-testid="path-step-gaps-more"
        @click="all = true">
        {{ line.more }}
      </button>
    </template>
  </div>
</template>

<script setup lang="ts">
import type { PropType } from 'vue';
import { stepGapsLine } from '~/helpers/pathsView';
import type { PathStepGaps } from '~~/shared/utils/skills';

const props = defineProps({
  gaps: { type: Object as PropType<PathStepGaps>, required: true }
});

const { t } = useI18n();
const all = ref(false);
const line = computed(() => stepGapsLine(props.gaps, t, all.value));
const heading = computed(() =>
  props.gaps.mode === 'cv'
    ? t('account.paths.gaps.cv-title')
    : t('account.paths.gaps.job-title', { job: props.gaps.fromTitle })
);
</script>
