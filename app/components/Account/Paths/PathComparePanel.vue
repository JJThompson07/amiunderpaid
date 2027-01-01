<template>
  <!-- Compare two paths (openspec paths-compare, Phase 6e): an overlay over /account/paths, full
       screen on phones, with A (teal) and B (blue) side by side everywhere. Everything down to the
       skills is worked out here from what the page already has, free and unsent; the detailed
       summary at the foot is the one paid part (1 credit), written in the path job's one slot. The
       page underneath is left as it was, so closing returns them to exactly where they were. -->
  <Teleport to="body">
    <div
      v-if="a"
      class="fixed inset-0 z-[100] overflow-y-auto bg-slate-900/60 sm:p-6"
      data-testid="path-compare-backdrop"
      @click.self="close">
      <section
        role="dialog"
        aria-modal="true"
        :aria-labelledby="titleId"
        class="relative w-full max-w-5xl min-h-full mx-auto bg-white sm:min-h-0 sm:rounded-3xl sm:shadow-2xl"
        data-testid="path-compare-panel"
        @keydown.esc="close">
        <header class="flex items-center gap-3 px-4 pt-4 pb-3 sm:px-8 sm:pt-7">
          <span
            class="grid w-10 h-10 text-white rounded-xl place-items-center bg-secondary-600 shrink-0"
            aria-hidden="true">
            <ArrowLeftRightIcon class="w-5 h-5" />
          </span>
          <h2 :id="titleId" class="text-xl font-black text-slate-900 sm:text-2xl">
            {{ $t('account.paths.compare.title') }}
          </h2>
          <span
            class="hidden px-2.5 py-1 text-xs font-extrabold rounded-full sm:inline bg-positive-100 text-positive-800">
            {{ $t('account.paths.compare.free') }}
          </span>
          <span class="flex-1" />
          <button
            ref="closeButton"
            type="button"
            class="grid bg-white border w-11 h-11 rounded-xl place-items-center border-slate-300 text-slate-900 hover:bg-slate-50"
            :aria-label="$t('account.paths.compare.close')"
            data-testid="path-compare-close"
            @click="close">
            <XIcon class="w-5 h-5" aria-hidden="true" />
          </button>
        </header>

        <AccountPathsPathCompareSwapPicker
          v-if="picking"
          :side="picking"
          :data="data"
          :other="picking === 'a' ? b : a"
          :pays="pays"
          :can-cancel="b !== null"
          @choose="pick"
          @cancel="stopPicking" />

        <template v-else-if="sideA && sideB">
          <!-- the two column heads stay on screen while the comparison scrolls (phones above all) -->
          <div
            class="sticky top-0 z-10 grid grid-cols-2 gap-0 px-2 pt-2 pb-2 bg-white sm:px-8 sm:grid-cols-[10rem_minmax(0,1fr)_minmax(0,1fr)] border-b border-slate-200"
            data-testid="path-compare-heads">
            <span class="hidden text-xs font-bold sm:block text-slate-500 sm:self-end">
              {{ $t('account.paths.compare.comparing') }}
            </span>
            <div
              v-for="side in SIDES"
              :key="side"
              class="min-w-0 p-2.5 sm:p-3.5"
              :class="[SIDE_STYLES[side].head, side === 'a' ? 'border-r border-slate-300' : '']"
              :data-testid="`path-compare-head-${side}`">
              <div class="flex flex-wrap items-center gap-1.5">
                <span :class="SIDE_STYLES[side].badge" aria-hidden="true">{{
                  side.toUpperCase()
                }}</span>
                <span
                  class="hidden text-[11px] font-extrabold tracking-wide uppercase sm:inline"
                  :class="SIDE_STYLES[side].label">
                  {{ sideTag(side) }}
                </span>
                <span class="flex-1" />
                <button
                  :ref="(el) => setSwapButton(side, el)"
                  type="button"
                  class="px-2.5 text-xs font-bold bg-white border min-h-9 rounded-lg border-slate-300 hover:bg-slate-50"
                  :data-testid="`path-compare-swap-${side}`"
                  @click="startPicking(side)">
                  {{ $t('account.paths.compare.swap') }}
                </button>
              </div>
              <p class="mt-1.5 text-sm leading-snug text-slate-700">
                <span class="sr-only">{{ $t(`account.paths.compare.side-${side}`) }}:</span>
                <template v-for="(step, s) in pathOf(side).view.steps" :key="s">
                  <b v-if="s === pathOf(side).view.steps.length - 1" class="text-slate-900">{{
                    step.title
                  }}</b>
                  <span v-else class="hidden sm:inline">{{ step.title }} → </span>
                </template>
              </p>
            </div>
          </div>

          <div class="px-4 pb-6 sm:px-8 sm:pb-8">
            <div
              class="p-4 mt-4 border rounded-2xl bg-primary-50 border-primary-200"
              data-testid="path-compare-short">
              <p class="text-xs font-extrabold tracking-wide uppercase text-primary-800">
                {{ $t('account.paths.compare.in-short') }}
              </p>
              <p v-for="(sentence, i) in shortSentences" :key="i" class="mt-1.5 leading-relaxed">
                {{ sentence }}
              </p>
            </div>

            <dl
              class="grid grid-cols-2 mt-4 text-sm sm:grid-cols-[10rem_minmax(0,1fr)_minmax(0,1fr)]">
              <template v-for="row in ROWS" :key="row">
                <dt
                  class="col-span-2 pt-4 pb-1.5 font-extrabold sm:col-span-1 sm:py-4 sm:pr-3 text-slate-900 border-t border-slate-200 sm:border-b-0"
                  :data-testid="`path-compare-row-${row}`">
                  {{ $t(`account.paths.compare.rows.${row}`) }}
                  <span v-if="row === 'skills'" class="block text-xs font-normal text-slate-500">
                    {{
                      skillsMode === 'cv'
                        ? $t('account.paths.compare.skills-cv')
                        : $t('account.paths.compare.skills-job')
                    }}
                  </span>
                </dt>
                <dd
                  v-for="side in SIDES"
                  :key="side"
                  class="min-w-0 p-3 sm:p-4 sm:border-t sm:border-slate-200"
                  :class="[SIDE_STYLES[side].cell, side === 'a' ? 'border-r border-slate-300' : '']"
                  :data-testid="`path-compare-${row}-${side}`">
                  <template v-if="row === 'end-pay'">
                    <template v-if="pathOf(side).view.endPay !== null">
                      <p class="text-lg font-black">{{ money(pathOf(side).view.endPay!) }}</p>
                      <p class="text-xs font-bold" :class="gainClass(pathOf(side).view.endPay)">
                        {{ formatGain(pathOf(side).view.endPay, data.userPay, data.currency, t) }}
                      </p>
                    </template>
                    <p v-else class="text-slate-500">{{ $t('account.paths.step.no-pay') }}</p>
                  </template>
                  <ul v-else-if="row === 'step-pay'" class="grid gap-1 leading-snug">
                    <li v-if="data.userPay !== null" class="text-slate-600">
                      {{ $t('account.paths.compare.you-now', { pay: money(data.userPay) }) }}
                    </li>
                    <li v-for="(line, l) in stepPayLines(side)" :key="l">
                      {{ line.title }}
                      <template v-if="line.pay !== null">
                        <b>{{ money(line.pay) }}</b>
                        <span
                          v-if="line.change !== null"
                          class="text-xs font-bold"
                          :class="line.change >= 0 ? 'text-positive-700' : 'text-warning-800'">
                          {{ formatPayChange(line.change, data.currency, t) }}
                        </span>
                      </template>
                      <span v-else class="text-xs text-slate-500">
                        {{ $t('account.paths.step.no-pay') }}
                      </span>
                    </li>
                  </ul>
                  <template v-else-if="row === 'skills'">
                    <p class="text-lg font-black">
                      {{
                        $t(
                          'account.paths.compare.skill-count',
                          { count: toBuild[side].skills.length },
                          toBuild[side].skills.length
                        )
                      }}
                    </p>
                    <p v-if="split.shared.length" class="text-xs text-slate-600">
                      {{
                        $t(
                          'account.paths.compare.skills-shared-count',
                          { count: split.shared.length },
                          split.shared.length
                        )
                      }}
                    </p>
                    <p v-if="toBuild[side].hasUnlisted" class="mt-1 text-xs text-slate-500">
                      {{ $t('account.paths.compare.skills-unlisted') }}
                    </p>
                  </template>
                  <p v-else-if="row === 'rating'">
                    <span
                      class="px-2.5 py-0.5 text-xs font-black rounded-full"
                      :class="RATING_CLASSES[pathOf(side).view.label]">
                      {{ $t(`account.paths.rating.${pathOf(side).view.label}`) }}
                    </span>
                    <span class="ml-1.5 text-slate-600">
                      {{
                        $t(
                          'account.paths.moves',
                          { count: pathOf(side).view.steps.length },
                          pathOf(side).view.steps.length
                        )
                      }}
                    </span>
                  </p>
                  <template v-else-if="row === 'licences'">
                    <p v-if="!requirementLines(side).length" class="text-slate-600">
                      {{ $t('account.paths.compare.no-licences') }}
                    </p>
                    <p
                      v-for="(line, r) in requirementLines(side)"
                      :key="r"
                      class="flex items-start gap-2 mb-1.5 text-xs leading-snug text-warning-900"
                      data-testid="path-compare-requirement">
                      <IdCardIcon class="w-4 h-4 mt-px shrink-0" aria-hidden="true" />
                      <span>
                        <b>{{ line.job }}:</b> {{ line.text }}
                        <a
                          v-if="line.source && line.url"
                          :href="line.url"
                          target="_blank"
                          rel="noopener noreferrer"
                          class="underline">
                          {{ line.source }}
                        </a>
                      </span>
                    </p>
                  </template>
                  <template v-else>
                    <p
                      v-if="diveOf(side)?.totalTime"
                      class="mb-2 font-extrabold"
                      data-testid="path-compare-time">
                      {{
                        $t('account.paths.compare.rough-time', { time: diveOf(side)!.totalTime })
                      }}
                    </p>
                    <p v-else-if="!diveOf(side)" class="mb-2 text-slate-500">
                      {{ $t('account.paths.compare.not-planned') }}
                    </p>
                    <AccountPathsDiveButton
                      :route="{
                        socs: pathOf(side).socs,
                        segmentLengths: pathOf(side).segmentLengths
                      }"
                      :dives="data.dives" />
                  </template>
                </dd>
              </template>
            </dl>

            <section
              class="p-4 mt-5 border rounded-2xl bg-slate-50 border-slate-200"
              aria-labelledby="path-compare-skills-title"
              data-testid="path-compare-skills">
              <h3 id="path-compare-skills-title" class="font-extrabold text-slate-900">
                {{ $t('account.paths.compare.skills-title') }}
              </h3>
              <p class="mt-1 text-xs text-slate-600">
                {{
                  skillsMode === 'cv'
                    ? $t('account.paths.compare.skills-intro-cv')
                    : $t('account.paths.compare.skills-intro-job')
                }}
                <NuxtLink
                  v-if="skillsMode === 'job'"
                  to="/account/cv"
                  class="font-bold underline text-primary-700">
                  {{ $t('account.paths.gaps.add-cv') }}
                </NuxtLink>
              </p>
              <div class="grid gap-3 mt-3 sm:grid-cols-3">
                <div
                  v-for="group in skillGroups"
                  :key="group.id"
                  class="p-3 bg-white border rounded-xl"
                  :class="group.border"
                  :data-testid="`path-compare-skills-${group.id}`">
                  <p class="flex items-center gap-1.5 text-sm font-extrabold">
                    <span
                      v-for="badge in group.badges"
                      :key="badge"
                      :class="SIDE_STYLES[badge].badge"
                      aria-hidden="true"
                      >{{ badge.toUpperCase() }}</span
                    >
                    {{ group.title }}
                  </p>
                  <p class="text-xs text-slate-500">
                    {{
                      $t(
                        'account.paths.compare.skill-count',
                        { count: group.skills.length },
                        group.skills.length
                      )
                    }}
                  </p>
                  <ul v-if="group.skills.length" class="flex flex-col gap-1.5 mt-2">
                    <li
                      v-for="skill in group.skills"
                      :key="skill.id"
                      class="px-2.5 py-1 text-xs font-bold rounded-lg"
                      :class="group.chip">
                      {{ skill.l }}
                    </li>
                  </ul>
                  <p v-else class="mt-2 text-xs text-slate-500">
                    {{ $t('account.paths.compare.skills-none') }}
                  </p>
                </div>
              </div>
            </section>

            <AccountPathsPathCompareDetail
              class="mt-5"
              :data="data"
              :side-a="sideA"
              :side-b="sideB" />

            <p class="mt-4 text-xs text-slate-500">
              {{
                data.workAreaName
                  ? $t('account.paths.compare.source', { area: data.workAreaName })
                  : $t('account.paths.compare.source-no-area')
              }}
            </p>
          </div>
        </template>
      </section>
    </div>
  </Teleport>
</template>

<script setup lang="ts">
import {
  ArrowLeftRight as ArrowLeftRightIcon,
  IdCard as IdCardIcon,
  X as XIcon
} from 'lucide-vue-next';
import type { PropType } from 'vue';
import { formatMoney } from '~/helpers/moneyAndPlaceView';
import {
  compareSideFacts,
  endTitlesMatch,
  freshComparePath,
  treeSocsWithoutPay,
  type UnlockedPaths
} from '~/helpers/pathCompareView';
import {
  formatGain,
  formatHardRequirementReason,
  formatPayChange,
  RATING_CLASSES,
  SAME_PAY
} from '~/helpers/pathsView';
import {
  buildPathComparisonSummary,
  type ComparePath,
  type CompareSide,
  type ComparisonSentence,
  pathSkillsToBuild,
  splitComparisonSkills
} from '~~/shared/utils/pathCompare';
import { routeKey, type SocEssentialSkill } from '~~/shared/utils/skills';

const props = defineProps({
  /** Their unlocked tree, as the paths page has it. */
  data: { type: Object as PropType<UnlockedPaths>, required: true }
});

const SIDES: readonly CompareSide[] = ['a', 'b'];
const ROWS = ['end-pay', 'step-pay', 'skills', 'rating', 'licences', 'time'] as const;
// A teal (the site's primary), B blue (secondary), on desktop and phones alike (6e decisions)
const SIDE_STYLES: Record<CompareSide, Record<string, string>> = {
  a: {
    head: 'bg-primary-50 sm:rounded-tl-2xl',
    cell: 'bg-primary-50/60',
    badge:
      'inline-grid w-5 h-5 text-[11px] font-black text-white rounded-md place-items-center bg-primary-600',
    label: 'text-primary-800'
  },
  b: {
    head: 'bg-secondary-50 sm:rounded-tr-2xl',
    cell: 'bg-secondary-50/60',
    badge:
      'inline-grid w-5 h-5 text-[11px] font-black text-white rounded-md place-items-center bg-secondary-600',
    label: 'text-secondary-800'
  }
};

const { t } = useI18n();
const titleId = useId();
const { a, b, picking, startPicking, stopPicking, choose, close } = usePathCompare();
const { pays, loadPays, knownEssentialSkills } = useCareerPaths();

// a tree route is priced again as pay arrives; a Keep going one keeps its own figures
const sideA = computed(() =>
  a.value ? freshComparePath(a.value, props.data.tree, pays.value, props.data.userPay) : null
);
const sideB = computed(() =>
  b.value ? freshComparePath(b.value, props.data.tree, pays.value, props.data.userPay) : null
);
const pathOf = (side: CompareSide): ComparePath => (side === 'a' ? sideA.value! : sideB.value!);

// the tree's jobs on either side with no pay yet (never a Keep going job off the tree); with no
// work area there's no local pay to fetch, as on the page (agy run 1)
watch(
  [a, b],
  () => {
    if (!props.data.workAreaName) {
      return;
    }
    const missing = treeSocsWithoutPay([a.value, b.value], pays.value, props.data.tree);
    if (missing.length) {
      loadPays(missing).catch(() => undefined);
    }
  },
  { immediate: true }
);

const pick = (path: ComparePath): void => {
  if (picking.value) {
    choose(picking.value, path);
  }
};

// ---- the figures
const start = computed(() => ({ soc: props.data.socCode, title: props.data.jobGroupTitle }));
const toBuild = computed(() => ({
  a: pathSkillsToBuild(
    start.value,
    sideA.value?.view.steps ?? [],
    knownEssentialSkills.value,
    props.data.cvMatchedSkillIds
  ),
  b: pathSkillsToBuild(
    start.value,
    sideB.value?.view.steps ?? [],
    knownEssentialSkills.value,
    props.data.cvMatchedSkillIds
  )
}));
const skillsMode = computed(() => toBuild.value.a.mode);
const split = computed(() => splitComparisonSkills(toBuild.value.a.skills, toBuild.value.b.skills));

const endTitle = (side: CompareSide): string => pathOf(side).view.steps.at(-1)?.title ?? '';
const sameEnd = computed(() => endTitlesMatch(sideA.value, sideB.value));
/** A side in a sentence (or a label): its end job, with its letter when both end at the same job. */
const sideName = (side: CompareSide, form: 'sentence' | 'label' = 'sentence'): string =>
  sameEnd.value
    ? t(`account.paths.compare.side-${form === 'sentence' ? 'named' : 'label'}`, {
        side: side.toUpperCase(),
        job: endTitle(side)
      })
    : endTitle(side);

const money = (value: number): string => formatMoney(value, 100, props.data.currency);

const sentenceText = (sentence: ComparisonSentence): string => {
  const params = {
    job: sentence.job ? sideName(sentence.job) : '',
    other: sentence.other ? sideName(sentence.other) : '',
    amount: sentence.amount !== undefined ? money(sentence.amount) : ''
  };
  return sentence.count !== undefined
    ? t(
        `account.paths.compare.short.${sentence.key}`,
        { ...params, count: sentence.count },
        sentence.count
      )
    : t(`account.paths.compare.short.${sentence.key}`, params);
};
const shortSentences = computed(() =>
  sideA.value && sideB.value
    ? buildPathComparisonSummary(
        compareSideFacts(sideA.value, toBuild.value.a),
        compareSideFacts(sideB.value, toBuild.value.b)
      ).map(sentenceText)
    : []
);

const sideTag = (side: CompareSide): string => {
  const key = routeKey(pathOf(side).socs);
  const chosen = props.data.chosenPath
    ? routeKey(props.data.chosenPath.steps.map((s) => s.soc))
    : null;
  if (key === chosen) {
    return t('account.paths.compare.tag-chosen');
  }
  return props.data.keptPathKeys.includes(key) ? t('account.paths.compare.tag-kept') : '';
};

// more pay in green; the same or less in grey, as the list does
const gainClass = (endPay: number | null): string =>
  endPay !== null && props.data.userPay !== null && endPay - props.data.userPay >= SAME_PAY
    ? 'text-positive-700'
    : 'text-slate-500';

const stepPayLines = (
  side: CompareSide
): { title: string; pay: number | null; change: number | null }[] => {
  let before = props.data.userPay;
  return pathOf(side).view.steps.map((step) => {
    const change = before !== null && step.typicalPay !== null ? step.typicalPay - before : null;
    before = step.typicalPay;
    return { title: step.title, pay: step.typicalPay, change };
  });
};

const requirementLines = (
  side: CompareSide
): { job: string; text: string; source: string | null; url: string | null }[] =>
  pathOf(side).view.steps.flatMap((step) =>
    (step.hardRequirements ?? []).map((reason) => {
      const line = formatHardRequirementReason(reason, t);
      return {
        job: step.title,
        text: line.text,
        source: line.source ?? null,
        url: line.url ?? null
      };
    })
  );

const diveOf = (side: CompareSide): UnlockedPaths['dives'][string] | null =>
  props.data.dives[routeKey(pathOf(side).socs)] ?? null;

const skillGroups = computed(
  (): {
    id: string;
    title: string;
    badges: CompareSide[];
    skills: SocEssentialSkill[];
    border: string;
    chip: string;
  }[] => [
    {
      id: 'only-a',
      title: t('account.paths.compare.skills-only', { job: sideName('a', 'label') }),
      badges: ['a'],
      skills: split.value.onlyA,
      border: 'border-primary-200',
      chip: 'bg-primary-50 text-primary-800 border border-primary-200'
    },
    {
      id: 'shared',
      title: t('account.paths.compare.skills-both'),
      badges: ['a', 'b'],
      skills: split.value.shared,
      border: 'border-2 border-slate-300',
      chip: 'bg-slate-100 text-slate-800'
    },
    {
      id: 'only-b',
      title: t('account.paths.compare.skills-only', { job: sideName('b', 'label') }),
      badges: ['b'],
      skills: split.value.onlyB,
      border: 'border-secondary-200',
      chip: 'bg-secondary-50 text-secondary-800 border border-secondary-200'
    }
  ]
);

// ---- open and close: focus moves in, and back to the button that opened it on close (agy run 1)
const closeButton = ref<HTMLButtonElement | null>(null);
let opener: HTMLElement | null = null;
watch(
  () => a.value !== null,
  async (open) => {
    if (open) {
      opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
      await nextTick();
      // opened straight into picking B, the picker's search already has focus (agy run 4)
      if (!picking.value) {
        closeButton.value?.focus();
      }
      return;
    }
    // the page is as they left it, so the button is still there (unless they navigated away)
    if (opener?.isConnected) {
      opener.focus();
    }
    opener = null;
  }
);
// the picker takes the comparison's place, so focus goes into it and back to that side's Swap,
// or the dialog's Escape and Tab would be lost to the page (agy run 2)
const swapButtons: Record<CompareSide, HTMLButtonElement | null> = { a: null, b: null };
const setSwapButton = (side: CompareSide, el: unknown): void => {
  swapButtons[side] = el instanceof HTMLButtonElement ? el : null;
};
watch(picking, async (next, before) => {
  if (next || !before || !a.value) {
    return;
  }
  await nextTick();
  (swapButtons[before] ?? closeButton.value)?.focus();
});
</script>
