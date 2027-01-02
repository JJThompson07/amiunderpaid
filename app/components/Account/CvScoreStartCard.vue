<template>
  <!-- the CV in use is read: confirm it as the profile and score it here, or check it first -->
  <section
    v-if="readyCv"
    class="p-6 bg-white border shadow-xl md:p-8 rounded-3xl border-primary-200"
    data-testid="cv-score-ready">
    <span
      class="inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-bold rounded-full bg-primary-50 text-primary-700">
      <FileTextIcon class="w-3.5 h-3.5" aria-hidden="true" />{{ readyCv.name }}
    </span>
    <h1 class="mt-3 text-2xl font-black text-slate-900">
      {{ $t('account.cv-score.ready.title') }}
    </h1>
    <p class="mt-2 text-sm text-slate-600">
      {{ $t('account.cv-score.ready.body', { name: readyCv.name }) }}
    </p>
    <p
      v-if="confirmError"
      role="alert"
      class="p-3 mt-4 text-sm font-semibold text-red-600 border border-red-100 rounded-xl bg-red-50"
      data-testid="cv-score-ready-error">
      {{ confirmError }}
    </p>
    <div class="flex flex-wrap gap-2 mt-5">
      <button
        type="button"
        class="inline-flex items-center gap-2 px-4 py-2.5 text-sm font-bold text-white rounded-xl bg-primary-600 hover:bg-primary-700 disabled:opacity-60"
        :class="{ 'cursor-wait': confirming }"
        :disabled="confirming"
        :aria-busy="confirming || undefined"
        data-testid="cv-score-confirm-and-score"
        @click="confirmAndScore(readyCv)">
        <LoaderCircleIcon
          v-if="confirming"
          class="w-4 h-4 animate-spin motion-reduce:animate-none"
          aria-hidden="true" />
        <CheckIcon v-else class="w-4 h-4" aria-hidden="true" />
        {{
          confirming
            ? $t('account.cv-score.ready.confirming')
            : $t('account.cv-score.ready.confirm')
        }}
      </button>
      <NuxtLink
        :to="{ path: '/account/profile', query: { cv: readyCv.id } }"
        class="inline-flex items-center gap-2 px-4 py-2.5 text-sm font-bold bg-white border rounded-xl text-primary-700 border-primary-200 hover:bg-primary-50"
        data-testid="cv-score-check-first">
        <PencilIcon class="w-4 h-4" aria-hidden="true" />
        {{ $t('account.cv-score.ready.check-first') }}
      </NuxtLink>
    </div>
    <NuxtLink
      v-if="cvs.length > 1"
      to="/account/cvs"
      class="inline-block mt-4 text-xs font-bold underline text-slate-500 hover:text-primary-700"
      data-testid="cv-score-ready-switch">
      {{ $t('account.cv-score.ready.switch-cv') }}
    </NuxtLink>
  </section>

  <!-- the CV in use isn't read yet: read it here first -->
  <section
    v-else-if="unreadCv"
    class="p-6 space-y-4 bg-white border shadow-xl md:p-8 rounded-3xl border-slate-200"
    data-testid="cv-score-read-first">
    <AccountVerifyEmail v-if="!emailVerified" @verified="verified = true" />
    <div>
      <span
        class="inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-bold rounded-full bg-slate-100 text-slate-700">
        <FileTextIcon class="w-3.5 h-3.5" aria-hidden="true" />{{ unreadCv.name }}
      </span>
      <h1 class="mt-3 text-2xl font-black text-slate-900">
        {{ $t('account.cv-score.read-first.title') }}
      </h1>
      <p class="mt-2 text-sm text-slate-600">
        {{ $t('account.cv-score.read-first.body', { name: unreadCv.name }) }}
      </p>
    </div>
    <p
      v-if="readError"
      role="alert"
      class="p-3 text-sm font-semibold text-red-600 border border-red-100 rounded-xl bg-red-50"
      data-testid="cv-score-read-error">
      {{ readError }}
    </p>
    <AccountCvReadPanel
      :free-read-used="freeReadUsed"
      :email-verified="emailVerified"
      :busy="reading"
      :failed="readFailed"
      :credits-balance="creditsBalance"
      :costs="readCosts"
      :default-depth="profile?.defaultAiDepth ?? null"
      :initial-depth="initialDepth"
      return-to="/account/score"
      :topped-up="toppedUp"
      @read="(depth, makeDefault) => read(unreadCv!, depth, makeDefault)" />
    <div class="flex flex-wrap gap-x-4 gap-y-2 pt-4 text-xs font-bold border-t border-slate-100">
      <NuxtLink
        to="/account/cv"
        class="underline text-slate-500 hover:text-primary-700"
        data-testid="cv-score-read-first-upload">
        {{ $t('account.cv-score.read-first.upload-new') }}
      </NuxtLink>
      <NuxtLink
        to="/account/profile?mode=manual"
        class="underline text-slate-500 hover:text-primary-700"
        data-testid="cv-score-read-first-manual">
        {{ $t('account.cv-score.read-first.manual') }}
      </NuxtLink>
      <NuxtLink
        v-if="cvs.length > 1"
        to="/account/cvs"
        class="underline text-slate-500 hover:text-primary-700"
        data-testid="cv-score-read-first-switch">
        {{ $t('account.cv-score.read-first.switch-cv') }}
      </NuxtLink>
    </div>
  </section>

  <!-- no CV in use (or the profile or CVs couldn't load): the usual ways to start -->
  <section
    v-else
    class="p-6 bg-white border shadow-xl md:p-8 rounded-3xl border-slate-200"
    data-testid="cv-score-empty">
    <h1 class="text-2xl font-black text-slate-900">{{ $t('account.cv-score.empty.title') }}</h1>
    <p class="mt-2 text-sm text-slate-600">{{ $t('account.cv-score.empty.body') }}</p>
    <AccountCvStartChoice class="mt-4" testid-prefix="cv-score-empty" />
  </section>
</template>

<script setup lang="ts">
// How /account/score starts when there's no career profile yet (openspec cv-score-confirm). With
// a read CV in use, "Confirm and score" saves that read as the profile, scored on save, so the
// page turns into the checklist or the score in place; "Check it first" opens it on
// /account/profile. A CV in use that isn't read yet is read here first. Without one, the usual
// start choice. The page renders this only once the profile and CVs have loaded (or failed).
import type { PropType } from 'vue';
import {
  Check as CheckIcon,
  FileText as FileTextIcon,
  LoaderCircle as LoaderCircleIcon,
  Pencil as PencilIcon
} from 'lucide-vue-next';
import { cvErrorReason, isReadRefusal } from '~/helpers/cvErrorMessage';
import { depthCostsOf } from '~~/shared/utils/credits';
import { isConsumerProfileComplete } from '~~/shared/utils/consumerAccount';
import type { AiDepth } from '~~/shared/utils/cvRead';
import type { SavedCv } from '~~/shared/utils/cvUpload';

defineProps({
  /** Back from a top-up: the depth that was picked, and the credits added. */
  initialDepth: { type: String as PropType<AiDepth | null>, default: null },
  toppedUp: { type: Number as PropType<number | null>, default: null }
});

const { t } = useI18n();
const { showToast } = useSystemToast();
const { profile, user } = useConsumerAccount();
const { cvs, inUseCv, loadCvs } = useSavedCvs();
const { errorMessage: saveErrorMessage } = useConfirmedCvProfile();
const { errorMessage: readErrorMessage, readCv } = useCvUpload();
const { confirmAndSaveCvRead } = useCvReadConfirm();
const { balance: creditsBalance, loadCredits, toolCosts } = useConsumerCredits();

// the profile gives the display name and the account's country; an incomplete one goes through
// /account first, as /account/profile sends it
const ready = computed(() => !!profile.value && isConsumerProfileComplete(profile.value));
const readyCv = computed(() => (ready.value && inUseCv.value?.read ? inUseCv.value : null));
const unreadCv = computed(() =>
  ready.value && inUseCv.value?.read === null ? inUseCv.value : null
);

// ---- Confirm and score ----
const confirming = ref(false);
const confirmError = ref('');
const confirmAndScore = async (cv: SavedCv): Promise<void> => {
  if (confirming.value || !profile.value) {
    return;
  }
  confirming.value = true;
  confirmError.value = '';
  try {
    // the account's own country, never the site's: the host only decides for signed-out visitors
    const result = await confirmAndSaveCvRead(cv, {
      displayName: profile.value.displayName ?? '',
      jobCountry: profile.value.country === 'usa' ? 'USA' : 'UK'
    });
    if (result === 'invalid-profile') {
      confirmError.value = t('account.cv-score.ready.needs-check');
    }
    // saved and scored: the versions state moves the page on to the checklist or the score
  } catch (caught) {
    const reason = cvErrorReason(caught);
    confirmError.value =
      reason === 'invalid-cv-profile'
        ? t('account.cv-score.ready.needs-check')
        : saveErrorMessage(caught);
    showToast(t('account.cv-score.ready.title'), confirmError.value, 'error');
    // deleted in another tab meanwhile: show the CVs as they are now
    if (reason === 'cv-not-found') {
      await loadCvs(true).catch(() => undefined);
    }
  } finally {
    confirming.value = false;
  }
};

// ---- reading the CV in use first, as /account/cvs does ----
const reading = ref(false);
const readFailed = ref(false);
const readError = ref('');
const usedHere = ref(false);
const verified = ref(false);
const emailVerified = computed(() => user.value?.emailVerified === true || verified.value);
const freeReadUsed = computed(() => usedHere.value || !!profile.value?.freeCvReadUsedAt);
const readCosts = computed(() => depthCostsOf(toolCosts.value.cv_reread));

const read = async (cv: SavedCv, depth: AiDepth, makeDefault: boolean): Promise<void> => {
  if (reading.value) {
    return;
  }
  reading.value = true;
  readError.value = '';
  try {
    // the read lands on the saved CV, so the card turns into "Ready to score" by itself
    await readCv({ cvId: cv.id, depth, ...(makeDefault ? { makeDefault } : {}) });
    readFailed.value = false;
    if (!freeReadUsed.value && profile.value) {
      profile.value.freeCvReadUsedAt = new Date().toISOString();
    }
    usedHere.value = true;
  } catch (caught) {
    const reason = cvErrorReason(caught);
    // a refusal isn't a failed read (short, or a new price to show): no "Try again" for it
    readFailed.value = !isReadRefusal(reason);
    if (reason === 'free-read-already-used') {
      usedHere.value = true;
    }
    readError.value = readErrorMessage(caught);
  } finally {
    reading.value = false;
  }
};

// paid reads are priced from the balance and today's prices; the server checks both again
watch(
  () => unreadCv.value?.id,
  (id) => {
    if (id) {
      loadCredits(true).catch(() => undefined);
    }
  },
  { immediate: true }
);
</script>
