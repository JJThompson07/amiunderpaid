<template>
  <!-- "How do I get here?", Version C (openspec paths-dive, design §4): the move they're on next in
       the gradient panel with its actions in full, the rest after it on slate with their summaries,
       and at the bottom a paid rewrite and the versions. The focus follows their saved job: once
       it is a move's job, the next move takes the panel. A part plan (paths-dive-length) lists the
       moves it doesn't cover yet and offers to extend it for the gap in price. -->
  <div class="flex flex-col gap-6" data-testid="dive-plan">
    <section
      class="relative p-6 overflow-hidden text-white shadow-xl md:p-8 rounded-3xl bg-linear-to-br from-primary-600 via-primary-700 to-secondary-700"
      data-testid="dive-plan-focus">
      <span
        aria-hidden="true"
        class="absolute w-56 h-56 rounded-full -right-10 -top-16 bg-white/10" />
      <span
        aria-hidden="true"
        class="absolute w-40 h-40 rounded-full right-40 -bottom-20 bg-white/5" />
      <div class="relative">
        <p class="text-xs font-bold tracking-wider uppercase text-primary-100">
          {{ $t('account.paths.dive.plan.kicker') }}
        </p>
        <h1 class="mt-1 text-2xl font-black md:text-3xl">
          {{ $t('account.paths.dive.plan.title', { job: endTitle }) }}
        </h1>
        <ol
          class="flex flex-wrap items-center gap-x-1.5 gap-y-1 mt-3 text-sm text-primary-100"
          :aria-label="$t('account.paths.dive.plan.route')"
          data-testid="dive-plan-route">
          <li>{{ $t('account.paths.dive.plan.you-now', { job: dive.startTitle }) }}</li>
          <li
            v-for="(step, s) in dive.steps"
            :key="step.soc"
            class="flex items-center gap-1.5"
            :aria-current="!focus.reached && s === focus.index ? 'step' : undefined">
            <span aria-hidden="true">→</span>
            <span
              :class="
                !focus.reached && s === focus.index
                  ? 'font-black text-white'
                  : s >= plan.moves.length
                    ? 'text-primary-200'
                    : ''
              "
              :data-unplanned="s >= plan.moves.length || undefined">
              {{ step.title }}
            </span>
          </li>
        </ol>
        <p class="mt-2 text-sm text-primary-100" data-testid="dive-plan-total">
          {{
            partPlanned
              ? $t('account.paths.dive.plan.total-part', { time: plan.totalTime })
              : $t('account.paths.dive.plan.total', { time: plan.totalTime })
          }}
          <template v-if="plan.totalTimeNote"> · {{ plan.totalTimeNote }}</template>
        </p>
        <p
          v-if="partPlanned"
          class="mt-1 text-sm font-bold text-white"
          data-testid="dive-plan-coverage">
          {{
            $t('account.paths.dive.plan.covers', {
              planned: plan.moves.length,
              total: dive.steps.length
            })
          }}
        </p>
        <div class="p-4 mt-5 rounded-2xl bg-white/10">
          <template v-if="focus.reached">
            <p class="text-lg font-black" data-testid="dive-plan-reached">
              {{ $t('account.paths.dive.plan.reached', { job: endTitle }) }}
            </p>
          </template>
          <template v-else>
            <p class="text-xs font-bold tracking-wider uppercase text-primary-100">
              {{ $t('account.paths.dive.plan.next-step') }}
            </p>
            <p class="mt-1 text-xl font-black" data-testid="dive-plan-focus-title">
              {{ focusStep?.title }}
            </p>
            <p class="text-sm text-primary-100">
              {{ focusStep?.groupTitle }}
              <template v-if="focusMove?.roughTime">
                · {{ $t('account.paths.dive.plan.about', { time: focusMove.roughTime }) }}
              </template>
            </p>
            <!-- they've got as far as the plan goes: the next move is still to plan -->
            <p
              v-if="!focusMove"
              class="mt-3 text-sm font-bold text-white"
              data-testid="dive-plan-needs-extension">
              {{ $t('account.paths.dive.plan.needs-extension') }}
              <a v-if="extendOptions.length" href="#extend" class="underline hover:no-underline">
                {{ $t('account.paths.dive.plan.extend-link') }}
              </a>
            </p>
          </template>
        </div>
      </div>
    </section>

    <section v-if="focusMove && !focus.reached" class="flex flex-col gap-3">
      <h2 class="sr-only">{{ $t('account.paths.dive.plan.actions') }}</h2>
      <article
        v-for="(action, a) in focusMove.actions"
        :key="a"
        class="relative p-5 overflow-hidden bg-white shadow-sm rounded-3xl"
        data-testid="dive-plan-action">
        <span
          aria-hidden="true"
          class="absolute top-0 right-0 w-40 h-40 rounded-bl-full bg-linear-to-bl to-transparent"
          :class="PATH_ACTION_STYLES[action.type].tint" />
        <div class="relative flex items-start gap-4">
          <span
            class="grid text-white w-11 h-11 rounded-2xl place-items-center shrink-0"
            :class="PATH_ACTION_STYLES[action.type].tile">
            <component
              :is="PATH_ACTION_STYLES[action.type].icon"
              class="w-5 h-5"
              aria-hidden="true" />
          </span>
          <div class="flex-1 min-w-0">
            <p class="flex flex-wrap items-center gap-2">
              <span
                class="text-xs font-extrabold tracking-wider uppercase"
                :class="PATH_ACTION_STYLES[action.type].label"
                data-testid="dive-plan-action-type">
                {{ $t(`account.paths.dive.type.${action.type}`) }}
              </span>
              <span
                v-if="a === 0"
                class="px-2 py-0.5 text-[11px] font-extrabold rounded-full bg-primary-600 text-white"
                data-testid="dive-plan-start-here">
                {{ $t('account.paths.dive.start-here') }}
              </span>
            </p>
            <h3 class="mt-1 text-lg font-black text-slate-900">{{ action.summary }}</h3>
            <p class="mt-1 text-sm leading-relaxed text-slate-600">{{ action.detail }}</p>
            <p class="flex flex-wrap items-center gap-2 mt-3 text-xs text-slate-600">
              <span class="font-bold">
                {{ $t('account.paths.dive.plan.time', { time: action.time }) }}
              </span>
              <span
                class="px-2 py-0.5 font-bold rounded-full"
                :class="PATH_ACTION_STYLES[action.type].badge">
                {{ $t(`account.paths.dive.effort.${action.effort}`) }}
              </span>
              <span
                v-for="gap in action.skillGapsClosed"
                :key="gap"
                class="px-2 py-0.5 rounded-full bg-slate-100 text-slate-700"
                data-testid="dive-plan-gap">
                {{ $t('account.paths.dive.plan.closes', { skill: gap }) }}
              </span>
            </p>
          </div>
        </div>
      </article>
      <div
        v-for="(watch, w) in focusMove.watchOuts"
        :key="`w${w}`"
        class="flex items-start gap-3 p-4 text-sm border rounded-3xl border-warning-200 bg-warning-50 text-warning-900"
        data-testid="dive-plan-watch-out">
        <TriangleAlertIcon class="w-5 h-5 mt-0.5 shrink-0" aria-hidden="true" />
        <p>
          <b>{{ $t('account.paths.dive.plan.watch-out', { title: watch.title }) }}</b>
          <br />
          {{ watch.detail }}
        </p>
      </div>
    </section>

    <section
      v-if="otherMoves.length"
      class="p-5 md:p-6 rounded-3xl bg-slate-100"
      data-testid="dive-plan-later">
      <h2 class="text-sm font-bold tracking-wider uppercase text-slate-500">
        {{
          focus.reached
            ? $t('account.paths.dive.plan.your-moves')
            : $t('account.paths.dive.plan.later')
        }}
      </h2>
      <ol class="flex flex-col gap-4 mt-3">
        <li
          v-for="other in otherMoves"
          :key="other.step.soc"
          class="p-4 bg-white rounded-2xl"
          data-testid="dive-plan-later-move">
          <div class="flex items-start gap-3">
            <span
              class="grid w-8 h-8 text-sm font-black rounded-full place-items-center shrink-0 bg-slate-200 text-slate-700">
              {{ other.index + 1 }}
            </span>
            <div class="flex-1 min-w-0">
              <p class="flex flex-wrap items-center gap-2">
                <span class="font-black text-slate-900">{{ other.step.title }}</span>
                <span
                  v-if="other.done"
                  class="px-2 py-0.5 text-[11px] font-bold rounded-full bg-positive-100 text-positive-700"
                  data-testid="dive-plan-done">
                  {{ $t('account.paths.dive.plan.done') }}
                </span>
              </p>
              <p v-if="other.move.roughTime" class="text-xs text-slate-500">
                {{ $t('account.paths.dive.plan.about', { time: other.move.roughTime }) }}
              </p>
              <ul class="flex flex-col gap-1.5 mt-3">
                <li
                  v-for="(action, a) in other.move.actions"
                  :key="a"
                  class="flex items-start gap-2 text-sm text-slate-700">
                  <span
                    class="px-2 py-0.5 text-[11px] font-bold rounded-full shrink-0"
                    :class="PATH_ACTION_STYLES[action.type].badge">
                    {{ $t(`account.paths.dive.type.${action.type}`) }}
                  </span>
                  <span class="min-w-0">{{ action.summary }} · {{ action.time }}</span>
                </li>
              </ul>
              <p
                v-for="(watch, w) in other.move.watchOuts"
                :key="`w${w}`"
                class="mt-2 text-xs text-warning-900">
                <b>{{ $t('account.paths.dive.plan.watch-out', { title: watch.title }) }}</b>
              </p>
              <button
                type="button"
                class="mt-3 text-sm font-bold underline text-primary-700 hover:text-primary-800"
                :aria-expanded="openMoves.has(other.index)"
                :aria-controls="`${idPrefix}-${other.index}`"
                data-testid="dive-plan-show-detail"
                @click="toggleMove(other.index)">
                {{
                  openMoves.has(other.index)
                    ? $t('account.paths.dive.plan.hide-detail')
                    : $t('account.paths.dive.plan.show-detail')
                }}
              </button>
              <!-- CSS grid open/close (CODE_STANDARDS §5) -->
              <div
                :id="`${idPrefix}-${other.index}`"
                class="grid transition-all duration-300 ease-in-out motion-reduce:transition-none"
                :class="openMoves.has(other.index) ? 'grid-rows-[1fr]' : 'grid-rows-[0fr]'"
                :inert="!openMoves.has(other.index)"
                data-testid="dive-plan-detail">
                <div class="overflow-hidden">
                  <div
                    v-for="(action, a) in other.move.actions"
                    :key="a"
                    class="pt-3 mt-3 text-sm border-t border-slate-100">
                    <p class="font-bold text-slate-900">{{ action.summary }}</p>
                    <p class="mt-1 text-slate-600">{{ action.detail }}</p>
                    <p class="mt-1 text-xs text-slate-500">
                      {{ $t(`account.paths.dive.effort.${action.effort}`) }}
                      <template v-if="action.skillGapsClosed.length">
                        · {{ action.skillGapsClosed.join(', ') }}
                      </template>
                    </p>
                  </div>
                  <p
                    v-for="(watch, w) in other.move.watchOuts"
                    :key="`w${w}`"
                    class="pt-3 mt-3 text-sm border-t border-slate-100 text-warning-900">
                    {{ watch.detail }}
                  </p>
                </div>
              </div>
            </div>
          </div>
        </li>
      </ol>
    </section>

    <section
      v-if="unplannedMoves.length"
      class="p-5 border border-dashed md:p-6 rounded-3xl border-slate-300"
      data-testid="dive-plan-unplanned">
      <h2 class="text-sm font-bold tracking-wider uppercase text-slate-500">
        {{ $t('account.paths.dive.plan.not-planned') }}
      </h2>
      <ol class="flex flex-col gap-2 mt-3">
        <li
          v-for="other in unplannedMoves"
          :key="other.step.soc"
          class="flex items-center gap-3 text-sm text-slate-600"
          data-testid="dive-plan-unplanned-move">
          <span
            class="grid w-8 h-8 text-sm font-black rounded-full place-items-center shrink-0 bg-slate-100 text-slate-500">
            {{ other.index + 1 }}
          </span>
          <span class="font-bold">{{ other.step.title }}</span>
        </li>
      </ol>
    </section>

    <section
      v-if="extendOptions.length"
      id="extend"
      class="p-5 bg-white shadow-sm scroll-mt-28 rounded-3xl md:p-6"
      data-testid="dive-plan-extend">
      <h2 class="font-black text-slate-900">{{ $t('account.paths.dive.plan.extend-title') }}</h2>
      <p class="mt-1 text-sm text-slate-600">
        {{ $t('account.paths.dive.plan.extend-body', { planned: dive.plannedMoves }) }}
      </p>
      <fieldset class="flex flex-wrap gap-2 mt-3">
        <legend class="sr-only">{{ $t('account.paths.dive.length-label') }}</legend>
        <label
          v-for="option in extendOptions"
          :key="option.moves"
          :class="[
            'inline-flex items-center gap-2 px-3 py-1.5 text-xs font-bold border rounded-lg cursor-pointer min-h-9',
            extendTo === option.moves
              ? 'border-primary-600 bg-primary-50 text-primary-800'
              : 'border-slate-200 text-slate-600 hover:border-slate-300'
          ]"
          :data-testid="`dive-plan-extend-${option.moves}`">
          <input
            v-model="extendTo"
            type="radio"
            class="sr-only"
            :name="`${idPrefix}-extend-to`"
            :value="option.moves" />
          {{
            $t(
              option.moves === dive.steps.length
                ? 'account.paths.dive.plan.extend-all'
                : 'account.paths.dive.plan.extend-to',
              {
                moves: option.moves,
                cost: $t('account.paths.dive.cost', { count: option.credits }, option.credits)
              }
            )
          }}
        </label>
      </fieldset>
      <div class="flex flex-wrap items-center gap-3 mt-3">
        <button
          type="button"
          :disabled="extendTo === null || extending || rewriting || busy"
          class="inline-flex items-center gap-2 px-4 text-sm font-extrabold text-white min-h-11 rounded-xl bg-primary-600 hover:bg-primary-700 disabled:opacity-50"
          data-testid="dive-plan-extend-start"
          @click="extendTo !== null && emit('extend', extendTo)">
          <LoaderCircle
            v-if="extending"
            class="w-4 h-4 animate-spin motion-reduce:animate-none"
            aria-hidden="true" />
          <MapIcon v-else class="w-4 h-4" aria-hidden="true" />
          {{
            extending
              ? $t('account.paths.dive.plan.extending')
              : $t('account.paths.dive.plan.extend-button')
          }}
        </button>
        <NuxtLink
          v-if="topUp === 'extend'"
          :to="topUpLink"
          class="text-sm font-bold underline text-primary-700"
          data-testid="dive-plan-top-up">
          {{ $t('account.paths.locked.top-up') }}
        </NuxtLink>
      </div>
    </section>

    <section
      class="flex flex-wrap items-center gap-3 p-5 border border-dashed rounded-3xl border-slate-300 bg-white/60"
      data-testid="dive-plan-climb">
      <span class="grid w-10 h-10 rounded-xl place-items-center bg-slate-100 text-slate-500">
        <ClimbIcon class="w-5 h-5" aria-hidden="true" />
      </span>
      <div class="flex-1 min-w-48">
        <p class="font-black text-slate-700">{{ $t('account.paths.dive.plan.climb.title') }}</p>
        <p class="text-sm text-slate-500">
          {{ $t('account.paths.dive.plan.climb.body', { job: endTitle }) }}
        </p>
      </div>
      <span
        class="px-2 py-0.5 text-[10px] font-bold tracking-wider uppercase rounded-full bg-slate-100 text-slate-600">
        {{ $t('account.paths.dive.plan.climb.soon') }}
      </span>
    </section>

    <section class="p-5 bg-white shadow-sm rounded-3xl md:p-6" data-testid="dive-plan-versions">
      <h2 class="font-black text-slate-900">{{ $t('account.paths.dive.plan.not-right') }}</h2>
      <div class="flex flex-wrap items-center gap-3 mt-3">
        <button
          type="button"
          :disabled="rewriting || extending || busy"
          class="inline-flex items-center gap-2 px-4 text-sm font-extrabold text-white min-h-11 rounded-xl bg-primary-600 hover:bg-primary-700 disabled:opacity-50"
          data-testid="dive-plan-rewrite"
          @click="emit('rewrite')">
          <LoaderCircle
            v-if="rewriting"
            class="w-4 h-4 animate-spin motion-reduce:animate-none"
            aria-hidden="true" />
          <RefreshCwIcon v-else class="w-4 h-4" aria-hidden="true" />
          {{
            rewriting
              ? $t('account.paths.dive.writing')
              : $t('account.paths.dive.plan.rewrite', { count: rewriteCost }, rewriteCost)
          }}
        </button>
        <NuxtLink
          v-if="topUp === 'rewrite'"
          :to="topUpLink"
          class="text-sm font-bold underline text-primary-700"
          data-testid="dive-plan-rewrite-top-up">
          {{ $t('account.paths.locked.top-up') }}
        </NuxtLink>
        <p v-if="busy && !rewriting" class="text-sm text-slate-500">
          {{ $t('account.paths.dive.busy') }}
        </p>
      </div>
      <div v-if="dive.versions.length > 1" class="mt-5">
        <p :id="`${idPrefix}-versions`" class="text-sm font-bold text-slate-700">
          {{ $t('account.paths.dive.plan.versions') }}
        </p>
        <div
          class="flex flex-wrap gap-2 mt-2"
          role="group"
          :aria-labelledby="`${idPrefix}-versions`">
          <button
            v-for="version in dive.versions"
            :key="version.version"
            type="button"
            :aria-pressed="version.version === selected"
            class="inline-flex items-center gap-1 px-4 text-sm font-bold border min-h-11 rounded-xl"
            :class="
              version.version === selected
                ? 'border-primary-600 bg-primary-50 text-primary-700'
                : 'border-slate-300 bg-white text-slate-900 hover:bg-slate-50'
            "
            data-testid="dive-plan-version"
            @click="selected = version.version">
            {{
              versionsDiffer
                ? $t('account.paths.dive.plan.version-moves', {
                    n: version.version,
                    moves: version.plannedMoves
                  })
                : $t('account.paths.dive.plan.version', { n: version.version })
            }}
            <template v-if="version.version === dive.favouriteVersion">
              <StarIcon class="w-4 h-4 fill-current" aria-hidden="true" />
              <span class="sr-only">{{ $t('account.paths.dive.plan.favourite') }}</span>
            </template>
          </button>
        </div>
        <p
          v-if="selectedShorter"
          class="mt-3 text-sm text-slate-500"
          data-testid="dive-plan-shorter-version">
          {{ $t('account.paths.dive.plan.shorter-version', { planned: dive.plannedMoves }) }}
        </p>
        <button
          v-else-if="selected !== dive.favouriteVersion"
          type="button"
          :disabled="saving"
          class="inline-flex items-center gap-1.5 px-4 mt-3 text-sm font-extrabold border-2 min-h-11 rounded-xl border-primary-600 text-primary-700 hover:bg-primary-50 disabled:opacity-50"
          data-testid="dive-plan-favourite"
          @click="emit('favourite', selected)">
          <StarIcon class="w-4 h-4" aria-hidden="true" />
          {{ $t('account.paths.dive.plan.make-favourite') }}
        </button>
        <p v-else class="mt-3 text-sm text-slate-500" data-testid="dive-plan-is-favourite">
          {{ $t('account.paths.dive.plan.is-favourite') }}
        </p>
      </div>
      <p
        v-if="error"
        class="mt-3 text-sm font-semibold text-red-600"
        role="alert"
        data-testid="dive-plan-error-message">
        {{ error }}
      </p>
      <p class="mt-4 text-xs text-slate-500" data-testid="dive-plan-disclaimer">
        {{
          selectedVersion?.usedCvProfile
            ? $t('account.paths.dive.plan.written-cv')
            : $t('account.paths.dive.plan.written-jobs')
        }}
      </p>
    </section>
  </div>
</template>

<script setup lang="ts">
import {
  TrendingUp as ClimbIcon,
  LoaderCircle,
  Map as MapIcon,
  RefreshCw as RefreshCwIcon,
  Star as StarIcon,
  TriangleAlert as TriangleAlertIcon
} from 'lucide-vue-next';
import type { PropType } from 'vue';
import { PATH_ACTION_STYLES } from '~/helpers/pathsView';
import {
  focusMoveIndexFor,
  type PathDiveDetailResponse,
  type PathDivePlan
} from '~~/shared/utils/pathDive';

const props = defineProps({
  dive: { type: Object as PropType<PathDiveDetailResponse>, required: true },
  /** Their saved job group: the move after it is the focus. */
  currentSocCode: { type: String as PropType<string | null>, default: null },
  /** This plan is being written again. */
  rewriting: { type: Boolean, default: false },
  /** Another plan is being written: one at a time. */
  busy: { type: Boolean, default: false },
  /** The favourite is being saved. */
  saving: { type: Boolean, default: false },
  /** This plan is being extended (openspec paths-dive-length). */
  extending: { type: Boolean, default: false },
  /** How far it can be extended, each at the gap in price; none once it covers the route. */
  extendOptions: {
    type: Array as PropType<{ moves: number; credits: number }[]>,
    default: () => []
  },
  /** What a new version costs: the full price of the moves the plan covers. */
  rewriteCost: { type: Number, required: true },
  /** The action they had too few credits for: it offers to top up beside it. */
  topUp: { type: String as PropType<'rewrite' | 'extend' | ''>, default: '' },
  error: { type: String, default: '' }
});

const emit = defineEmits<{
  rewrite: [];
  favourite: [version: number];
  extend: [plannedMoves: number];
}>();

const topUpLink = computed(() => ({
  path: '/account/credits',
  query: { returnTo: `/account/paths/plan/${props.dive.id}` },
  hash: '#buy'
}));

// the extension chosen: the next length up by default, kept while the prices still offer it
const extendTo = ref<number | null>(props.extendOptions[0]?.moves ?? null);
watch(
  () => props.extendOptions,
  (options) => {
    if (!options.some((option) => option.moves === extendTo.value)) {
      extendTo.value = options[0]?.moves ?? null;
    }
  }
);

const idPrefix = useId();

// the favourite first; a new version, once written, so they see what they asked for
const selected = ref(props.dive.favouriteVersion);
watch(
  () => props.dive.versionCount,
  (count, before) => {
    if (before !== undefined && count > before) {
      selected.value = count;
    }
  }
);

const selectedVersion = computed(
  () =>
    props.dive.versions.find((version) => version.version === selected.value) ??
    props.dive.versions.find((version) => version.version === props.dive.favouriteVersion) ??
    props.dive.versions[0]
);
const plan = computed<PathDivePlan>(
  () => selectedVersion.value?.plan ?? { totalTime: '', totalTimeNote: '', moves: [] }
);
const endTitle = computed(() => props.dive.steps.at(-1)?.title ?? '');
// the version shown covers fewer moves than the route: a part plan, or an older, shorter version
const partPlanned = computed(() => plan.value.moves.length < props.dive.steps.length);
// versions of different lengths say how long each is; a shorter one can't be the favourite
const versionsDiffer = computed(() =>
  props.dive.versions.some((version) => version.plannedMoves !== props.dive.plannedMoves)
);
const selectedShorter = computed(
  () => (selectedVersion.value?.plannedMoves ?? props.dive.plannedMoves) < props.dive.plannedMoves
);

const focus = computed(() =>
  focusMoveIndexFor(
    props.dive.steps.map((step) => step.soc),
    props.currentSocCode,
    plan.value.moves.length
  )
);
const focusStep = computed(() => props.dive.steps[focus.value.index] ?? null);
const focusMove = computed(() => plan.value.moves[focus.value.index] ?? null);

const otherMoves = computed(() =>
  props.dive.steps.flatMap((step, index) => {
    const move = plan.value.moves[index];
    if (!move || (!focus.value.reached && index === focus.value.index)) {
      return [];
    }
    return [{ step, move, index, done: focus.value.reached || index < focus.value.index }];
  })
);

// the moves the plan shown doesn't cover yet, the focus's among them once they've got that far
const unplannedMoves = computed(() =>
  props.dive.steps.flatMap((step, index) =>
    index >= plan.value.moves.length && (focus.value.reached || index !== focus.value.index)
      ? [{ step, index }]
      : []
  )
);

const openMoves = ref(new Set<number>());
const toggleMove = (index: number): void => {
  const next = new Set(openMoves.value);
  if (next.has(index)) {
    next.delete(index);
  } else {
    next.add(index);
  }
  openMoves.value = next;
};
</script>
