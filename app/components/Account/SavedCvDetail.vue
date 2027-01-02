<template>
  <div class="space-y-4" data-testid="saved-cv-detail">
    <!-- the viewer's own header; the mobile accordion's list row already shows these -->
    <div
      v-if="withHeader"
      class="flex items-start justify-between gap-4 p-5 -mx-6 -mt-6 border-b md:-mx-8 md:-mt-8 md:px-8 bg-linear-to-br from-primary-50 to-white border-primary-100">
      <div class="min-w-0">
        <p class="text-xl font-black truncate text-slate-900" data-testid="saved-cv-name">
          {{ cv.name }}
        </p>
        <p class="mt-0.5 text-xs text-slate-500" data-testid="saved-cv-meta">
          {{ savedOn }} · {{ $t('account.cv.saved.words', { count: cv.wordCount }) }} ·
          {{ readStatus }}
        </p>
      </div>
      <span
        v-if="cv.inUse"
        class="inline-flex items-center gap-1 px-2 py-0.5 text-xs font-bold text-white rounded-full bg-primary-600 shrink-0"
        data-testid="saved-cv-in-use">
        <StarIcon class="w-3 h-3" />
        {{ $t('account.cv.list.in-use') }}
      </span>
    </div>

    <form
      v-if="renaming"
      class="flex gap-2"
      data-testid="saved-cv-rename-form"
      @submit.prevent="emit('renameSave', draft)">
      <input
        ref="renameInput"
        v-model="draft"
        type="text"
        required
        :maxlength="CV_SAVED_NAME_MAX"
        :aria-label="$t('account.cv.list.rename-label')"
        class="flex-1 min-w-0 px-2 py-1 text-sm border rounded-lg border-slate-300 focus:outline-none focus:ring-2 focus:ring-primary-500"
        data-testid="saved-cv-rename-input" />
      <button
        type="submit"
        class="px-3 text-xs font-bold text-white rounded-lg bg-primary-600 hover:bg-primary-700 disabled:opacity-50"
        :disabled="busy || !normalizeSavedCvName(draft)"
        data-testid="saved-cv-rename-save">
        {{ $t('account.cv.list.rename-save') }}
      </button>
      <button
        type="button"
        class="px-3 text-xs font-bold rounded-lg text-slate-600 hover:bg-slate-100"
        data-testid="saved-cv-rename-cancel"
        @click="emit('renameCancel')">
        {{ $t('account.cv.list.rename-cancel') }}
      </button>
    </form>

    <!-- an inline confirmation, never a browser dialog -->
    <div
      v-if="deleting"
      class="flex flex-wrap items-center gap-2 p-3 text-sm border rounded-xl border-red-200 bg-red-50"
      role="alertdialog"
      data-testid="saved-cv-delete-confirm">
      <span class="flex-1 font-semibold text-red-700">
        {{
          cv.read
            ? $t('account.cv.list.delete-confirm-read', { name: cv.name })
            : $t('account.cv.list.delete-confirm', { name: cv.name })
        }}
      </span>
      <button
        type="button"
        class="px-3 py-1.5 font-bold text-white bg-red-600 rounded-lg hover:bg-red-700 disabled:opacity-50"
        :disabled="busy"
        data-testid="saved-cv-delete-yes"
        @click="emit('deleteConfirm')">
        {{ $t('account.cv.list.delete-yes') }}
      </button>
      <button
        type="button"
        class="px-3 py-1.5 font-bold rounded-lg text-slate-600 hover:bg-white"
        data-testid="saved-cv-delete-no"
        @click="emit('deleteCancel')">
        {{ $t('account.cv.list.delete-cancel') }}
      </button>
    </div>
    <div v-else class="flex flex-wrap gap-2">
      <span
        v-if="cv.inUse"
        class="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-bold rounded-lg bg-primary-50 text-primary-700"
        data-testid="saved-cv-used">
        <StarIcon class="w-3.5 h-3.5" />
        {{ $t('account.cv.list.used-for-results') }}
      </span>
      <button
        v-else
        type="button"
        class="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-bold text-white rounded-lg bg-primary-600 hover:bg-primary-700 disabled:opacity-50"
        :disabled="busy"
        data-testid="saved-cv-use"
        @click="emit('use')">
        <StarIcon class="w-3.5 h-3.5" />
        {{ $t('account.cv.list.use') }}
      </button>
      <button
        v-if="!renaming"
        type="button"
        class="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-bold rounded-lg text-slate-600 hover:bg-slate-100 disabled:opacity-50"
        :disabled="busy"
        data-testid="saved-cv-rename"
        @click="emit('renameStart')">
        <PencilIcon class="w-3.5 h-3.5" />
        {{ $t('account.cv.list.rename') }}
      </button>
      <button
        type="button"
        class="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-bold text-red-600 rounded-lg hover:bg-red-50 disabled:opacity-50"
        :disabled="busy"
        data-testid="saved-cv-delete"
        @click="emit('deleteStart')">
        <TrashIcon class="w-3.5 h-3.5" />
        {{ $t('account.cv.list.delete') }}
      </button>
    </div>

    <!-- the next step after a read: up here, above the text and the read, so it's seen -->
    <div
      v-if="cv.read"
      class="flex flex-wrap items-center justify-between gap-3 p-4 border rounded-2xl border-primary-200 bg-primary-50/70"
      data-testid="saved-cv-confirm-callout">
      <p class="text-sm font-semibold text-primary-900 min-w-0">
        {{ $t('account.cv.list.confirm-profile-note') }}
      </p>
      <NuxtLink
        :to="{ path: '/account/profile', query: { cv: cv.id } }"
        class="inline-flex items-center gap-2 px-4 py-2 text-sm font-bold text-white rounded-lg bg-primary-600 hover:bg-primary-700 shrink-0"
        data-testid="saved-cv-confirm-profile">
        {{ $t('account.cv.list.confirm-profile') }}
      </NuxtLink>
    </div>

    <pre
      class="p-4 overflow-auto text-xs whitespace-pre-wrap border max-h-[28rem] rounded-xl border-slate-200 bg-slate-50 text-slate-800"
      data-testid="saved-cv-text"
      >{{ cv.anonymisedText }}</pre>

    <AccountCvReadResult v-if="cv.read" :cv="cv.read.data" :display-name="displayName" />
    <div class="pt-4 border-t border-slate-200 min-w-0">
      <template v-if="cv.read">
        <h3 class="text-base font-black text-slate-900" data-testid="saved-cv-reread-title">
          {{ $t('account.cv.read.panel-title-reread') }}
        </h3>
        <p class="mt-1 mb-4 text-sm text-slate-600">
          {{ $t('account.cv.read.panel-intro-paid') }}
        </p>
      </template>
      <AccountCvReadPanel
        :free-read-used="freeReadUsed"
        :email-verified="emailVerified"
        :busy="busy"
        :failed="readFailed"
        :credits-balance="creditsBalance"
        :costs="costs"
        :default-depth="defaultDepth"
        :initial-depth="initialDepth"
        :return-to="`/account/cvs?cv=${cv.id}`"
        :topped-up="toppedUp"
        @read="(depth, makeDefault) => emit('read', depth, makeDefault)" />
    </div>
  </div>
</template>

<script setup lang="ts">
// One saved CV on /account/cvs (openspec saved-cvs): make it the CV in use, rename it in place,
// delete it after an inline confirmation, and its text with its AI read, then the read panel: the
// first read or, for a CV already read, reading it again with credits (spend-credits). Shown in the desktop viewer and in the mobile accordion; the page holds the state,
// so both stay in step across a resize.
import type { PropType } from 'vue';
import { Pencil as PencilIcon, Star as StarIcon, Trash2 as TrashIcon } from 'lucide-vue-next';
import type { AiDepth } from '~~/shared/utils/cvRead';
import { CV_SAVED_NAME_MAX, normalizeSavedCvName } from '~~/shared/utils/cvUpload';
import type { SavedCv } from '~~/shared/utils/cvUpload';

const props = defineProps({
  cv: {
    type: Object as PropType<SavedCv>,
    required: true
  },
  /** The desktop viewer shows the name and details itself; the accordion's row already does. */
  withHeader: {
    type: Boolean,
    default: false
  },
  /** "Saved 18 Dec 2026", formatted by the page. */
  savedOn: {
    type: String,
    default: ''
  },
  /** "AI read · …" or "AI not read", from the page. */
  readStatus: {
    type: String,
    default: ''
  },
  renaming: {
    type: Boolean,
    default: false
  },
  deleting: {
    type: Boolean,
    default: false
  },
  busy: {
    type: Boolean,
    default: false
  },
  freeReadUsed: {
    type: Boolean,
    default: false
  },
  emailVerified: {
    type: Boolean,
    default: false
  },
  readFailed: {
    type: Boolean,
    default: false
  },
  /** Shown wherever the AI's answer says [Candidate]. */
  displayName: {
    type: String,
    default: ''
  },
  creditsBalance: {
    type: Number as PropType<number | null>,
    default: null
  },
  /** The read's current price at each depth (openspec ai-usage-tracking); the defaults if not given. */
  costs: {
    type: Object as PropType<Record<AiDepth, number> | null>,
    default: null
  },
  defaultDepth: {
    type: String as PropType<AiDepth | null>,
    default: null
  },
  /** Back from a top-up for this CV: the depth that was picked, and the credits added. */
  initialDepth: {
    type: String as PropType<AiDepth | null>,
    default: null
  },
  toppedUp: {
    type: Number as PropType<number | null>,
    default: null
  }
});
const emit = defineEmits<{
  (
    e: 'use' | 'renameStart' | 'renameCancel' | 'deleteStart' | 'deleteConfirm' | 'deleteCancel'
  ): void;
  (e: 'renameSave', name: string): void;
  (e: 'read', depth: AiDepth, makeDefault: boolean): void;
}>();

const draft = ref(props.cv.name);
const renameInput = ref<HTMLInputElement | null>(null);
// each rename starts from the current name, with the field ready to type in
watch(
  () => props.renaming,
  async (renaming) => {
    if (renaming) {
      draft.value = props.cv.name;
      await nextTick();
      renameInput.value?.focus();
    }
  }
);
</script>
