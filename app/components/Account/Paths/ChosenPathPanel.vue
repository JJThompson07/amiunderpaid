<template>
  <!-- "Your chosen path" under the web (openspec paths-web, Phase 6c): the path they are building
       move by move along the free five's lines, as an open list row, with the hint for the next
       move. For this visit only: saving it comes with 6d. -->
  <section class="p-4 bg-white shadow-sm rounded-3xl md:p-5" data-testid="paths-chosen">
    <div class="flex flex-wrap items-center gap-2">
      <h2 class="text-lg font-black text-slate-900">{{ $t('account.paths.choose.title') }}</h2>
      <span
        class="px-2 py-0.5 text-[10px] font-bold tracking-wider uppercase rounded-full"
        :class="done ? 'bg-positive-100 text-positive-700' : 'bg-warning-100 text-warning-800'"
        data-testid="paths-chosen-status">
        {{ done ? $t('account.paths.choose.done-pill') : $t('account.paths.choose.choosing') }}
      </span>
    </div>
    <p class="mt-1 text-sm text-slate-600" data-testid="paths-chosen-hint">{{ hint }}</p>
    <div class="flex flex-wrap gap-2 mt-3">
      <button
        type="button"
        :disabled="!canBack"
        class="px-3 text-sm font-bold bg-white border min-h-10 rounded-xl border-slate-300 text-slate-900 hover:bg-slate-50 disabled:opacity-40"
        data-testid="paths-chosen-back"
        @click="emit('back')">
        {{ $t('account.paths.choose.back') }}
      </button>
      <button
        type="button"
        :disabled="!canBack"
        class="px-3 text-sm font-bold bg-white border min-h-10 rounded-xl border-slate-300 text-slate-900 hover:bg-slate-50 disabled:opacity-40"
        data-testid="paths-chosen-restart"
        @click="emit('restart')">
        {{ $t('account.paths.choose.restart') }}
      </button>
      <button
        type="button"
        :disabled="!view?.canStop || done"
        class="px-4 text-sm font-extrabold text-white min-h-10 rounded-xl bg-primary-600 hover:bg-primary-700 disabled:opacity-40"
        data-testid="paths-chosen-done"
        @click="emit('done')">
        {{ $t('account.paths.choose.done') }}
      </button>
      <button
        type="button"
        class="px-3 text-sm font-bold underline min-h-10 text-primary-700 hover:text-primary-800"
        data-testid="paths-chosen-clear"
        @click="emit('clear')">
        {{ $t('account.paths.choose.clear') }}
      </button>
    </div>
    <p class="mt-2 text-xs text-slate-500" data-testid="paths-chosen-note">
      {{ $t('account.paths.choose.visit-only') }}
    </p>
    <div v-if="view" class="mt-4">
      <AccountPathsPathList
        :paths="[view.path]"
        :user-job-title="userJobTitle"
        :user-pay="userPay"
        :currency="currency"
        :country="country"
        :show-key="false" />
    </div>
  </section>
</template>

<script setup lang="ts">
import type { PropType } from 'vue';
import type { ConsumerCountry } from '~~/shared/utils/consumerAccount';
import type { CareerPathView } from '~~/shared/utils/skills';

defineProps({
  /** The chosen path as a row, or null before the first move. */
  view: {
    type: Object as PropType<{ path: CareerPathView; canStop: boolean; hasNext: boolean } | null>,
    default: null
  },
  done: { type: Boolean, default: false },
  hint: { type: String, required: true },
  canBack: { type: Boolean, default: false },
  userJobTitle: { type: String, required: true },
  userPay: { type: Number as PropType<number | null>, default: null },
  currency: { type: String as PropType<'GBP' | 'USD'>, required: true },
  country: { type: String as PropType<ConsumerCountry>, required: true }
});

const emit = defineEmits<{ back: []; restart: []; done: []; clear: [] }>();
</script>
