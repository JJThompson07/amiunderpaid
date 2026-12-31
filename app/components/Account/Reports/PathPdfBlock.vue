<template>
  <!-- One path in the PDF preview: its rating, its steps with pay, licence line and skill gaps. -->
  <div class="p-3 border rounded-lg border-slate-200" data-testid="report-pdf-path-block">
    <p class="flex items-center gap-2">
      <span
        class="px-2 py-0.5 text-[9px] font-black rounded-full"
        :class="RATING_CLASSES[block.tone]">
        {{ block.label }}
      </span>
      <span class="text-[10px] text-slate-500">{{ block.moves }}</span>
    </p>
    <ol class="mt-2 space-y-1.5">
      <li v-for="(step, index) in block.steps" :key="index" class="text-[10px]">
        <p class="flex justify-between gap-2 font-bold text-slate-900">
          <span>{{ step.title }}</span
          ><span>{{ step.pay }}</span>
        </p>
        <p class="text-slate-500">
          {{ [step.groupTitle, step.change].filter(Boolean).join('  ·  ') }}
        </p>
        <p v-if="step.requirement" class="text-warning-800">{{ step.requirement }}</p>
        <p class="text-slate-700">
          {{ [step.gaps.join(', '), step.gapsMore].filter(Boolean).join(' ') }}
        </p>
      </li>
    </ol>
    <p class="mt-1 text-[9px] text-slate-400">{{ block.gapsNote }}</p>
  </div>
</template>

<script setup lang="ts">
import type { PropType } from 'vue';
import { RATING_CLASSES } from '~/helpers/pathsView';
import type { PdfPathBlock } from '~~/shared/utils/reportPdfLayout';

defineProps({
  block: { type: Object as PropType<PdfPathBlock>, required: true }
});
</script>
