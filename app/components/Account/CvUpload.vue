<template>
  <div class="space-y-6" data-testid="cv-upload">
    <!-- 1. upload: the agreed notice, the file and both checkboxes (spec Step 1 wording) -->
    <form v-if="step === 'upload'" class="space-y-5" @submit.prevent="upload">
      <div class="p-4 border rounded-2xl border-primary-100 bg-primary-50" data-testid="cv-notice">
        <p class="text-sm font-bold text-slate-900">{{ $t('account.cv.notice') }}</p>
        <button
          type="button"
          class="mt-1 text-sm font-bold underline text-primary-700 hover:text-primary-800"
          data-testid="cv-how-it-works"
          @click="showHowItWorks = true">
          {{ $t('account.cv.how-it-works') }}
        </button>
      </div>

      <label class="block">
        <span class="block mb-2 text-sm font-bold text-slate-800">
          {{ $t('account.cv.file.label') }}
        </span>
        <input
          type="file"
          accept=".docx,.pdf,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document"
          class="block w-full text-sm text-slate-700 file:mr-3 file:px-4 file:py-2 file:rounded-lg file:border-0 file:font-bold file:bg-slate-100 file:text-slate-700 hover:file:bg-slate-200"
          data-testid="cv-file-input"
          :disabled="busy"
          @change="chooseFile" />
        <span class="block mt-1 text-xs text-slate-500">{{ $t('account.cv.file.hint') }}</span>
      </label>

      <label class="flex items-start gap-3 cursor-pointer" data-testid="cv-ai-consent">
        <input
          v-model="aiConsent"
          type="checkbox"
          required
          class="w-4 h-4 mt-1 rounded accent-primary-600"
          data-testid="cv-ai-consent-input" />
        <span class="text-sm font-semibold text-slate-800">{{ $t('account.cv.ai-consent') }}</span>
      </label>

      <!-- the optional consent: its own card, unticked until chosen (user-login spec) -->
      <label
        class="flex items-start gap-3 p-4 border border-dashed cursor-pointer rounded-2xl border-slate-300 bg-slate-50"
        data-testid="cv-pay-consent">
        <input
          v-model="payDataConsent"
          type="checkbox"
          class="w-4 h-4 mt-1 rounded accent-primary-600"
          data-testid="cv-pay-consent-input" />
        <span>
          <span
            class="inline-block px-2 py-0.5 mb-1 text-3xs font-bold tracking-wider uppercase rounded-full text-slate-600 bg-slate-200">
            {{ $t('account.profile.pay-data-consent.optional') }}
          </span>
          <span class="block text-sm font-semibold text-slate-800">
            {{ $t('account.profile.pay-data-consent.label') }}
          </span>
          <span class="block mt-1 text-xs text-slate-500">
            {{ $t('account.profile.pay-data-consent.note') }}
          </span>
        </span>
      </label>

      <AmIButton
        type="submit"
        text-colour="text-white"
        class="w-full text-center"
        :loading="busy"
        :disabled="busy || !file || !aiConsent"
        :title="$t('account.cv.upload')"
        data-testid="cv-upload-submit">
        {{ busy ? $t('account.cv.uploading') : $t('account.cv.upload') }}
      </AmIButton>
    </form>

    <!-- 2. review: the name check and the employer choice, side by side (spec Step 1) -->
    <form v-else-if="step === 'review' && preview" class="space-y-6" @submit.prevent="confirm">
      <h2 class="text-xl font-black text-slate-900">{{ $t('account.cv.review.title') }}</h2>

      <div class="space-y-2" data-testid="cv-name-check">
        <p class="text-sm text-slate-700">
          {{
            preview.proposedName
              ? $t('account.cv.review.name-found', { name: preview.proposedName })
              : $t('account.cv.review.name-none')
          }}
        </p>
        <label class="block">
          <span class="block mb-1 text-xs font-bold tracking-wider uppercase text-slate-500">
            {{ $t('account.cv.review.name-label') }}
          </span>
          <input
            v-model="candidateName"
            type="text"
            :maxlength="CV_MAX_NAME_LENGTH"
            class="w-full px-3 py-2 text-sm border rounded-lg border-slate-300 focus:outline-none focus:ring-2 focus:ring-primary-500"
            data-testid="cv-name-input" />
        </label>
        <p class="text-xs text-slate-500">{{ $t('account.cv.review.name-help') }}</p>
      </div>

      <fieldset class="space-y-3" data-testid="cv-employers">
        <legend class="mb-2 text-sm font-bold text-slate-800">
          {{ $t('account.cv.employers.title') }}
        </legend>
        <label
          v-for="mode in EMPLOYER_MODE_KEYS"
          :key="mode.value"
          class="flex items-start gap-3 p-3 border cursor-pointer rounded-xl"
          :class="
            employerMode === mode.value ? 'border-primary-500 bg-primary-50' : 'border-slate-200'
          ">
          <input
            v-model="employerMode"
            type="radio"
            name="employer-mode"
            :value="mode.value"
            class="mt-1 accent-primary-600"
            :data-testid="`cv-employer-${mode.value}`" />
          <span>
            <span class="block text-sm font-semibold text-slate-800">
              {{ $t(`account.cv.employers.${mode.key}.label`) }}
            </span>
            <span class="block mt-1 text-xs text-slate-500">
              {{ $t(`account.cv.employers.${mode.key}.description`) }}
            </span>
          </span>
        </label>

        <div v-if="employerMode === 'remove_for_me'" class="text-sm" data-testid="cv-detected">
          <template v-if="preview.detectedEmployers.length">
            <p class="font-semibold text-slate-700">
              {{ $t('account.cv.employers.remove-for-me.found') }}
            </p>
            <ul class="mt-1 list-disc list-inside text-slate-600">
              <li v-for="name in preview.detectedEmployers" :key="name">{{ name }}</li>
            </ul>
          </template>
          <p v-else class="text-slate-600">
            {{ $t('account.cv.employers.remove-for-me.none-found') }}
          </p>
        </div>

        <label v-if="employerMode === 'remove_myself'" class="block">
          <span class="block mb-1 text-xs font-bold tracking-wider uppercase text-slate-500">
            {{ $t('account.cv.employers.remove-myself.edit-label') }}
          </span>
          <textarea
            v-model="editedText"
            rows="14"
            class="w-full p-3 font-mono text-xs border rounded-lg border-slate-300 focus:outline-none focus:ring-2 focus:ring-primary-500"
            data-testid="cv-edit-text" />
        </label>
      </fieldset>

      <div class="flex flex-wrap gap-3">
        <AmIButton
          type="submit"
          text-colour="text-white"
          :loading="busy"
          :disabled="busy || !employerMode"
          :title="$t('account.cv.confirm')"
          data-testid="cv-confirm">
          {{ busy ? $t('account.cv.confirming') : $t('account.cv.confirm') }}
        </AmIButton>
        <button
          type="button"
          class="px-4 py-2 text-sm font-bold rounded-lg text-slate-600 hover:bg-slate-100 disabled:opacity-50"
          :disabled="busy"
          data-testid="cv-back"
          @click="startOver">
          {{ $t('account.cv.back') }}
        </button>
      </div>
    </form>

    <!-- 3. preview: the exact anonymised text; the end of sub-phase 2a -->
    <div v-else-if="step === 'preview' && result" class="space-y-4" data-testid="cv-preview">
      <h2 class="text-xl font-black text-slate-900">{{ $t('account.cv.preview.title') }}</h2>
      <p class="text-sm text-slate-600">{{ $t('account.cv.preview.note') }}</p>
      <div v-if="placeholders.length" class="text-xs text-slate-600" data-testid="cv-placeholders">
        <p class="font-bold">{{ $t('account.cv.preview.placeholders') }}</p>
        <ul class="mt-1">
          <li v-for="[placeholder, name] in placeholders" :key="placeholder">
            {{ placeholder }}: {{ name }}
          </li>
        </ul>
      </div>
      <pre
        class="p-4 overflow-auto text-xs whitespace-pre-wrap border max-h-[32rem] rounded-xl border-slate-200 bg-slate-50 text-slate-800"
        data-testid="cv-anonymised-text"
        >{{ result.anonymisedText }}</pre>
      <button
        type="button"
        class="px-4 py-2 text-sm font-bold rounded-lg text-primary-700 hover:bg-primary-50"
        data-testid="cv-start-over"
        @click="startOver">
        {{ $t('account.cv.preview.start-over') }}
      </button>
    </div>

    <p
      v-if="error"
      role="alert"
      class="p-3 text-sm font-bold text-red-600 border border-red-100 rounded-xl bg-red-50"
      data-testid="cv-error">
      {{ error }}
    </p>

    <AccountCvHowItWorksModal v-model="showHowItWorks" />
  </div>
</template>

<script setup lang="ts">
// cspell:ignore officedocument openxmlformats wordprocessingml
// The CV upload flow (openspec cv-upload): upload → name check and employer choice → the exact
// anonymised text. Nothing from the CV is saved; the page holds it in memory until it closes.
import { CV_MAX_NAME_LENGTH, CV_PAGE_BREAK, validateCvFileClient } from '~~/shared/utils/cvUpload';
import type { CvConfirmResponse, CvUploadPreview, EmployerMode } from '~~/shared/utils/cvUpload';

const props = defineProps({
  /** The profile's saved pay-data choice, so the optional box starts as the user left it. */
  initialPayDataConsent: {
    type: Boolean,
    default: false
  }
});
const emit = defineEmits<{
  (e: 'payDataConsentSaved', value: boolean): void;
}>();

const EMPLOYER_MODE_KEYS: { value: EmployerMode; key: string }[] = [
  { value: 'keep', key: 'keep' },
  { value: 'remove_myself', key: 'remove-myself' },
  { value: 'remove_for_me', key: 'remove-for-me' }
];

const { confirmCv, errorMessage, uploadCv } = useCvUpload();

const step = ref<'upload' | 'review' | 'preview'>('upload');
const file = ref<File | null>(null);
const aiConsent = ref(false);
const payDataConsent = ref(props.initialPayDataConsent);
const busy = ref(false);
const error = ref('');
const showHowItWorks = ref(false);
const preview = ref<CvUploadPreview | null>(null);
const candidateName = ref('');
const employerMode = ref<EmployerMode | null>(null);
const editedText = ref('');
const result = ref<CvConfirmResponse | null>(null);

const placeholders = computed(() => Object.entries(result.value?.employerMap ?? {}));

const chooseFile = (event: Event): void => {
  const chosen = (event.target as HTMLInputElement).files?.[0] ?? null;
  error.value = '';
  file.value = chosen;
  const problem = chosen ? validateCvFileClient(chosen) : null;
  if (problem) {
    error.value = errorMessage({ reason: problem });
    file.value = null;
  }
};

const upload = async (): Promise<void> => {
  // a second submit while the first is still sending
  if (busy.value) {
    return;
  }
  if (!file.value || !aiConsent.value) {
    return;
  }
  busy.value = true;
  error.value = '';
  try {
    const uploaded = await uploadCv(file.value);
    preview.value = uploaded;
    candidateName.value = uploaded.proposedName ?? '';
    // the user edits a copy without the page-break markers; the original goes back unchanged
    editedText.value = uploaded.strippedText.replaceAll(CV_PAGE_BREAK, '');
    employerMode.value = null;
    step.value = 'review';
  } catch (caught) {
    error.value = errorMessage(caught);
  } finally {
    busy.value = false;
  }
};

const confirm = async (): Promise<void> => {
  // a second submit while the first is still sending (the disabled button already blocks Enter;
  // this holds if the markup changes)
  if (busy.value) {
    return;
  }
  if (!preview.value || !employerMode.value) {
    return;
  }
  busy.value = true;
  error.value = '';
  try {
    result.value = await confirmCv({
      text: preview.value.strippedText,
      candidateName: candidateName.value.trim() || null,
      employerMode: employerMode.value,
      ...(employerMode.value === 'remove_myself' ? { editedText: editedText.value } : {}),
      aiConsent: aiConsent.value,
      payDataConsent: payDataConsent.value
    });
    if (payDataConsent.value !== props.initialPayDataConsent) {
      emit('payDataConsentSaved', payDataConsent.value);
    }
    step.value = 'preview';
  } catch (caught) {
    error.value = errorMessage(caught);
  } finally {
    busy.value = false;
  }
};

const startOver = (): void => {
  step.value = 'upload';
  file.value = null;
  preview.value = null;
  result.value = null;
  editedText.value = '';
  candidateName.value = '';
  employerMode.value = null;
  error.value = '';
};
</script>
