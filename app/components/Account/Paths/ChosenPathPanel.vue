<template>
  <!-- "Your chosen path" under the web (openspec paths-web, Phase 6c): the path they are building
       move by move along the drawn routes' lines, as an open list row, with the hint for the next
       move. Before the unlock it's for this visit only; once unlocked, Done saves it to the account
       (openspec paths-unlock) and the panel shows the saved path, pinned even when the filters
       hide it, with why and a button to turn each such filter off (board 8, case 2). 6d-2b (openspec
       paths-gaps-and-report): the saved path's skill gaps, a link to the tree's report, and "Keep
       it" for the path a new choice replaced, forgotten if they leave it. -->
  <section
    class="p-4 bg-white shadow-sm rounded-3xl md:p-5"
    :class="saved ? 'ring-2 ring-primary-600' : ''"
    data-testid="paths-chosen">
    <div class="flex flex-wrap items-center gap-2">
      <h2 class="text-lg font-black text-slate-900">{{ $t('account.paths.choose.title') }}</h2>
      <span
        class="px-2 py-0.5 text-[10px] font-bold tracking-wider uppercase rounded-full"
        :class="
          saved || done ? 'bg-positive-100 text-positive-700' : 'bg-warning-100 text-warning-800'
        "
        data-testid="paths-chosen-status">
        {{
          saved
            ? $t('account.paths.choose.saved-pill')
            : done
              ? $t('account.paths.choose.done-pill')
              : $t('account.paths.choose.choosing')
        }}
      </span>
    </div>

    <template v-if="saved">
      <p class="mt-1 text-sm text-slate-600" data-testid="paths-chosen-note">
        {{ $t('account.paths.choose.saved-note') }}
        <NuxtLink
          v-if="reportTo"
          :to="reportTo"
          class="font-bold underline text-primary-700 hover:text-primary-800"
          data-testid="paths-chosen-report">
          {{ $t('account.paths.keep-it.report-link') }}
        </NuxtLink>
      </p>
      <div
        v-if="previous"
        class="flex flex-wrap items-start gap-3 p-3 mt-3 border rounded-2xl border-primary-200 bg-primary-50"
        data-testid="paths-keep-it">
        <BookmarkIcon class="w-5 h-5 mt-0.5 shrink-0 text-primary-700" aria-hidden="true" />
        <div class="flex-1 text-sm text-slate-700 min-w-48">
          <p>
            {{ $t('account.paths.keep-it.body', { route: previousRoute }) }}
          </p>
          <p v-if="keptFull" class="mt-1 font-semibold" data-testid="paths-keep-it-full">
            {{ $t('account.paths.keep-it.full', { count: MAX_KEPT_PATHS }) }}
          </p>
        </div>
        <div class="flex flex-wrap gap-2">
          <button
            v-if="!keptFull"
            type="button"
            :disabled="keeping"
            class="px-3 text-sm font-extrabold text-white min-h-10 rounded-xl bg-primary-600 hover:bg-primary-700 disabled:opacity-40"
            data-testid="paths-keep-it-keep"
            @click="emit('keep')">
            {{ keeping ? $t('account.paths.keep-it.keeping') : $t('account.paths.keep-it.keep') }}
          </button>
          <button
            type="button"
            :disabled="keeping"
            class="px-3 text-sm font-bold bg-white border min-h-10 rounded-xl border-slate-300 text-slate-900 hover:bg-slate-50 disabled:opacity-40"
            data-testid="paths-keep-it-dismiss"
            @click="emit('dismiss')">
            {{ $t('account.paths.keep-it.dismiss') }}
          </button>
        </div>
      </div>
      <div
        v-if="hiddenLines.length"
        class="flex flex-wrap items-start gap-3 p-3 mt-3 rounded-2xl bg-slate-100"
        data-testid="paths-chosen-hidden">
        <InfoIcon class="w-5 h-5 mt-0.5 shrink-0 text-slate-600" aria-hidden="true" />
        <div class="flex-1 text-sm text-slate-700 min-w-48">
          <p>
            <b>{{ $t('account.paths.hidden.title') }}</b
            >: {{ hiddenLines.map((line) => line.text).join('; ') }}.
          </p>
          <p>{{ $t('account.paths.hidden.keeps') }}</p>
        </div>
        <div class="flex flex-wrap gap-2">
          <button
            v-for="line in hiddenLines"
            :key="line.filter"
            type="button"
            class="px-3 text-sm font-bold bg-white border min-h-10 rounded-xl border-slate-300 text-slate-900 hover:bg-slate-50"
            :data-testid="`paths-chosen-turn-off-${line.filter}`"
            @click="emit('turnOff', line.filter)">
            {{ $t('account.paths.hidden.turn-off', { filter: line.filterName }) }}
          </button>
        </div>
      </div>
      <div class="flex flex-wrap gap-2 mt-3">
        <button
          type="button"
          :disabled="saving"
          class="px-3 text-sm font-bold bg-white border min-h-10 rounded-xl border-slate-300 text-slate-900 hover:bg-slate-50 disabled:opacity-40"
          data-testid="paths-chosen-change"
          @click="emit('change')">
          {{ $t('account.paths.choose.change') }}
        </button>
        <button
          type="button"
          :disabled="saving"
          class="px-3 text-sm font-bold underline min-h-10 text-primary-700 hover:text-primary-800 disabled:opacity-40"
          data-testid="paths-chosen-clear"
          @click="emit('clear')">
          {{ $t('account.paths.choose.clear') }}
        </button>
      </div>
    </template>

    <template v-else>
      <p class="mt-1 text-sm text-slate-600" data-testid="paths-chosen-hint">{{ hint }}</p>
      <div class="flex flex-wrap gap-2 mt-3">
        <button
          type="button"
          :disabled="!canBack || saving"
          class="px-3 text-sm font-bold bg-white border min-h-10 rounded-xl border-slate-300 text-slate-900 hover:bg-slate-50 disabled:opacity-40"
          data-testid="paths-chosen-back"
          @click="emit('back')">
          {{ $t('account.paths.choose.back') }}
        </button>
        <button
          type="button"
          :disabled="!canBack || saving"
          class="px-3 text-sm font-bold bg-white border min-h-10 rounded-xl border-slate-300 text-slate-900 hover:bg-slate-50 disabled:opacity-40"
          data-testid="paths-chosen-restart"
          @click="emit('restart')">
          {{ $t('account.paths.choose.restart') }}
        </button>
        <button
          type="button"
          :disabled="!view?.canStop || done || saving"
          class="px-4 text-sm font-extrabold text-white min-h-10 rounded-xl bg-primary-600 hover:bg-primary-700 disabled:opacity-40"
          data-testid="paths-chosen-done"
          @click="emit('done')">
          {{ saving ? $t('account.paths.choose.saving') : $t('account.paths.choose.done') }}
        </button>
        <button
          type="button"
          :disabled="saving"
          class="px-3 text-sm font-bold underline min-h-10 text-primary-700 hover:text-primary-800 disabled:opacity-40"
          data-testid="paths-chosen-clear"
          @click="emit('clear')">
          {{ $t('account.paths.choose.clear') }}
        </button>
      </div>
      <p class="mt-2 text-xs text-slate-500" data-testid="paths-chosen-note">
        {{
          unlocked ? $t('account.paths.choose.save-note') : $t('account.paths.choose.visit-only')
        }}
      </p>
    </template>

    <p
      v-if="error"
      class="mt-2 text-sm font-semibold text-red-600"
      data-testid="paths-chosen-error">
      {{ error }}
    </p>
    <div v-if="saved || view" class="mt-4">
      <AccountPathsPathList
        :paths="[saved ?? view!.path]"
        :user-job-title="userJobTitle"
        :user-pay="userPay"
        :currency="currency"
        :country="country"
        :show-key="false"
        :gaps="saved ? gaps : null"
        :dives="saved ? dives : null" />
    </div>
  </section>
</template>

<script setup lang="ts">
import { Bookmark as BookmarkIcon, Info as InfoIcon } from 'lucide-vue-next';
import type { PropType } from 'vue';
import type { ConsumerCountry } from '~~/shared/utils/consumerAccount';
import {
  type CareerPathView,
  type EssentialSkillsSlice,
  MAX_KEPT_PATHS,
  type PathFilterKey
} from '~~/shared/utils/skills';

const props = defineProps({
  /** The chosen path as a row, or null before the first move. */
  view: {
    type: Object as PropType<{ path: CareerPathView; canStop: boolean; hasNext: boolean } | null>,
    default: null
  },
  /** The path saved to the account: shown instead of the chooser. */
  saved: { type: Object as PropType<CareerPathView | null>, default: null },
  /** Why the filters hide the saved path, one line per filter, with the filter's name. */
  hiddenLines: {
    type: Array as PropType<{ filter: PathFilterKey; text: string; filterName: string }[]>,
    default: () => []
  },
  done: { type: Boolean, default: false },
  hint: { type: String, default: '' },
  canBack: { type: Boolean, default: false },
  /** Done saves to the account. */
  unlocked: { type: Boolean, default: false },
  saving: { type: Boolean, default: false },
  error: { type: String, default: '' },
  userJobTitle: { type: String, required: true },
  userPay: { type: Number as PropType<number | null>, default: null },
  currency: { type: String as PropType<'GBP' | 'USD'>, required: true },
  country: { type: String as PropType<ConsumerCountry>, required: true },
  /** Unlocked: what the saved path's skill gaps are worked out from. */
  gaps: {
    type: Object as PropType<{
      start: { soc: string | null; title: string };
      essentialSkills: EssentialSkillsSlice;
      cvMatchedSkillIds: string[] | null;
    } | null>,
    default: null
  },
  /** The tree's report, linked from the saved path. */
  reportTo: { type: String as PropType<string | null>, default: null },
  /** The chosen path a new choice replaced, offered as "Keep it". */
  previous: { type: Object as PropType<CareerPathView | null>, default: null },
  /** They've kept `MAX_KEPT_PATHS` already: "Keep it" says so instead. */
  keptFull: { type: Boolean, default: false },
  keeping: { type: Boolean, default: false },
  /** The saved path's plan or its "How do I get here?" (openspec paths-dive). */
  dives: {
    type: Object as PropType<Record<string, { diveId: string }> | null>,
    default: null
  }
});

const previousRoute = computed(() =>
  (props.previous?.steps ?? []).map((step) => step.title).join(' → ')
);

const emit = defineEmits<{
  back: [];
  restart: [];
  done: [];
  clear: [];
  change: [];
  turnOff: [filter: PathFilterKey];
  keep: [];
  dismiss: [];
}>();
</script>
