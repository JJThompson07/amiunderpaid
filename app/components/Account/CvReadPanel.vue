<template>
  <div class="space-y-3 min-w-0" data-testid="cv-read">
    <p
      v-if="!emailVerified"
      class="p-4 text-sm border rounded-2xl border-amber-200 bg-amber-50 text-amber-900"
      data-testid="cv-read-verify">
      {{ $t('account.cv.read.verify') }}
    </p>
    <form v-else class="space-y-3" @submit.prevent="submit">
      <p
        v-if="toppedUp && !failed"
        class="flex items-center gap-3 p-3 text-sm font-bold border rounded-xl bg-positive-50 border-positive-100 text-positive-700"
        data-testid="cv-read-topped-up">
        <CheckIcon class="w-5 h-5 shrink-0" />
        {{ $t('account.cv.read.topped-up', { count: toppedUp }) }}
      </p>
      <div
        v-if="failed && freeReadUsed"
        class="p-3 text-sm border rounded-xl bg-red-50 border-red-100 text-red-700"
        data-testid="cv-read-failed-paid">
        <p class="font-bold">{{ $t('account.cv.read.failed-paid') }}</p>
      </div>
      <fieldset class="space-y-2" data-testid="cv-depths">
        <legend class="mb-1 text-sm font-bold text-slate-800">
          {{ $t('account.cv.read.title') }}
        </legend>
        <p v-if="!freeReadUsed" class="mb-2 text-xs text-slate-500" data-testid="cv-read-free">
          {{ $t('account.cv.read.free') }}
        </p>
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
          <span class="flex-1 min-w-0">
            <span class="block text-sm font-semibold text-slate-800">
              {{ $t(`account.depths.${option}.label`) }}
              <span
                v-if="option === defaultDepth"
                class="ml-1 px-1.5 py-0.5 text-xs font-bold rounded bg-primary-100 text-primary-700"
                :data-testid="`cv-depth-default-${option}`">
                {{ $t('account.cv.read.your-default') }}
              </span>
            </span>
            <span class="block mt-1 text-xs text-slate-500">
              {{ $t(`account.depths.${option}.description`) }}
            </span>
          </span>
          <b
            v-if="freeReadUsed"
            class="text-sm shrink-0 text-slate-800"
            :data-testid="`cv-depth-cost-${option}`">
            {{ $t('account.cv.read.cost', { count: costOf(option) }, costOf(option)) }}
          </b>
        </label>
      </fieldset>
      <div
        v-if="short"
        class="flex flex-wrap items-center justify-between gap-3 p-3 text-sm rounded-xl bg-warning-100 text-warning-800"
        data-testid="cv-read-short">
        <span class="font-bold">
          {{ $t('account.cv.read.need-more', { need: cost, have: creditsBalance }, cost) }}
        </span>
        <NuxtLink
          :to="topUpLink"
          class="px-3 py-1.5 text-xs font-bold text-white rounded-lg bg-warning-800 hover:bg-warning-900"
          data-testid="cv-read-top-up">
          {{ $t('account.cv.read.top-up') }}
        </NuxtLink>
      </div>
      <p v-if="failed" class="text-xs text-slate-600" data-testid="cv-read-manual-note">
        {{ $t('account.cv.read.manual-later') }}
        <NuxtLink
          to="/account/profile?mode=manual"
          class="font-bold underline text-primary-700 hover:text-primary-800"
          data-testid="cv-read-manual-link">
          {{ $t('account.cv.read.manual-link') }}
        </NuxtLink>
      </p>
      <label
        v-if="offerDefault"
        class="flex items-center gap-3 text-sm cursor-pointer"
        data-testid="cv-read-make-default">
        <input v-model="makeDefault" type="checkbox" class="w-4 h-4 accent-primary-600" />
        <span>{{ $t('account.cv.read.make-default') }}</span>
      </label>
      <div class="flex flex-wrap items-center gap-3">
        <AmIButton
          type="submit"
          text-colour="text-white"
          class="flex-1 text-center"
          :loading="busy"
          :disabled="busy || !depth || short"
          :title="submitLabel"
          data-testid="cv-read-submit">
          {{ busy ? $t('account.cv.read.reading') : submitLabel }}
        </AmIButton>
        <span
          v-if="freeReadUsed && creditsBalance !== null"
          class="text-xs font-bold text-slate-500"
          data-testid="cv-read-balance">
          {{ $t('account.cv.read.balance', { count: creditsBalance }, creditsBalance) }}
        </span>
      </div>
    </form>
  </div>
</template>

<script setup lang="ts">
// The AI read's depth choice (openspec cv-ai-reading, saved-cvs, spend-credits), shared by the
// post-save step on /account/cv and a saved CV on /account/cvs. The first read is free; after it
// each depth shows its price, the button says what one press spends, and a depth the balance
// can't cover offers Top up, which comes back here. Nothing is picked until the user has a default.
import { Check as CheckIcon } from 'lucide-vue-next';
import type { PropType } from 'vue';
import { creditCostFor } from '~~/shared/utils/credits';
import { AI_DEPTHS } from '~~/shared/utils/cvRead';
import type { AiDepth } from '~~/shared/utils/cvRead';

const props = defineProps({
  /** The one free read is used: every read now costs credits by depth. */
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
  },
  /** The balance, or null while it's loading (the server checks it anyway). */
  creditsBalance: {
    type: Number as PropType<number | null>,
    default: null
  },
  /** The account's default depth, pre-picked; null is "Ask me each time". */
  defaultDepth: {
    type: String as PropType<AiDepth | null>,
    default: null
  },
  /** The depth picked before a top-up, picked again on the way back. */
  initialDepth: {
    type: String as PropType<AiDepth | null>,
    default: null
  },
  /** The `/account/…` page Top up comes back to. */
  returnTo: {
    type: String as PropType<string | null>,
    default: null
  },
  /** Credits just added by a top-up, for the banner. */
  toppedUp: {
    type: Number as PropType<number | null>,
    default: null
  },
  /** The read's current price at each depth (openspec ai-usage-tracking); the defaults if not given. */
  costs: {
    type: Object as PropType<Record<AiDepth, number> | null>,
    default: null
  }
});
const emit = defineEmits<{ (e: 'read', depth: AiDepth, makeDefault: boolean): void }>();
const { t } = useI18n();

// keeps each panel's radio group apart where two are on the page (the desktop viewer and the
// mobile accordion on /account/cvs)
const uid = useId();
const depth = ref<AiDepth | null>(props.initialDepth ?? props.defaultDepth);
const makeDefault = ref(false);

// the profile can load after the panel: its default is picked then, unless the user chose already
watch(
  () => props.defaultDepth,
  (value) => {
    if (depth.value === null) {
      depth.value = value;
    }
  }
);

const costOf = (option: AiDepth): number =>
  props.costs?.[option] ?? creditCostFor('cv_reread', option);
const cost = computed(() => (depth.value ? costOf(depth.value) : 0));
const short = computed(
  () =>
    props.freeReadUsed &&
    depth.value !== null &&
    props.creditsBalance !== null &&
    cost.value > props.creditsBalance
);
const offerDefault = computed(() => depth.value !== null && depth.value !== props.defaultDepth);
watch(offerDefault, (offered) => {
  if (!offered) {
    makeDefault.value = false;
  }
});

const submitLabel = computed(() => {
  if (props.failed) {
    return t('account.cv.read.retry');
  }
  return props.freeReadUsed && depth.value
    ? t('account.cv.read.submit-paid', { count: cost.value }, cost.value)
    : t('account.cv.read.submit');
});

const topUpLink = computed(() => {
  const back = props.returnTo
    ? `${props.returnTo}${props.returnTo.includes('?') ? '&' : '?'}depth=${depth.value}`
    : null;
  return { path: '/account/credits', query: back ? { returnTo: back } : {}, hash: '#buy' };
});

const submit = (): void => {
  if (depth.value && !short.value && !props.busy) {
    emit('read', depth.value, offerDefault.value && makeDefault.value);
  }
};
</script>
