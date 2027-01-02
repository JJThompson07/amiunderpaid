<template>
  <!-- Define Your Path's ranked list (openspec define-your-path, Phase 6b), also 6c's "show as list"
       view: one compact row per path that opens in place to its steps, one open at a time, the
       first open. Each step is shaded by its pay, from their own (plain) up to the best-paid step
       here (darkest), and always shows its figure, so colour is never the only signal. 6d-2a (openspec
       paths-unlock): an unlocked tree's rows come 20 at a time, each with "Choose this path", and a
       move into a job that needs a licence says which, and where that comes from. 6d-2b (openspec
       paths-gaps-and-report): unlocked, each step lists its skill gaps and each path can keep going
       from its end job. 6d-3 (openspec paths-dive): and each path offers its plan. -->
  <div>
    <p
      v-if="showKey"
      class="flex flex-wrap items-center gap-2 mb-3 text-xs text-slate-500"
      data-testid="paths-key">
      <span>{{ $t('account.paths.key.label') }}</span>
      <span class="w-5 h-3 bg-white border rounded border-slate-200" aria-hidden="true" />
      <span>{{ $t('account.paths.key.same') }}</span>
      <span
        v-for="level in [1, 2, 3, 4]"
        :key="level"
        class="w-5 h-3 border rounded"
        :class="PATH_SHADES[level]!.box"
        aria-hidden="true" />
      <span>{{ $t('account.paths.key.most') }}</span>
    </p>
    <!-- one row, drawn in the plain list and in each family area (openspec paths-grouped-web) -->
    <define-row v-slot="{ path, index }">
      <li class="min-w-0 bg-white shadow-sm rounded-3xl" data-testid="path-row">
        <button
          type="button"
          :aria-expanded="isOpen(path, index)"
          :aria-controls="`${idPrefix}-${index}`"
          class="flex items-center w-full gap-3 p-4 text-left rounded-3xl md:px-5"
          data-testid="path-toggle"
          @click="toggle(path, index)">
          <span class="flex-1 min-w-0">
            <span class="flex flex-wrap items-center gap-2">
              <span
                class="px-2.5 py-0.5 text-xs font-black rounded-full"
                :class="RATING_CLASSES[path.label]"
                data-testid="path-rating">
                {{ $t(`account.paths.rating.${path.label}`) }}
              </span>
              <span class="text-xs text-slate-500">
                {{ $t('account.paths.moves', { count: path.steps.length }, path.steps.length) }}
              </span>
              <span
                v-if="areaLabels?.[pathKeyOf(path)]"
                class="px-2 py-0.5 text-[11px] font-extrabold rounded-full bg-slate-100 text-slate-700"
                data-testid="path-area">
                {{ areaLabels[pathKeyOf(path)] }}
              </span>
            </span>
            <span class="block mt-1.5 text-sm leading-snug text-slate-500" data-testid="path-route">
              <template v-for="(part, p) in routeSummary(path.steps)" :key="p">
                <span
                  v-if="part.kind === 'more'"
                  class="px-1.5 py-0.5 text-xs font-bold rounded-md bg-slate-100 text-slate-500"
                  data-testid="path-more">
                  {{ $t('account.paths.row.more', { count: part.count }) }}
                </span>
                <span v-else :class="part.end ? 'text-base font-black text-slate-900' : ''">
                  {{ part.title }}
                </span>
                <span
                  v-if="part.kind === 'more' || !part.end"
                  class="text-slate-300"
                  aria-hidden="true">
                  →
                </span>
              </template>
            </span>
            <span class="flex gap-1 mt-2" aria-hidden="true">
              <span
                v-for="(step, s) in path.steps"
                :key="s"
                class="w-6 h-1.5 rounded-full"
                :class="PATH_SHADES[shadeOf(step)]!.mark"
                data-testid="path-mark" />
            </span>
          </span>
          <span class="text-right shrink-0">
            <span v-if="path.endPay !== null" class="block font-black text-slate-900">
              {{ money(path.endPay) }}
            </span>
            <span class="block text-xs" :class="gainClass(path)" data-testid="path-gain">
              {{ formatGain(path.endPay, userPay, currency, t) }}
            </span>
          </span>
          <ChevronDownIcon
            class="w-5 h-5 transition-transform duration-300 shrink-0 text-slate-400 motion-reduce:transition-none"
            :class="{ 'rotate-180': isOpen(path, index) }"
            aria-hidden="true" />
        </button>
        <!-- CSS grid open/close (CODE_STANDARDS §5): animates to the content's own height -->
        <div
          :id="`${idPrefix}-${index}`"
          class="grid transition-all duration-300 ease-in-out motion-reduce:transition-none"
          :class="isOpen(path, index) ? 'grid-rows-[1fr]' : 'grid-rows-[0fr]'"
          :inert="!isOpen(path, index)"
          data-testid="path-panel">
          <div class="overflow-hidden">
            <div class="px-4 pb-4 md:px-5">
              <p
                class="pt-3 mb-3 text-xs border-t border-slate-100 text-slate-500"
                data-testid="path-reason">
                {{ pathReasonText(path, t) }}
              </p>
              <ol class="grid gap-2 md:flex md:items-stretch md:gap-1.5">
                <li
                  class="flex items-center justify-between gap-3 px-4 py-2 border border-dashed rounded-2xl border-slate-300 md:flex-none md:w-36 md:flex-col md:items-start md:justify-between md:px-3 md:py-2.5"
                  data-testid="path-you-now">
                  <p class="text-sm">
                    <span class="font-bold text-slate-900">{{ userJobTitle }}</span>
                    <span v-if="youNow && depth === 0" class="text-slate-500">
                      · {{ $t('account.paths.you-now') }}</span
                    >
                  </p>
                  <p v-if="userPay !== null" class="text-sm font-bold text-slate-500">
                    {{ money(userPay) }}
                  </p>
                </li>
                <template v-for="(step, s) in path.steps" :key="step.soc">
                  <li
                    class="flex justify-center -my-1 text-primary-400 md:my-0 md:items-center"
                    aria-hidden="true">
                    <ArrowDownIcon class="w-4 h-4 md:hidden" />
                    <ArrowRightIcon class="hidden w-4 h-4 md:block" />
                  </li>
                  <li
                    class="flex flex-col justify-between gap-2 px-4 py-2.5 border rounded-2xl md:flex-1 md:max-w-xs md:px-3"
                    :class="PATH_SHADES[shadeOf(step)]!.box"
                    data-testid="path-step">
                    <div class="min-w-0">
                      <p class="text-[11px] font-bold" :class="PATH_SHADES[shadeOf(step)]!.muted">
                        {{ $t('account.paths.move-of', { n: s + 1, count: path.steps.length }) }}
                      </p>
                      <p class="font-bold leading-snug" data-testid="path-step-title">
                        {{ step.title }}
                      </p>
                      <p class="text-xs" :class="PATH_SHADES[shadeOf(step)]!.muted">
                        {{ step.groupTitle }}
                      </p>
                      <!-- the same words as the web's solid and dashed lines (6c) -->
                      <p
                        class="mt-1 inline-flex items-center gap-1 text-[11px] font-bold"
                        :class="PATH_SHADES[shadeOf(step)]!.muted"
                        data-testid="path-step-fit">
                        <span
                          class="w-4 border-t-2"
                          :class="isCloseMove(step.overlap) ? 'border-solid' : 'border-dashed'"
                          aria-hidden="true" />
                        {{
                          $t(`account.paths.fit.${isCloseMove(step.overlap) ? 'close' : 'bigger'}`)
                        }}
                      </p>
                    </div>
                    <div data-testid="path-step-pay">
                      <template v-if="step.typicalPay !== null">
                        <p class="font-black">
                          {{ money(step.typicalPay) }}
                          <span
                            class="text-[11px] font-bold"
                            :class="PATH_SHADES[shadeOf(step)]!.muted">
                            {{ typicalLabel(step) }}
                          </span>
                        </p>
                        <p
                          v-if="step.payChange !== null"
                          class="text-xs"
                          :class="PATH_SHADES[shadeOf(step)]!.muted">
                          {{ formatPayChange(step.payChange, currency, t) }}
                        </p>
                      </template>
                      <p v-else class="text-xs" :class="PATH_SHADES[shadeOf(step)]!.muted">
                        {{ $t('account.paths.step.no-pay') }}
                      </p>
                    </div>
                    <div
                      v-for="(line, r) in requirementLines(step)"
                      :key="r"
                      class="flex items-start gap-2 px-2.5 py-2 text-xs leading-snug border rounded-xl border-warning-200 bg-warning-50 text-warning-900"
                      data-testid="path-step-requirement">
                      <IdCardIcon class="w-4 h-4 mt-px shrink-0" aria-hidden="true" />
                      <p>
                        <b>{{ line.text }}</b>
                        <template v-if="line.source && line.url">
                          <br />
                          {{ $t('account.paths.requirements.from') }}
                          <a
                            :href="line.url"
                            target="_blank"
                            rel="noopener noreferrer"
                            class="underline text-warning-900"
                            data-testid="path-step-requirement-link">
                            {{ line.source }}
                          </a>
                        </template>
                      </p>
                    </div>
                    <AccountPathsStepGaps v-if="gapsOf(path)[s]" :gaps="gapsOf(path)[s]!" />
                  </li>
                </template>
              </ol>
              <p
                v-if="gaps && path.steps.length"
                class="mt-3 text-xs text-slate-500"
                data-testid="path-gaps-note">
                <template v-if="gaps.cvMatchedSkillIds?.length">
                  {{ $t('account.paths.gaps.cv-note') }}
                </template>
                <template v-else>
                  {{ $t('account.paths.gaps.job-note') }}
                  <NuxtLink
                    to="/account/cv"
                    class="font-bold underline text-primary-700 hover:text-primary-800"
                    data-testid="path-gaps-add-cv">
                    {{ $t('account.paths.gaps.add-cv') }}
                  </NuxtLink>
                </template>
              </p>
              <div v-if="choosable" class="flex flex-wrap gap-2 mt-4">
                <p
                  v-if="pathKeyOf(path) === chosenKey"
                  class="inline-flex items-center gap-1.5 px-4 text-sm font-extrabold border-2 min-h-11 rounded-xl border-primary-600 bg-primary-50 text-primary-700"
                  data-testid="path-chosen">
                  <CheckIcon class="w-4 h-4" aria-hidden="true" />
                  {{ $t('account.paths.list.chosen') }}
                </p>
                <button
                  v-else
                  type="button"
                  :disabled="savingKey !== null"
                  class="px-4 text-sm font-extrabold text-white min-h-11 rounded-xl bg-primary-600 hover:bg-primary-700 disabled:opacity-50"
                  data-testid="path-choose"
                  @click="emit('choose', path)">
                  {{
                    savingKey === pathKeyOf(path)
                      ? $t('account.paths.list.saving')
                      : $t('account.paths.list.choose')
                  }}
                </button>
              </div>
              <!-- the whole route from their job, so a Keep going path's plan covers every move -->
              <AccountPathsDiveButton
                v-if="dives"
                class="mt-4"
                :route="diveRouteOf(divePrefix, path)"
                :dives="dives" />
              <!-- compare it, whole from their job, with another (openspec paths-compare) -->
              <button
                v-if="dives"
                type="button"
                class="inline-flex items-center gap-1.5 px-4 mt-3 text-sm font-bold bg-white border min-h-11 rounded-xl border-secondary-300 text-secondary-800 hover:bg-secondary-50"
                data-testid="path-compare"
                @click="compare(path)">
                <ArrowLeftRightIcon class="w-4 h-4" aria-hidden="true" />
                {{ $t('account.paths.compare.button') }}
              </button>
              <AccountPathsKeepGoing
                v-if="keepGoing && isOpen(path, index) && keepGoingFrom(path)"
                :from="keepGoingFrom(path)!"
                :currency="currency"
                :country="country"
                :cv-matched-skill-ids="gaps?.cvMatchedSkillIds ?? null"
                :depth="depth"
                :dives="dives"
                :dive-prefix="comparePrefixOf(divePrefix, path)" />
            </div>
          </div>
        </div>
      </li>
    </define-row>

    <div v-if="groups" class="space-y-5" data-testid="paths-groups">
      <section
        v-for="group in groups"
        :id="`paths-group-${group.group}`"
        :key="group.group"
        class="p-3 border-2 border-dashed scroll-mt-4 rounded-[28px] md:p-4"
        :class="GROUP_AREA_PALETTES[group.group].boxClass"
        :data-group="group.group"
        data-testid="paths-group">
        <h3 class="flex flex-wrap items-baseline px-1 mb-3 gap-x-3">
          <span class="text-lg font-black" :class="GROUP_AREA_PALETTES[group.group].titleClass">
            {{ $t(`account.paths.groups.name.${group.group}`) }}
          </span>
          <span class="text-sm font-bold text-slate-600">
            {{ $t('account.paths.groups.count', { count: group.routeCount }, group.routeCount) }}
          </span>
        </h3>
        <div class="space-y-4">
          <section
            v-for="area in group.areas"
            :key="area.key"
            class="p-3 border-2 border-dashed rounded-3xl md:p-4"
            :class="area.palette.boxClass"
            :style="area.palette.boxStyle"
            :data-area="area.key"
            data-testid="paths-area">
            <h4 class="mb-3 leading-tight">
              <span
                class="block text-[11px] font-black tracking-wider uppercase"
                :class="GROUP_AREA_PALETTES[area.group].titleClass">
                {{ $t(`account.paths.groups.fit.${area.group}`) }}
              </span>
              <span class="sr-only"> · </span>
              <span
                class="block font-extrabold"
                :class="area.palette.titleClass"
                :style="area.palette.titleStyle"
                data-testid="paths-area-title">
                {{ area.title || $t('account.paths.groups.no-family') }}
              </span>
            </h4>
            <ol
              class="grid grid-cols-[minmax(0,1fr)] gap-4"
              :aria-label="area.title || $t('account.paths.groups.no-family')"
              data-testid="paths-list">
              <reuse-row
                v-for="path in area.paths"
                :key="pathKeyOf(path)"
                :path="path"
                :index="indexOf(path)" />
            </ol>
            <button
              v-if="area.total > PATH_AREA_FIRST_ROUTES"
              type="button"
              class="px-4 mt-4 text-sm font-extrabold bg-white border min-h-11 rounded-xl border-slate-300 text-primary-700 hover:bg-slate-50"
              :aria-expanded="area.expanded"
              :aria-label="
                $t(
                  area.expanded
                    ? 'account.paths.groups.top-label'
                    : 'account.paths.groups.show-all-label',
                  {
                    fit: $t(`account.paths.groups.fit.${area.group}`),
                    family: area.title || $t('account.paths.groups.no-family'),
                    count: area.expanded ? PATH_AREA_FIRST_ROUTES : area.total
                  }
                )
              "
              data-testid="paths-area-toggle"
              @click="emit('toggleArea', area.key)">
              {{
                area.expanded
                  ? $t('account.paths.groups.top', { count: PATH_AREA_FIRST_ROUTES })
                  : $t('account.paths.groups.show-all', { count: area.total })
              }}
            </button>
          </section>
        </div>
      </section>
    </div>
    <ol
      v-else
      class="grid grid-cols-[minmax(0,1fr)] gap-4"
      :aria-label="$t('account.paths.list-label')"
      data-testid="paths-list">
      <reuse-row
        v-for="(path, index) in paths"
        :key="pathKeyOf(path)"
        :path="path"
        :index="index" />
    </ol>
    <button
      v-if="moreCount > 0"
      type="button"
      class="px-4 mt-4 text-sm font-bold bg-white border min-h-11 rounded-xl border-slate-300 text-slate-900 hover:bg-slate-50"
      data-testid="paths-list-more"
      @click="emit('more')">
      {{ $t('account.paths.list.more', { count: moreCount }) }}
    </button>
  </div>
</template>

<script setup lang="ts">
import {
  ArrowDown as ArrowDownIcon,
  ArrowLeftRight as ArrowLeftRightIcon,
  ArrowRight as ArrowRightIcon,
  Check as CheckIcon,
  ChevronDown as ChevronDownIcon,
  IdCard as IdCardIcon
} from 'lucide-vue-next';
import type { PropType } from 'vue';
import { formatMoney } from '~/helpers/moneyAndPlaceView';
import { comparePathOf, comparePrefixOf } from '~/helpers/pathCompareView';
import {
  type DivePrefix,
  diveRouteOf,
  formatGain,
  formatHardRequirementReason,
  formatPayChange,
  GROUP_AREA_PALETTES,
  type HardRequirementLine,
  isCloseMove,
  keepGoingFrom,
  PATH_SHADES,
  type PathAreaGroupView,
  pathKeyOf,
  pathReasonText,
  RATING_CLASSES,
  routeSummary,
  SAME_PAY
} from '~/helpers/pathsView';
import type { ConsumerCountry } from '~~/shared/utils/consumerAccount';
import { PATH_AREA_FIRST_ROUTES } from '~~/shared/utils/pathGroups';
import {
  type CareerPathStepView,
  type CareerPathView,
  type EssentialSkillsSlice,
  maxFreePathPay,
  pathSkillGaps,
  type PathStepGaps,
  payShadeLevel
} from '~~/shared/utils/skills';

const props = defineProps({
  paths: { type: Array as PropType<CareerPathView[]>, required: true },
  /** Their saved job title, for the "you now" box. */
  userJobTitle: { type: String, required: true },
  /** Their pay in the work currency; null without a salary. */
  userPay: { type: Number as PropType<number | null>, default: null },
  currency: { type: String as PropType<'GBP' | 'USD'>, required: true },
  country: { type: String as PropType<ConsumerCountry>, required: true },
  /** The shading key above the rows; off where the web above already shows it. */
  showKey: { type: Boolean, default: true },
  /** How many more rows "Show 20 more" adds; none hides it. */
  moreCount: { type: Number, default: 0 },
  /** Unlocked: each row can be chosen as their path. */
  choosable: { type: Boolean, default: false },
  /** The saved chosen path's key, marked on its row. */
  chosenKey: { type: String as PropType<string | null>, default: null },
  /** The row being saved; every Choose waits for it. */
  savingKey: { type: String as PropType<string | null>, default: null },
  /** Unlocked: what each step's skill gaps are worked out from; none shows no gaps. */
  gaps: {
    type: Object as PropType<{
      start: { soc: string | null; title: string };
      essentialSkills: EssentialSkillsSlice;
      cvMatchedSkillIds: string[] | null;
    } | null>,
    default: null
  },
  /** Unlocked: each open path offers Keep going from its end job. */
  keepGoing: { type: Boolean, default: false },
  /** How far down a Keep going chain this list is. */
  depth: { type: Number, default: 0 },
  /** The start box is where they are now: not on Keep going's end jobs or an older tree. */
  youNow: { type: Boolean, default: true },
  /**
   * Unlocked, on their current tree: their plans by route, and each path offers "How do I get
   * here?" (openspec paths-dive). None shows no button.
   */
  dives: {
    type: Object as PropType<Record<string, { diveId: string }> | null>,
    default: null
  },
  /** On a Keep going list: the route from their job to where this list starts. */
  divePrefix: { type: Object as PropType<DivePrefix | null>, default: null },
  /**
   * Unlocked, the rows in groups and family areas under their headings (openspec
   * paths-grouped-web); `paths` is then every area's rows together, in the same order.
   */
  groups: { type: Array as PropType<PathAreaGroupView[] | null>, default: null },
  /** Beside the web: each row's fit and family, by path key ("MOST SUITED · Finance …"). */
  areaLabels: { type: Object as PropType<Record<string, string> | null>, default: null }
});

const emit = defineEmits<{
  more: [];
  choose: [path: CareerPathView];
  toggleArea: [key: string];
}>();

const [defineRow, reuseRow] = createReusableTemplate<{ path: CareerPathView; index: number }>();

// a row's place among all of them, grouped or not: the first is open to start with, and each
// row's panel id is unique across the areas
const indexByKey = computed(
  () => new Map(props.paths.map((path, index) => [pathKeyOf(path), index]))
);
const indexOf = (path: CareerPathView): number => indexByKey.value.get(pathKeyOf(path)) ?? -1;

const { t } = useI18n();
const idPrefix = useId();

// a Keep going path is compared whole from their job, its gain against their own pay
const { openCompare } = usePathCompare();
const { careerPaths } = useCareerPaths();
const compare = (path: CareerPathView): void => {
  const data = careerPaths.value;
  openCompare(
    comparePathOf(props.divePrefix, path, data?.status === 'ready' ? data.userPay : props.userPay)
  );
};

// the first path starts open; opening one closes the other, and tapping the open one closes it.
// The open row is remembered by its path, not its place, so rows that shift under a filter change
// don't open another path (paths-unlock review run 3); `first` is "the first row", null is none
const openKey = ref<string | null>('first');
const isOpen = (path: CareerPathView, index: number): boolean =>
  openKey.value === 'first' ? index === 0 : openKey.value === pathKeyOf(path);
const toggle = (path: CareerPathView, index: number): void => {
  openKey.value = isOpen(path, index) ? null : pathKeyOf(path);
};
// new rows (another job tapped in the web, a filter change) open at the first again (6b review run
// 2); Show 20 more keeps the first row and whichever is open
watch(
  () => (props.paths[0] ? pathKeyOf(props.paths[0]) : ''),
  () => {
    openKey.value = 'first';
  }
);

// each path's walk is worked out once per render of its row
const gapsByPath = computed(
  () =>
    new Map(
      props.gaps
        ? props.paths.map((path) => [
            pathKeyOf(path),
            pathSkillGaps(
              props.gaps!.start,
              path.steps,
              props.gaps!.essentialSkills,
              props.gaps!.cvMatchedSkillIds
            )
          ])
        : []
    )
);
const gapsOf = (path: CareerPathView): PathStepGaps[] =>
  gapsByPath.value.get(pathKeyOf(path)) ?? [];

const requirementLines = (step: CareerPathStepView): HardRequirementLine[] =>
  (step.hardRequirements ?? []).map((reason) => formatHardRequirementReason(reason, t));

const maxPay = computed(() => maxFreePathPay(props.paths, props.userPay));
const shadeOf = (step: CareerPathStepView): number =>
  payShadeLevel(step.typicalPay, props.userPay, maxPay.value);

const money = (value: number): string => formatMoney(value, 100, props.currency);

const typicalLabel = (step: CareerPathStepView): string =>
  step.typicalPayNational
    ? t('account.paths.step.typical-national', { country: props.country === 'usa' ? 'US' : 'UK' })
    : t('account.paths.step.typical');

// more pay in green; the same or less in grey, so a sideways move doesn't read as a warning
const gainClass = (path: CareerPathView): string =>
  path.endPay !== null && props.userPay !== null && path.endPay - props.userPay >= SAME_PAY
    ? 'font-bold text-positive-700'
    : 'text-slate-500';
</script>
