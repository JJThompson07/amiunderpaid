<template>
  <!-- The dashboard's "Quick questions" (openspec dashboard): the latest score's open in-place
       answers, free and using no scored save. "Answer now" opens the score page at the first one.
       The page leaves the row out entirely when nothing is waiting. -->
  <section
    class="p-6 border-2 shadow-xl md:p-8 rounded-3xl border-secondary-200 bg-linear-to-br from-secondary-50 to-white"
    data-testid="quick-questions">
    <div class="flex flex-col gap-5 min-[900px]:flex-row min-[900px]:items-center">
      <div class="min-[900px]:w-64 shrink-0">
        <h2 class="flex items-center gap-3 text-lg font-black text-slate-900">
          <span class="grid text-white w-9 h-9 rounded-xl place-items-center bg-secondary-600">
            <CircleHelpIcon class="w-5 h-5" />
          </span>
          {{ $t('account.consumer.home.quick-questions.title') }}
          <span
            class="px-2 py-0.5 text-xs font-black text-white rounded-full bg-secondary-600"
            data-testid="quick-questions-count">
            {{ questions.length }}
          </span>
        </h2>
        <p class="mt-2 text-sm text-slate-600">
          {{ $t('account.consumer.home.quick-questions.body') }}
        </p>
      </div>
      <div
        class="flex-1 p-4 bg-white border rounded-2xl border-secondary-200"
        data-testid="quick-questions-first">
        <p class="text-sm font-bold text-slate-900">{{ first.prompt }}</p>
        <p class="mt-1 text-xs text-slate-500">
          {{ first.hint }}
          <template v-if="others.length">
            {{ $t('account.consumer.home.quick-questions.also', { questions: others }) }}
          </template>
        </p>
      </div>
      <NuxtLink
        :to="{ path: '/account/score', query: { question: questions[0]!.id } }"
        class="inline-flex items-center justify-center gap-2 px-5 py-2.5 text-sm font-bold text-white rounded-lg shrink-0 bg-secondary-600 hover:bg-secondary-700"
        data-testid="quick-questions-answer">
        {{ $t('account.consumer.home.quick-questions.answer') }}
        <ChevronRightIcon class="w-4 h-4" />
      </NuxtLink>
    </div>
  </section>
</template>

<script setup lang="ts">
import { ChevronRight as ChevronRightIcon, CircleHelp as CircleHelpIcon } from 'lucide-vue-next';
import type { PropType } from 'vue';
import { quickQuestionPrompt, type Translate } from '~/helpers/cvScoreView';
import type { CvQuickQuestion } from '~~/shared/utils/cvScore';

/** Never empty: the page renders the row only when a question is waiting. */
const props = defineProps({
  questions: { type: Array as PropType<CvQuickQuestion[]>, required: true }
});

const { t } = useI18n();
const first = computed(() => quickQuestionPrompt(props.questions[0]!, t as Translate));
const others = computed(() =>
  props.questions
    .slice(1)
    .map((question) => quickQuestionPrompt(question, t as Translate).label)
    .join(' ')
);
</script>
