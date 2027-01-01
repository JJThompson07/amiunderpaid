<template>
  <div class="space-y-6" data-testid="cv-upload">
    <!-- where the user is: upload → check details → confirm and save → AI read (optional). Every
         step has its own titled section below (openspec account-navigation); the row stays on
         screen from sm, and a phone gets a progress bar instead. -->
    <ol
      class="hidden gap-3 sm:grid sm:grid-cols-4"
      :aria-label="$t('account.cv.steps.label')"
      data-testid="cv-steps">
      <li
        v-for="(item, index) in STEPS"
        :key="item.key"
        class="flex items-center gap-2.5 px-3.5 py-3 text-sm rounded-2xl"
        :class="
          index === stepIndex
            ? 'text-white bg-primary-700 font-extrabold'
            : index < stepIndex
              ? 'bg-white border border-primary-200 font-bold text-slate-900'
              : 'bg-white border border-slate-200 font-bold text-slate-600'
        "
        :aria-current="index === stepIndex ? 'step' : undefined"
        :data-testid="`cv-step-${item.key}`">
        <span
          class="grid text-xs font-black rounded-full w-7 h-7 shrink-0 place-items-center"
          :class="
            index === stepIndex
              ? 'bg-white text-primary-700'
              : index < stepIndex
                ? 'bg-positive-600 text-white'
                : 'bg-slate-100'
          ">
          <CheckIcon v-if="index < stepIndex" class="w-4 h-4" aria-hidden="true" />
          <template v-else>{{ index + 1 }}</template>
        </span>
        <span class="min-w-0">{{ $t(`account.cv.steps.${item.key}`) }}</span>
      </li>
    </ol>
    <div
      class="space-y-2 sm:hidden"
      role="progressbar"
      aria-valuemin="1"
      :aria-valuemax="STEPS.length"
      :aria-valuenow="stepIndex + 1"
      :aria-valuetext="progressText"
      data-testid="cv-steps-mobile">
      <div class="grid grid-cols-4 gap-1.5" aria-hidden="true">
        <span
          v-for="(item, index) in STEPS"
          :key="item.key"
          class="h-1.5 rounded-full"
          :class="
            index < stepIndex
              ? 'bg-positive-600'
              : index === stepIndex
                ? 'bg-primary-600'
                : 'bg-slate-300'
          " />
      </div>
      <p class="text-sm font-bold text-primary-700">{{ progressText }}</p>
    </div>

    <!-- 1. upload: the agreed notice, the file and both checkboxes (spec Step 1 wording) -->
    <AccountCvStepSection
      step-key="upload"
      :number="1"
      :title="$t('account.cv.steps.upload')"
      :state="stateOf(0)"
      :line="file?.name ?? ''">
      <form class="space-y-5" @submit.prevent="upload">
        <div
          class="p-4 border rounded-2xl border-primary-100 bg-primary-50"
          data-testid="cv-notice">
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
          <span class="text-sm font-semibold text-slate-800">{{
            $t('account.cv.ai-consent')
          }}</span>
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
        <NuxtLink
          to="/account/profile?mode=manual"
          class="block text-sm font-bold text-center text-primary-700 hover:text-primary-800"
          data-testid="cv-manual-entry">
          {{ $t('account.cv.manual-entry') }}
        </NuxtLink>
      </form>
      <template #action>
        <!-- one way back to a new file, from whichever step they're on -->
        <button
          v-if="step === 'review'"
          type="button"
          class="inline-flex items-center px-3 text-sm font-extrabold rounded-lg min-h-11 text-primary-700 hover:bg-primary-50 disabled:opacity-50"
          :disabled="busy"
          data-testid="cv-back"
          @click="startOver">
          {{ $t('account.cv.back') }}
        </button>
        <button
          v-else-if="step === 'preview' || !isAtLimit"
          type="button"
          class="inline-flex items-center px-3 text-sm font-extrabold rounded-lg min-h-11 text-primary-700 hover:bg-primary-50 disabled:opacity-50"
          :disabled="busy"
          data-testid="cv-start-over"
          @click="startOver">
          {{ $t('account.cv.preview.start-over') }}
        </button>
      </template>
    </AccountCvStepSection>

    <!-- 2. review: the name check and the employer choice (spec Step 1) -->
    <AccountCvStepSection
      step-key="check"
      :number="2"
      :title="$t('account.cv.steps.check')"
      :state="stateOf(1)"
      :line="stateOf(1) === 'done' ? employerModeLabel : $t('account.cv.steps.about.check')">
      <form v-if="preview" class="space-y-6" @submit.prevent="confirm">
        <p class="text-sm font-bold text-slate-700">{{ $t('account.cv.review.title') }}</p>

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
        </div>
      </form>
      <template #action>
        <button
          v-if="step === 'preview'"
          type="button"
          class="inline-flex items-center px-3 text-sm font-extrabold rounded-lg min-h-11 text-primary-700 hover:bg-primary-50 disabled:opacity-50"
          :disabled="busy"
          data-testid="cv-back-to-check"
          @click="backToCheck">
          {{ $t('account.cv.back-to-check') }}
        </button>
      </template>
    </AccountCvStepSection>

    <!-- 3. confirm and save: the exact anonymised text beside the save panel (openspec saved-cvs) -->
    <AccountCvStepSection
      step-key="save"
      :number="3"
      :title="$t('account.cv.steps.save')"
      :state="stateOf(2)"
      :line="
        stateOf(2) === 'done'
          ? (savedCv?.name ?? '')
          : $t('account.cv.steps.about.save', { max: CV_MAX_SAVED })
      ">
      <div v-if="result" class="grid gap-6 min-[900px]:grid-cols-3" data-testid="cv-preview">
        <section
          class="min-w-0 p-5 border rounded-2xl border-slate-200 bg-slate-50/60 min-[900px]:col-span-2">
          <h3 class="flex items-center gap-3 text-base font-black text-slate-900">
            <span
              class="grid w-9 h-9 rounded-xl place-items-center bg-secondary-100 text-secondary-700">
              <EyeIcon class="w-5 h-5" />
            </span>
            {{ $t('account.cv.preview.title') }}
          </h3>
          <p class="mt-1 text-sm text-slate-600">{{ $t('account.cv.preview.note') }}</p>
          <div
            v-if="placeholders.length"
            class="flex flex-wrap gap-2 mt-4 text-xs"
            data-testid="cv-placeholders">
            <span class="px-2 py-1 font-bold rounded-lg bg-slate-100 text-slate-600">
              {{ $t('account.cv.preview.placeholders') }}
            </span>
            <span
              v-for="[placeholder, name] in placeholders"
              :key="placeholder"
              class="px-2 py-1 rounded-lg bg-slate-100 text-slate-600">
              {{ placeholder }}: {{ name }}
            </span>
          </div>
          <pre
            class="p-4 mt-4 overflow-auto text-xs whitespace-pre-wrap border max-h-[32rem] rounded-xl border-slate-200 bg-slate-50 text-slate-800"
            data-testid="cv-anonymised-text"
            >{{ result.anonymisedText }}</pre>
        </section>

        <aside
          class="self-start overflow-hidden bg-white border shadow-lg rounded-2xl border-slate-200 min-[900px]:sticky min-[900px]:top-24"
          data-testid="cv-save-panel">
          <div class="px-6 py-5 text-white bg-linear-to-br from-primary-600 to-secondary-700">
            <h3 class="flex items-center gap-2 text-lg font-black">
              <CheckIcon class="w-5 h-5" />
              {{ $t('account.cv.save.title') }}
            </h3>
            <p class="mt-1 text-sm text-primary-100">
              {{ $t('account.cv.save.intro', { max: CV_MAX_SAVED }) }}
            </p>
          </div>
          <form class="p-6 space-y-4" @submit.prevent="save">
            <label class="block">
              <span class="block mb-1 text-xs font-bold tracking-wider uppercase text-slate-500">
                {{ $t('account.cv.save.name-label') }}
              </span>
              <input
                v-model="cvName"
                type="text"
                required
                :maxlength="CV_SAVED_NAME_MAX"
                class="w-full px-3 py-2 text-sm border rounded-lg border-slate-300 focus:outline-none focus:ring-2 focus:ring-primary-500"
                data-testid="cv-save-name" />
              <span class="block mt-1 text-xs text-slate-500">
                {{ $t('account.cv.save.name-help') }}
              </span>
            </label>
            <label
              class="flex items-start gap-3 p-3 border rounded-xl border-slate-200 bg-slate-50"
              :class="isFirstCv ? 'cursor-default' : 'cursor-pointer'"
              data-testid="cv-save-in-use">
              <input
                v-model="useForResults"
                type="checkbox"
                :disabled="isFirstCv"
                class="w-4 h-4 mt-0.5 rounded accent-primary-600"
                data-testid="cv-save-in-use-input" />
              <span>
                <span class="block text-sm font-semibold text-slate-800">
                  {{ $t('account.cv.save.in-use-label') }}
                </span>
                <span class="block mt-0.5 text-xs text-slate-500" data-testid="cv-save-in-use-help">
                  {{
                    isFirstCv || !inUseCv
                      ? $t('account.cv.save.in-use-first')
                      : $t('account.cv.save.in-use-replace', { name: inUseCv.name })
                  }}
                </span>
              </span>
            </label>
            <AmIButton
              type="submit"
              text-colour="text-white"
              class="w-full text-center"
              :loading="busy"
              :disabled="busy || !normalizeSavedCvName(cvName)"
              :title="$t('account.cv.save.submit')"
              data-testid="cv-save-submit">
              {{ busy ? $t('account.cv.save.saving') : $t('account.cv.save.submit') }}
            </AmIButton>
            <p
              class="flex items-start gap-2 pt-4 text-xs border-t text-slate-500 border-slate-200"
              data-testid="cv-save-lock">
              <LockIcon class="w-4 h-4 mt-0.5 shrink-0" />
              {{ $t('account.cv.save.lock') }}
            </p>
          </form>
        </aside>
      </div>
    </AccountCvStepSection>

    <!-- 4. saved: the CV collapsed to a named card, beside the optional AI read -->
    <AccountCvStepSection
      step-key="read"
      :number="4"
      :title="$t('account.cv.steps.read')"
      :state="stateOf(3)"
      :line="$t('account.cv.steps.about.read')">
      <div v-if="savedCv" class="space-y-6" data-testid="cv-saved">
        <p
          class="flex items-center gap-2 p-4 text-sm font-bold border rounded-2xl border-positive-100 bg-positive-50 text-positive-700"
          role="status"
          data-testid="cv-saved-banner">
          <CheckIcon class="w-4 h-4 shrink-0" />
          {{ $t('account.cv.saved.banner', { name: savedCv.name }) }}
        </p>

        <div class="grid gap-6 min-[900px]:grid-cols-3">
          <section class="min-w-0 space-y-3 min-[900px]:col-span-2">
            <div
              class="bg-white border-2 shadow-xl rounded-3xl"
              :class="savedCv.inUse ? 'border-primary-500' : 'border-slate-200'"
              data-testid="cv-saved-card">
              <button
                type="button"
                class="flex items-center w-full gap-3 p-5 text-left"
                :aria-expanded="expanded"
                :aria-label="expanded ? $t('account.cv.saved.hide') : $t('account.cv.saved.show')"
                data-testid="cv-saved-toggle"
                @click="expanded = !expanded">
                <span
                  class="grid w-10 h-10 rounded-xl bg-primary-50 text-primary-700 place-items-center">
                  <FileTextIcon class="w-5 h-5" />
                </span>
                <span class="flex-1 min-w-0">
                  <span
                    class="block font-black truncate text-slate-900"
                    data-testid="cv-saved-name">
                    {{ savedCv.name }}
                  </span>
                  <span class="block text-xs text-slate-500">
                    {{ $t('account.cv.saved.just-now') }} ·
                    {{ $t('account.cv.saved.words', { count: savedCv.wordCount }) }}
                  </span>
                </span>
                <span
                  v-if="savedCv.inUse"
                  class="hidden sm:inline-flex items-center gap-1 px-2 py-0.5 text-xs font-bold text-white rounded-full bg-primary-600"
                  data-testid="cv-saved-in-use">
                  <StarIcon class="w-3 h-3" />
                  {{ $t('account.cv.saved.in-use') }}
                </span>
                <ChevronDownIcon
                  class="w-5 h-5 transition-transform text-slate-400"
                  :class="{ 'rotate-180': expanded }" />
              </button>
              <!-- CODE_STANDARDS §5: grid rows, never a fixed max-height -->
              <div
                class="grid transition-all duration-300 ease-in-out"
                :class="expanded ? 'grid-rows-[1fr]' : 'grid-rows-[0fr]'"
                data-testid="cv-saved-body">
                <div class="min-w-0 overflow-hidden">
                  <pre
                    class="p-4 mx-5 mb-5 overflow-auto text-xs whitespace-pre-wrap border max-h-80 rounded-xl border-slate-200 bg-slate-50 text-slate-800"
                    data-testid="cv-saved-text"
                    >{{ savedCv.anonymisedText }}</pre>
                </div>
              </div>
            </div>
            <NuxtLink
              to="/account/cvs"
              class="inline-flex items-center gap-1 text-sm font-bold text-primary-600 hover:text-primary-700"
              data-testid="cv-see-all">
              {{ $t('account.cv.saved.see-all') }}
              <ChevronRightIcon class="w-4 h-4" />
            </NuxtLink>
          </section>

          <aside
            class="self-start p-6 border shadow-xl rounded-3xl border-secondary-200 bg-linear-to-br from-secondary-50 to-white"
            data-testid="cv-read-panel">
            <span class="grid text-white w-9 h-9 rounded-xl place-items-center bg-secondary-600">
              <SparklesIcon class="w-5 h-5" />
            </span>
            <h3 class="mt-2 text-lg font-black text-slate-900">
              {{ $t('account.cv.read.panel-title') }}
            </h3>
            <p v-if="savedCv.read" class="mt-1 text-sm text-slate-600" data-testid="cv-read-done">
              {{ $t('account.cv.read.done') }}
            </p>
            <p
              v-else-if="skipped"
              class="mt-1 text-sm text-slate-600"
              data-testid="cv-read-skipped">
              {{ $t('account.cv.read.skipped') }}
            </p>
            <template v-else>
              <p class="mt-1 mb-4 text-sm text-slate-600">
                {{
                  freeReadUsed
                    ? $t('account.cv.read.panel-intro-paid')
                    : $t('account.cv.read.panel-intro')
                }}
              </p>
              <AccountCvReadPanel
                :free-read-used="freeReadUsed"
                :email-verified="emailVerified"
                :busy="busy"
                :failed="readFailed"
                :credits-balance="creditsBalance"
                :costs="readCosts"
                :default-depth="profile?.defaultAiDepth ?? null"
                :return-to="`/account/cvs?cv=${savedCv.id}`"
                @read="readWithAi" />
              <button
                type="button"
                class="w-full px-4 py-2 mt-2 text-sm font-bold rounded-lg text-slate-600 hover:bg-slate-100 disabled:opacity-50"
                :disabled="busy"
                data-testid="cv-read-not-now"
                @click="skipped = true">
                {{ $t('account.cv.read.not-now') }}
              </button>
            </template>
          </aside>
        </div>

        <div
          v-if="savedCv.read"
          class="p-6 bg-white border shadow-xl md:p-8 rounded-3xl border-slate-200"
          data-testid="cv-extracted">
          <AccountCvReadResult :cv="savedCv.read.data" :display-name="displayName" />
          <NuxtLink
            :to="{ path: '/account/profile', query: { cv: savedCv.id } }"
            class="inline-flex items-center gap-2 px-4 py-2 mt-5 text-sm font-bold text-white rounded-lg bg-primary-600 hover:bg-primary-700"
            data-testid="cv-confirm-profile">
            {{ $t('account.cv.confirm-profile') }}
          </NuxtLink>
        </div>
      </div>
    </AccountCvStepSection>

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
// The CV upload flow (openspec cv-upload, cv-ai-reading, saved-cvs): upload → name check and
// employer choice → the exact anonymised text, named and saved to the account → the optional AI
// read of that saved CV. The file is never stored; the server saves the anonymised text only when
// the user presses Save, and keeps an AI read with the CV it read.
import {
  Check as CheckIcon,
  ChevronDown as ChevronDownIcon,
  ChevronRight as ChevronRightIcon,
  Eye as EyeIcon,
  FileText as FileTextIcon,
  Lock as LockIcon,
  Sparkles as SparklesIcon,
  Star as StarIcon
} from 'lucide-vue-next';
import type { CvStepState } from '~/components/Account/CvStepSection.vue';
import { cvErrorReason, isReadRefusal } from '~/helpers/cvErrorMessage';
import type { AiDepth } from '~~/shared/utils/cvRead';
import { depthCostsOf } from '~~/shared/utils/credits';
import {
  CV_MAX_NAME_LENGTH,
  CV_MAX_SAVED,
  CV_PAGE_BREAK,
  CV_SAVED_NAME_MAX,
  normalizeSavedCvName,
  validateCvFileClient
} from '~~/shared/utils/cvUpload';
import type {
  CvConfirmRequest,
  CvConfirmResponse,
  CvUploadPreview,
  EmployerMode
} from '~~/shared/utils/cvUpload';

const props = defineProps({
  /** The profile's saved pay-data choice, so the optional box starts as the user left it. */
  initialPayDataConsent: {
    type: Boolean,
    default: false
  },
  /** The AI read needs a verified email (Josh, 2026-12-17). */
  emailVerified: {
    type: Boolean,
    default: false
  },
  /** The one free AI read is already used: every read now costs credits (spend-credits). */
  freeCvReadUsed: {
    type: Boolean,
    default: false
  },
  /** Shown wherever the AI's answer says [Candidate]. */
  displayName: {
    type: String,
    default: ''
  }
});
const emit = defineEmits<{
  (e: 'payDataConsentSaved', value: boolean): void;
  (e: 'freeCvReadUsed'): void;
}>();

const EMPLOYER_MODE_KEYS: { value: EmployerMode; key: string }[] = [
  { value: 'keep', key: 'keep' },
  { value: 'remove_myself', key: 'remove-myself' },
  { value: 'remove_for_me', key: 'remove-for-me' }
];
const STEPS = [
  { key: 'upload', step: 'upload' },
  { key: 'check', step: 'review' },
  { key: 'save', step: 'preview' },
  { key: 'read', step: 'saved' }
] as const;
type Step = (typeof STEPS)[number]['step'];

const { confirmCv, errorMessage, readCv, uploadCv } = useCvUpload();
const { count, cvs, inUseCv, isAtLimit, saveCv } = useSavedCvs();
const { profile } = useConsumerAccount();
const { balance: creditsBalance, loadCredits, toolCosts } = useConsumerCredits();
// the read's prices in force (openspec ai-usage-tracking)
const readCosts = computed(() => depthCostsOf(toolCosts.value.cv_reread));
// the read step prices paid reads from the balance; the server checks it again anyway
onMounted(() => {
  // forced, so the prices shown are today's
  loadCredits(true).catch(() => undefined);
});

const step = ref<Step>('upload');
const stepIndex = computed(() => STEPS.findIndex((item) => item.step === step.value));
const stateOf = (index: number): CvStepState =>
  index < stepIndex.value ? 'done' : index === stepIndex.value ? 'current' : 'upcoming';
const { t } = useI18n();
// "Step 2 of 4 · Check details", for the phone's progress bar
const progressText = computed(() => {
  const current = STEPS[stepIndex.value];
  return current
    ? `${t('account.cv.steps.progress', { n: stepIndex.value + 1, total: STEPS.length })} · ${t(`account.cv.steps.${current.key}`)}`
    : '';
});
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
// what was confirmed, sent again with the name to save: the server anonymises it again itself
const confirmed = ref<CvConfirmRequest | null>(null);
const cvName = ref('');
const useForResults = ref(true);
const savedId = ref<string | null>(null);
// the CV from the shared list, so its AI read shows here as soon as it lands
const savedCv = computed(() => cvs.value.find((cv) => cv.id === savedId.value) ?? null);
const expanded = ref(false);
const skipped = ref(false);
const readFailed = ref(false);
const usedHere = ref(false);
const freeReadUsed = computed(() => props.freeCvReadUsed || usedHere.value);
// the first CV is always the one in use (openspec saved-cvs)
const isFirstCv = computed(() => count.value === 0);

const placeholders = computed(() => Object.entries(result.value?.employerMap ?? {}));
// the choice made at Check details, for its folded line
const employerModeLabel = computed(() => {
  const mode = EMPLOYER_MODE_KEYS.find((item) => item.value === employerMode.value);
  return mode ? t(`account.cv.employers.${mode.key}.label`) : '';
});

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
    const request: CvConfirmRequest = {
      text: preview.value.strippedText,
      candidateName: candidateName.value.trim() || null,
      employerMode: employerMode.value,
      ...(employerMode.value === 'remove_myself' ? { editedText: editedText.value } : {}),
      aiConsent: aiConsent.value
    };
    result.value = await confirmCv({ ...request, payDataConsent: payDataConsent.value });
    confirmed.value = request;
    cvName.value = result.value.proposedTitle ?? '';
    useForResults.value = true;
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

const save = async (): Promise<void> => {
  const name = normalizeSavedCvName(cvName.value);
  if (busy.value || !confirmed.value || !name) {
    return;
  }
  busy.value = true;
  error.value = '';
  try {
    const cv = await saveCv({
      ...confirmed.value,
      name,
      inUse: isFirstCv.value || useForResults.value
    });
    savedId.value = cv.id;
    expanded.value = false;
    skipped.value = false;
    readFailed.value = false;
    step.value = 'saved';
  } catch (caught) {
    error.value = errorMessage(caught);
  } finally {
    busy.value = false;
  }
};

const readWithAi = async (depth: AiDepth, makeDefault: boolean): Promise<void> => {
  if (busy.value || !savedId.value) {
    return;
  }
  busy.value = true;
  error.value = '';
  const wasFree = !freeReadUsed.value;
  try {
    await readCv({ cvId: savedId.value, depth, ...(makeDefault ? { makeDefault } : {}) });
    usedHere.value = true;
    readFailed.value = false;
    if (wasFree) {
      emit('freeCvReadUsed');
    }
  } catch (caught) {
    error.value = errorMessage(caught);
    const reason = cvErrorReason(caught);
    // used in another tab meanwhile: the panel turns into a paid read rather than a retry
    // a refusal isn't a failed read (short, or a new price to show): drop an earlier "Try again"
    readFailed.value = !isReadRefusal(reason);
    if (reason === 'free-read-already-used') {
      usedHere.value = true;
    }
  } finally {
    busy.value = false;
  }
};

// Confirm and save back to Check details (openspec account-navigation): the upload's preview and
// every edit stay, and the confirmed copy goes, so only a fresh confirm can be saved. Confirming
// again uses no AI and no credits.
const backToCheck = (): void => {
  if (busy.value) {
    return;
  }
  result.value = null;
  confirmed.value = null;
  cvName.value = '';
  error.value = '';
  step.value = 'review';
};

const startOver = (): void => {
  confirmed.value = null;
  savedId.value = null;
  skipped.value = false;
  readFailed.value = false;
  step.value = 'upload';
  file.value = null;
  preview.value = null;
  result.value = null;
  editedText.value = '';
  candidateName.value = '';
  cvName.value = '';
  employerMode.value = null;
  error.value = '';
};
</script>
