<template>
  <!-- "Delete this report?" (openspec report-framework): every version and the public link go;
       a paid report's credits don't come back; a Define Your Path report's tree stays unlocked. -->
  <div
    class="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/60 backdrop-blur-sm"
    role="dialog"
    aria-modal="true"
    aria-labelledby="report-delete-title"
    tabindex="-1"
    data-testid="report-delete-modal"
    @keydown.esc="$emit('cancel')">
    <div class="w-full max-w-md min-w-0 p-6 bg-white shadow-2xl rounded-3xl">
      <span class="grid text-red-600 w-11 h-11 rounded-xl place-items-center bg-red-50">
        <TrashIcon class="w-5 h-5" />
      </span>
      <h2 id="report-delete-title" class="mt-3 text-lg font-black">
        {{ $t('account.reports.delete.title') }}
      </h2>
      <p class="mt-1 text-sm text-slate-600">{{ $t('account.reports.delete.body') }}</p>
      <p
        v-if="isPaid"
        class="p-3 mt-3 text-sm border rounded-xl bg-warning-50 border-warning-100 text-warning-800"
        data-testid="report-delete-credits">
        {{ $t('account.reports.delete.credits') }}
      </p>
      <p
        v-else-if="toolId === 'define_your_path'"
        class="p-3 mt-3 text-sm border rounded-xl bg-slate-50 border-slate-200 text-slate-600"
        data-testid="report-delete-path-note">
        {{ $t('account.reports.delete.path-note') }}
      </p>
      <p
        v-else
        class="p-3 mt-3 text-sm border rounded-xl bg-slate-50 border-slate-200 text-slate-600"
        data-testid="report-delete-cv-note">
        {{ $t('account.reports.delete.cv-score-note') }}
      </p>
      <p
        v-if="error"
        class="p-3 mt-3 text-sm font-semibold text-red-700 border border-red-200 rounded-xl bg-red-50"
        role="alert"
        data-testid="report-delete-error">
        {{ error }}
      </p>
      <div class="flex flex-wrap justify-end gap-2 mt-5">
        <button
          type="button"
          class="px-4 py-2 text-sm font-bold bg-white border rounded-xl border-slate-200"
          :disabled="deleting"
          data-testid="report-delete-keep"
          @click="$emit('cancel')">
          {{ $t('account.reports.delete.keep') }}
        </button>
        <button
          type="button"
          class="px-4 py-2 text-sm font-bold text-white bg-red-600 rounded-xl hover:bg-red-700 disabled:opacity-60"
          :disabled="deleting"
          data-testid="report-delete-confirm"
          @click="$emit('confirm')">
          {{
            deleting ? $t('account.reports.delete.deleting') : $t('account.reports.delete.confirm')
          }}
        </button>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { Trash2 as TrashIcon } from 'lucide-vue-next';
import type { PropType } from 'vue';
import type { ReportToolId } from '~~/shared/utils/reports';

defineProps({
  isPaid: { type: Boolean, default: false },
  /** Which tool's report: a Define Your Path one says the tree stays unlocked. */
  toolId: { type: String as PropType<ReportToolId>, default: 'cv_score' },
  deleting: { type: Boolean, default: false },
  error: { type: String as PropType<string | null>, default: null }
});
defineEmits<{ cancel: []; confirm: [] }>();
</script>
