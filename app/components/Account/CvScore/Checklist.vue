<template>
  <!-- 1. Skills checklist (openspec cv-score): the job's usual skills that aren't on the profile.
       Ticked ones are added as listed only; leaving one unticked never costs points. -->
  <section
    class="p-6 bg-white border shadow-xl md:p-8 rounded-3xl border-slate-200"
    data-testid="cv-score-checklist">
    <div class="flex items-start gap-3">
      <span
        class="grid w-9 h-9 rounded-xl place-items-center bg-primary-100 text-primary-700 shrink-0">
        <CheckIcon class="w-5 h-5" />
      </span>
      <div>
        <h2 class="text-xl font-black text-slate-900">
          {{ $t('account.cv-score.checklist.title') }}
        </h2>
        <p class="mt-1 text-sm text-slate-600">{{ $t('account.cv-score.checklist.body') }}</p>
      </div>
    </div>
    <div class="grid gap-2 mt-5 sm:grid-cols-2">
      <label
        v-for="skill in skills"
        :key="skill.id"
        class="flex items-center gap-3 p-3 border cursor-pointer rounded-xl border-slate-200 hover:border-primary-300 has-checked:border-primary-500 has-checked:bg-primary-50"
        data-testid="cv-score-checklist-skill">
        <input
          v-model="ticked"
          type="checkbox"
          :value="skill.id"
          class="w-4 h-4 rounded accent-primary-600" />
        <span class="text-sm font-bold text-slate-800">{{ skill.label }}</span>
      </label>
    </div>
    <p class="flex items-start gap-2 mt-4 text-xs text-slate-500">
      <InfoIcon class="w-4 h-4 shrink-0" />{{ $t('account.cv-score.checklist.half') }}
    </p>
    <div class="flex flex-wrap gap-2 mt-5">
      <button
        type="button"
        class="px-4 py-2.5 text-sm font-bold text-white rounded-xl bg-primary-600 hover:bg-primary-700 disabled:opacity-60"
        :disabled="busy || ticked.length === 0"
        data-testid="cv-score-checklist-add"
        @click="emit('submit', ticked)">
        {{ $t('account.cv-score.checklist.add') }}
      </button>
      <button
        type="button"
        class="px-4 py-2.5 text-sm font-bold border rounded-xl border-slate-200 text-slate-700 hover:bg-slate-50 disabled:opacity-60"
        :disabled="busy"
        data-testid="cv-score-checklist-none"
        @click="emit('submit', [])">
        {{ $t('account.cv-score.checklist.none') }}
      </button>
    </div>
    <p class="mt-5 text-[11px] text-slate-500">
      {{ $t('account.cv-profile.esco-credit') }}
      <NuxtLink to="/data-sources#esco" class="font-bold underline text-primary-700">
        {{ $t('account.cv-score.checklist.esco-link') }}
      </NuxtLink>
    </p>
  </section>
</template>

<script setup lang="ts">
import { Check as CheckIcon, Info as InfoIcon } from 'lucide-vue-next';
import type { PropType } from 'vue';
import type { CvChecklistSkill } from '~~/shared/utils/cvScore';

defineProps({
  skills: { type: Array as PropType<CvChecklistSkill[]>, required: true },
  busy: { type: Boolean, default: false }
});
const emit = defineEmits<{ submit: [skillIds: string[]] }>();

const ticked = ref<string[]>([]);
</script>
