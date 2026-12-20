<template>
  <div class="space-y-3" data-testid="cv-read">
    <p
      v-if="freeReadUsed"
      class="p-4 text-sm border rounded-2xl border-amber-200 bg-amber-50 text-amber-900"
      data-testid="cv-read-used">
      {{ $t('account.cv.read.used') }}
    </p>
    <p
      v-else-if="!emailVerified"
      class="p-4 text-sm border rounded-2xl border-amber-200 bg-amber-50 text-amber-900"
      data-testid="cv-read-verify">
      {{ $t('account.cv.read.verify') }}
    </p>
    <form v-else class="space-y-3" @submit.prevent="depth && emit('read', depth)">
      <fieldset class="space-y-2" data-testid="cv-depths">
        <legend class="mb-1 text-sm font-bold text-slate-800">
          {{ $t('account.cv.read.title') }}
        </legend>
        <p class="mb-2 text-xs text-slate-500">{{ $t('account.cv.read.free') }}</p>
        <label
          v-for="option in AI_DEPTHS"
          :key="option"
          class="flex items-start gap-3 p-3 border cursor-pointer rounded-xl"
          :class="depth === option ? 'border-primary-500 bg-primary-50' : 'border-slate-200'">
          <input
            v-model="depth"
            type="radio"
            :name="`ai-depth-${uid}`"
            :value="option"
            class="mt-1 accent-primary-600"
            :data-testid="`cv-depth-${option}`" />
          <span>
            <span class="block text-sm font-semibold text-slate-800">
              {{ $t(`account.cv.read.depths.${option}.label`) }}
            </span>
            <span class="block mt-1 text-xs text-slate-500">
              {{ $t(`account.cv.read.depths.${option}.description`) }}
            </span>
          </span>
        </label>
      </fieldset>
      <p v-if="failed" class="text-xs text-slate-600" data-testid="cv-read-manual-note">
        {{ $t('account.cv.read.manual-later') }}
        <NuxtLink
          to="/account/profile?mode=manual"
          class="font-bold underline text-primary-700 hover:text-primary-800"
          data-testid="cv-read-manual-link">
          {{ $t('account.cv.read.manual-link') }}
        </NuxtLink>
      </p>
      <AmIButton
        type="submit"
        text-colour="text-white"
        class="w-full text-center"
        :loading="busy"
        :disabled="busy || !depth"
        :title="$t('account.cv.read.submit')"
        data-testid="cv-read-submit">
        {{
          busy
            ? $t('account.cv.read.reading')
            : failed
              ? $t('account.cv.read.retry')
              : $t('account.cv.read.submit')
        }}
      </AmIButton>
    </form>
  </div>
</template>

<script setup lang="ts">
// The AI read's depth choice (openspec cv-ai-reading, saved-cvs), shared by the post-save step on
// /account/cv and an unread CV on /account/cvs: the used and verify notices, or the three depths.
import { AI_DEPTHS } from '~~/shared/utils/cvRead';
import type { AiDepth } from '~~/shared/utils/cvRead';

defineProps({
  /** The one free read is used: re-reads come with credits (5b). */
  freeReadUsed: {
    type: Boolean,
    default: false
  },
  /** The AI read needs a verified email (Josh, 2026-12-17). */
  emailVerified: {
    type: Boolean,
    default: false
  },
  busy: {
    type: Boolean,
    default: false
  },
  /** The last read failed: offer a retry and the manual-entry note. */
  failed: {
    type: Boolean,
    default: false
  }
});
const emit = defineEmits<{ (e: 'read', depth: AiDepth): void }>();

// keeps each panel's radio group apart where two are on the page (the desktop viewer and the
// mobile accordion on /account/cvs)
const uid = useId();
const depth = ref<AiDepth | null>(null);
</script>
