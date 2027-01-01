<template>
  <!-- One step of the CV upload as its own titled section (openspec account-navigation): the step
       they're on in full, a done step folded to one line with its way back, a later step quiet
       with its title and what it's for. -->
  <section :class="SECTION_CLASS[state]" :data-testid="`cv-section-${stepKey}`" :data-state="state">
    <template v-if="state === 'current'">
      <h2 class="flex items-center gap-2.5 text-lg font-black text-slate-900">
        <span
          class="grid text-sm font-black text-white rounded-full w-7 h-7 shrink-0 place-items-center bg-primary-600">
          {{ number }}
        </span>
        {{ title }}
      </h2>
      <div class="mt-5">
        <slot />
      </div>
    </template>
    <div v-else class="flex flex-wrap items-center justify-between gap-3">
      <div class="flex items-center min-w-0 gap-3">
        <span
          class="grid text-sm font-black rounded-full w-7 h-7 shrink-0 place-items-center"
          :class="state === 'done' ? 'text-white bg-positive-600' : 'bg-slate-100 text-slate-600'">
          <CheckIcon v-if="state === 'done'" class="w-4 h-4" aria-hidden="true" />
          <template v-else>{{ number }}</template>
        </span>
        <div class="min-w-0">
          <h2
            class="text-sm font-black"
            :class="state === 'done' ? 'text-slate-900' : 'text-slate-700'">
            <span v-if="state === 'done'" class="sr-only">{{
              $t('account.cv.steps.done-label')
            }}</span>
            {{ number }} · {{ title }}
          </h2>
          <p
            v-if="line"
            class="text-sm truncate text-slate-600"
            :data-testid="`cv-section-${stepKey}-line`">
            {{ line }}
          </p>
        </div>
      </div>
      <slot v-if="state === 'done'" name="action" />
    </div>
  </section>
</template>

<script setup lang="ts">
import { Check as CheckIcon } from 'lucide-vue-next';
import type { PropType } from 'vue';

export type CvStepState = 'done' | 'current' | 'upcoming';

defineProps({
  stepKey: { type: String, required: true },
  number: { type: Number, required: true },
  title: { type: String, required: true },
  state: { type: String as PropType<CvStepState>, required: true },
  /** A done step's summary (the file, the choice, the name), or a later step's purpose. */
  line: { type: String, default: '' }
});

const SECTION_CLASS: Record<CvStepState, string> = {
  current: 'p-6 bg-white border-2 shadow-xl md:p-8 rounded-3xl border-primary-600',
  done: 'px-5 py-4 bg-white border shadow-sm md:px-6 rounded-3xl border-slate-200',
  upcoming: 'px-5 py-4 border border-dashed md:px-6 rounded-3xl bg-white/75 border-slate-300'
};
</script>
