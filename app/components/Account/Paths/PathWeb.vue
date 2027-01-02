<template>
  <!-- Define Your Path's web (openspec paths-web, Phase 6c): the free five as boxes in columns by
       move, drawn with Vue Flow at our own coordinates (app/helpers/pathsView.ts). The page owns
       what is tapped and chosen; this draws it and says what was tapped. Full screen is a fixed
       layer over the page, not the Fullscreen API, which iPhone Safari keeps for video. Unlocked
       (openspec paths-unlock), the page passes the routes it draws (the strongest 25, or all, and
       the chosen path), and a box for a job that needs a licence carries a badge. -->
  <!-- focusable while full screen, so a click on the canvas or the bar's text keeps focus (and
       Escape and Tab) inside the layer instead of dropping it on the page behind -->
  <div
    ref="root"
    :tabindex="isFull ? -1 : undefined"
    :class="
      isFull
        ? 'fixed inset-0 z-50 flex flex-col gap-2 p-2 bg-slate-50 outline-none md:p-4'
        : 'flex flex-col'
    "
    :role="isFull ? 'dialog' : undefined"
    :aria-modal="isFull ? 'true' : undefined"
    :aria-label="isFull ? $t('account.paths.web.full-label') : undefined"
    data-testid="paths-web">
    <div
      class="flex-wrap items-center gap-x-4 gap-y-1 mb-2 text-xs text-slate-500"
      :class="isFull ? 'hidden md:flex' : 'flex'"
      data-testid="web-key">
      <span class="inline-flex flex-wrap items-center gap-1.5">
        <span>{{ $t('account.paths.web.key.lines') }}</span>
        <span class="w-5 border-t-2 border-solid border-slate-500" aria-hidden="true" />
        <span>{{ $t('account.paths.web.key.close') }}</span>
        <span class="w-5 border-t-2 border-dashed border-slate-500" aria-hidden="true" />
        <span>{{ $t('account.paths.web.key.bigger') }}</span>
      </span>
      <span class="inline-flex flex-wrap items-center gap-1.5">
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
      </span>
      <span class="hidden ml-auto md:inline">{{ $t('account.paths.web.hint') }}</span>
    </div>

    <section
      :aria-label="$t('account.paths.web.label')"
      class="relative overflow-hidden border rounded-3xl border-slate-200 bg-slate-50"
      :class="isFull ? 'flex-1 min-h-0' : 'h-[65vh] min-h-[420px] max-h-[720px]'"
      data-testid="web-box">
      <VueFlow
        :id="flowId"
        :nodes="flowNodes"
        :edges="flowEdges"
        :nodes-draggable="false"
        :nodes-connectable="false"
        :elements-selectable="false"
        :nodes-focusable="false"
        :edges-focusable="false"
        :zoom-on-scroll="false"
        :zoom-on-pinch="true"
        :zoom-on-double-click="false"
        :pan-on-scroll="false"
        :pan-on-drag="true"
        :prevent-scrolling="isFull"
        :min-zoom="0.05"
        :max-zoom="2"
        class="touch-none"
        @pane-ready="openFitted"
        @nodes-initialized="fitOnceMeasured"
        @pane-click="emit('paneClick')">
        <template #node-label="{ data }">
          <span
            class="block text-[11px] font-extrabold tracking-wider uppercase text-slate-500 pointer-events-none whitespace-nowrap">
            {{
              data.move === 0
                ? $t('account.paths.web.you-now')
                : $t('account.paths.web.move', { n: data.move })
            }}
          </span>
        </template>

        <!-- grouped (openspec paths-grouped-web): a group's dashed area with its name on top -->
        <template #node-group-area="{ data }">
          <div
            class="border-2 border-dashed pointer-events-none rounded-[28px]"
            :class="data.palette.boxClass"
            :style="{ width: `${data.width}px`, height: `${data.height}px` }"
            :data-group="data.group"
            data-testid="web-group">
            <p class="flex flex-wrap items-baseline px-7 pt-5 gap-x-3">
              <span
                class="text-xl font-black"
                :class="data.palette.titleClass"
                data-testid="web-group-title">
                {{ data.title }}
              </span>
              <span class="text-sm font-bold text-slate-600">{{ data.count }}</span>
            </p>
          </div>
        </template>

        <!-- a family area: its fit and name, and Show all when it has more than its top 5 -->
        <template #node-family-area="{ data }">
          <div
            class="border-2 border-dashed pointer-events-none rounded-3xl"
            :class="data.area.palette.boxClass"
            :style="{
              width: `${data.width}px`,
              height: `${data.height}px`,
              ...data.area.palette.boxStyle
            }"
            :data-area="data.area.key"
            data-testid="web-area">
            <div class="flex flex-col items-start gap-2 px-5 pt-3.5">
              <!-- full width, so a long name (UK 245 is 108 characters) truncates in the box -->
              <p class="w-full min-w-0 leading-tight">
                <span
                  class="block text-[11px] font-black tracking-wider uppercase"
                  :class="data.fitClass">
                  {{ data.fit }}
                </span>
                <span class="sr-only"> · </span>
                <span
                  class="block text-[15px] font-extrabold truncate"
                  :class="data.area.palette.titleClass"
                  :style="data.area.palette.titleStyle"
                  :title="data.area.title || $t('account.paths.groups.no-family')"
                  data-testid="web-area-title">
                  {{ data.area.title || $t('account.paths.groups.no-family') }}
                </span>
              </p>
              <button
                v-if="data.area.total > PATH_AREA_FIRST_ROUTES"
                type="button"
                class="px-3 text-sm font-extrabold bg-white border pointer-events-auto shrink-0 min-h-11 rounded-xl border-slate-300 text-primary-700 hover:bg-slate-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-600 focus-visible:ring-offset-2"
                :aria-expanded="data.area.expanded"
                :aria-label="
                  data.area.expanded
                    ? $t('account.paths.groups.top-label', {
                        fit: data.fit,
                        family: data.area.title || $t('account.paths.groups.no-family'),
                        count: PATH_AREA_FIRST_ROUTES
                      })
                    : $t('account.paths.groups.show-all-label', {
                        fit: data.fit,
                        family: data.area.title || $t('account.paths.groups.no-family'),
                        count: data.area.total
                      })
                "
                data-testid="web-area-toggle"
                @click="emit('toggleArea', data.area.key)"
                @focus="panTo(data.headerBox, $event)">
                {{
                  data.area.expanded
                    ? $t('account.paths.groups.top', { count: PATH_AREA_FIRST_ROUTES })
                    : $t('account.paths.groups.show-all', { count: data.area.total })
                }}
              </button>
            </div>
          </div>
        </template>

        <template #node-you="{ data }">
          <Handle
            type="source"
            :position="data.source"
            :connectable="false"
            class="!opacity-0 !pointer-events-none" />
          <button
            type="button"
            class="pointer-events-auto flex flex-col items-start gap-0.5 p-3 overflow-hidden text-left border rounded-2xl bg-slate-100 border-slate-300 text-slate-900 transition-opacity duration-200 motion-reduce:transition-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-600 focus-visible:ring-offset-2"
            :class="data.ring"
            :style="{ width: `${data.width}px`, height: `${data.height}px` }"
            :aria-label="data.label"
            data-testid="web-you"
            @click="emit('tap', YOU_NOW_ID)"
            @focus="panTo(data.box, $event)">
            <span class="text-[10px] font-extrabold tracking-wider uppercase text-slate-500">
              {{ $t('account.paths.web.you-now') }}
            </span>
            <span class="text-sm font-extrabold leading-[18px] line-clamp-2">
              {{ userJobTitle }}
            </span>
            <span v-if="userPay !== null" class="mt-auto text-[13px] font-bold">
              {{ money(userPay) }}
            </span>
          </button>
        </template>

        <template #node-job="{ data }">
          <Handle
            type="target"
            :position="data.target"
            :connectable="false"
            class="!opacity-0 !pointer-events-none" />
          <Handle
            type="source"
            :position="data.source"
            :connectable="false"
            class="!opacity-0 !pointer-events-none" />
          <button
            type="button"
            class="relative pointer-events-auto flex flex-col items-start gap-0.5 px-3 py-2.5 overflow-hidden text-left border rounded-2xl transition-opacity duration-200 motion-reduce:transition-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-600 focus-visible:ring-offset-2"
            :class="[PATH_SHADES[data.node.shade]!.box, data.ring, data.dim ? 'opacity-30' : '']"
            :style="{ width: `${data.node.width}px`, height: `${data.node.height}px` }"
            :aria-label="data.label"
            :aria-pressed="data.pressed"
            :data-node-id="data.node.id"
            :data-area="data.area || undefined"
            data-testid="web-node"
            @click="emit('tap', data.node.id)"
            @focus="panTo(data.box, $event)">
            <span
              v-if="direction === 'down'"
              class="text-[10px] font-extrabold tracking-wider uppercase"
              :class="PATH_SHADES[data.node.shade]!.muted">
              {{ $t('account.paths.web.move', { n: data.node.move }) }}
            </span>
            <span
              v-if="data.licence"
              class="absolute grid w-6 h-6 rounded-lg top-2 right-2 place-items-center bg-warning-100 text-warning-800"
              :title="$t('account.paths.web.licence')"
              data-testid="web-node-licence">
              <IdCardIcon class="w-4 h-4" aria-hidden="true" />
            </span>
            <span
              class="w-full text-sm font-extrabold leading-[18px] line-clamp-2"
              :class="data.licence ? 'pr-6' : ''"
              data-testid="web-node-title">
              {{ data.node.step.title }}
            </span>
            <span
              class="w-full text-[11px] leading-[14px] line-clamp-2"
              :class="PATH_SHADES[data.node.shade]!.muted"
              data-testid="web-node-group">
              {{ data.node.step.groupTitle }}
            </span>
            <span
              class="mt-auto text-[13px] font-bold leading-4"
              :class="direction === 'down' ? 'flex flex-col' : ''"
              data-testid="web-node-pay">
              <template v-if="data.node.step.typicalPay !== null">
                <span>{{ money(data.node.step.typicalPay) }}</span>
                <span
                  v-if="data.gain"
                  class="font-semibold"
                  :class="[direction === 'down' ? 'mt-0.5' : 'ml-1', data.gainClass]">
                  {{ data.gain }}
                </span>
              </template>
              <span v-else class="font-normal" :class="PATH_SHADES[data.node.shade]!.muted">
                {{ $t('account.paths.step.no-pay') }}
              </span>
            </span>
          </button>
        </template>

        <template #node-ghost="{ data }">
          <Handle
            type="target"
            :position="data.target"
            :connectable="false"
            class="!opacity-0 !pointer-events-none" />
          <Handle
            type="source"
            :position="data.source"
            :connectable="false"
            class="!opacity-0 !pointer-events-none" />
          <!-- the shape of a real box, greyed and blurred; fixed filler, never data -->
          <div
            aria-hidden="true"
            class="flex flex-col gap-0.5 px-3 py-2.5 overflow-hidden border select-none pointer-events-none rounded-2xl bg-slate-50 border-slate-200 text-slate-500 blur-[3px] grayscale"
            :class="data.dim ? 'opacity-30' : 'opacity-80'"
            :style="{ width: `${data.width}px`, height: `${data.height}px` }"
            data-testid="web-ghost">
            <span class="text-sm font-extrabold leading-[18px]">
              {{ $t('account.paths.locked.hidden-title') }}
            </span>
            <span class="text-[11px] leading-[14px]">
              {{ $t('account.paths.locked.hidden-group') }}
            </span>
            <span class="mt-auto text-[13px] font-bold">
              {{ $t(`account.paths.locked.hidden-pay-${currency}`) }}
            </span>
          </div>
        </template>

        <Controls
          :show-zoom="false"
          :show-fit-view="false"
          :show-interactive="false"
          position="top-right"
          class="!m-3 flex flex-col overflow-hidden bg-white border shadow-sm rounded-xl border-slate-200"
          role="group"
          :aria-label="$t('account.paths.web.controls')">
          <ControlButton
            v-for="control in controls"
            :key="control.id"
            class="!flex !items-center !justify-center !cursor-pointer !w-11 !h-11 !p-0 !box-border !bg-white hover:!bg-slate-50 !border-t !border-slate-200 first:!border-t-0 text-slate-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-primary-600"
            :class="control.class"
            :aria-label="control.label"
            :aria-pressed="control.pressed"
            :data-testid="`web-${control.id}`"
            @click="control.action">
            <component
              :is="control.icon"
              class="!w-[18px] !h-[18px] !max-w-none !max-h-none"
              aria-hidden="true" />
          </ControlButton>
        </Controls>
      </VueFlow>

      <!-- full screen: what's tapped or chosen, at the bottom -->
      <div
        v-if="isFull && bar"
        class="absolute z-10 flex flex-wrap items-center gap-2 p-3 bg-white shadow-lg left-3 right-3 bottom-3 rounded-2xl"
        data-testid="web-bar">
        <p
          class="text-sm basis-full md:basis-auto md:flex-1"
          :class="bar === 'selection' ? 'font-bold' : ''">
          {{ bar === 'selection' ? selectionText : chooseHint }}
        </p>
        <template v-if="bar === 'selection'">
          <button
            type="button"
            class="px-4 text-sm font-extrabold text-white min-h-10 rounded-xl bg-primary-600 hover:bg-primary-700"
            data-testid="web-see-routes"
            @click="seeRoutes">
            {{ $t('account.paths.web.see-routes') }}
          </button>
        </template>
        <template v-else>
          <!-- unlocked, Done saves: the overlay hides the panel below, so its answer shows here -->
          <p
            v-if="error"
            class="text-sm font-semibold text-red-600 basis-full"
            role="alert"
            data-testid="web-error">
            {{ error }}
          </p>
          <button
            type="button"
            :disabled="!canBack || saving"
            class="px-3 text-sm font-bold bg-white border min-h-10 rounded-xl border-slate-300 text-slate-900 disabled:opacity-40"
            data-testid="web-back"
            @click="emit('back')">
            {{ $t('account.paths.choose.back') }}
          </button>
          <button
            type="button"
            :disabled="!canBack || saving"
            class="px-3 text-sm font-bold bg-white border min-h-10 rounded-xl border-slate-300 text-slate-900 disabled:opacity-40"
            data-testid="web-restart"
            @click="emit('restart')">
            {{ $t('account.paths.choose.restart') }}
          </button>
          <button
            type="button"
            :disabled="!canStop || chosenDone || saving"
            class="px-4 text-sm font-extrabold text-white min-h-10 rounded-xl bg-primary-600 hover:bg-primary-700 disabled:opacity-40"
            data-testid="web-done"
            @click="emit('done')">
            {{ saving ? $t('account.paths.choose.saving') : $t('account.paths.choose.done') }}
          </button>
        </template>
      </div>
    </section>
    <p class="sr-only" aria-live="polite" data-testid="web-status">{{ announcement }}</p>
  </div>
</template>

<script setup lang="ts">
// Vue Flow is imported only here, and this component is rendered only inside <ClientOnly> on
// /account/paths, so its code and styles load with that page alone.
import { ControlButton, Controls } from '@vue-flow/controls';
import { type Edge, Handle, type Node, Position, useVueFlow, VueFlow } from '@vue-flow/core';
import '@vue-flow/core/dist/style.css';
import {
  ArrowDown as ArrowDownIcon,
  ArrowRight as ArrowRightIcon,
  Maximize2 as FitIcon,
  IdCard as IdCardIcon,
  Maximize as MaximizeIcon,
  Minimize as MinimizeIcon,
  Minus as MinusIcon,
  Plus as PlusIcon
} from 'lucide-vue-next';
import type { Component, PropType } from 'vue';
import { wrapFocus } from '~/helpers/focusTrap';
import { formatMoney } from '~/helpers/moneyAndPlaceView';
import {
  allowedNextNodeIds,
  boxInView,
  buildGroupedWebLayout,
  buildLockedWebPlaceholders,
  buildPathWebLayout,
  chosenGraph,
  formatGain,
  GROUP_AREA_PALETTES,
  GROUPED_WEB_SPACING,
  groupedHighlight,
  highlightedGraphForNode,
  PATH_SHADES,
  type PathAreaGroupView,
  type PathAreaView,
  type PathWebLayout,
  type Rect,
  routesContainingJob,
  routesThroughNode,
  SAME_PAY,
  WEB_FOCUS_MARGIN,
  WEB_GEOMETRY,
  type WebDirection,
  type WebEdge,
  type WebJobNode,
  type WebYouNode,
  YOU_NOW_ID
} from '~/helpers/pathsView';
import { PATH_AREA_FIRST_ROUTES } from '~~/shared/utils/pathGroups';
import type { CareerPathView } from '~~/shared/utils/skills';

const props = defineProps({
  paths: { type: Array as PropType<CareerPathView[]>, required: true },
  userJobTitle: { type: String, required: true },
  userPay: { type: Number as PropType<number | null>, default: null },
  currency: { type: String as PropType<'GBP' | 'USD'>, required: true },
  moreRoutes: { type: Number, required: true },
  /** Their remembered choice for a phone; desktop is always across. */
  phoneDirection: { type: String as PropType<WebDirection>, required: true },
  /** The tapped box, when looking at its routes. */
  selectedId: { type: String as PropType<string | null>, default: null },
  /** Choosing their own path: the boxes chosen so far, move by move. */
  choosing: { type: Boolean, default: false },
  chosen: { type: Array as PropType<string[]>, default: () => [] },
  chosenDone: { type: Boolean, default: false },
  chooseHint: { type: String, default: '' },
  canStop: { type: Boolean, default: false },
  canBack: { type: Boolean, default: false },
  /** Done is saving the chosen path (openspec paths-unlock). */
  saving: { type: Boolean, default: false },
  /** Why saving it failed. */
  error: { type: String, default: '' },
  /**
   * The unlocked tree's routes in groups and family areas (openspec paths-grouped-web), each
   * area with its own web; `paths` is then every area's routes together. None draws one web.
   */
  groups: { type: Array as PropType<PathAreaGroupView[] | null>, default: null }
});

const emit = defineEmits<{
  tap: [nodeId: string];
  paneClick: [];
  setDirection: [direction: WebDirection];
  seeRoutes: [];
  back: [];
  restart: [];
  done: [];
  toggleArea: [key: string];
}>();

const { t } = useI18n();
const flowId = useId();
const {
  fitBounds,
  fitView,
  setCenter,
  setViewport,
  updateNodeInternals,
  viewport,
  dimensions,
  zoomIn,
  zoomOut
} = useVueFlow(flowId);

const isPhone = useMediaQuery('(max-width: 767px)');
const reducedMotion = useMediaQuery('(prefers-reduced-motion: reduce)');
const duration = computed(() => (reducedMotion.value ? 0 : 200));
const direction = computed<WebDirection>(() => (isPhone.value ? props.phoneDirection : 'across'));

const layout = computed(() => buildPathWebLayout(props.paths, props.userPay, direction.value));
// grouped, each area's web sits in its place on one canvas (openspec paths-grouped-web)
const grouped = computed(() =>
  props.groups?.length ? buildGroupedWebLayout(props.groups, props.userPay, direction.value) : null
);
const placedAreas = computed(() => grouped.value?.flatMap((group) => group.areas) ?? []);
const ghosts = computed(() => buildLockedWebPlaceholders(layout.value, props.moreRoutes));

const handles = computed(() =>
  direction.value === 'across'
    ? { target: Position.Left, source: Position.Right }
    : { target: Position.Top, source: Position.Bottom }
);

type Graph = { nodeIds: Set<string>; edgeIds: Set<string> };

// what's lit: the chosen path and the boxes it may go to next, or every route through a tapped box
const litIn = (paths: readonly CareerPathView[]): Graph => {
  if (props.choosing) {
    const graph = chosenGraph(paths, props.chosen);
    graph.nodeIds.add(YOU_NOW_ID);
    return graph;
  }
  return highlightedGraphForNode(paths, props.selectedId);
};
const allowedIn = (paths: readonly CareerPathView[]): Set<string> =>
  new Set(props.choosing && !props.chosenDone ? allowedNextNodeIds(paths, props.chosen) : []);
const lit = computed(() => litIn(props.paths));
const allowed = computed(() => allowedIn(props.paths));
// grouped, each area lights its own routes: a box tapped in one lights in every area it's drawn in
const areaLit = computed(
  () =>
    new Map(
      props.choosing
        ? placedAreas.value.map((placed) => [placed.area.key, litIn(placed.area.paths)])
        : groupedHighlight(
            placedAreas.value.map((placed) => placed.area),
            props.selectedId
          )
    )
);
const areaAllowed = computed(
  () => new Map(placedAreas.value.map((placed) => [placed.area.key, allowedIn(placed.area.paths)]))
);
const highlighting = computed(
  () =>
    props.choosing ||
    (grouped.value
      ? [...areaLit.value.values()].some((graph) => graph.nodeIds.size > 0)
      : lit.value.nodeIds.size > 0)
);

const money = (value: number): string => formatMoney(value, 100, props.currency);

type Box = { x: number; y: number; width: number; height: number };
const centreOf = (node: Box): { x: number; y: number } => ({
  x: node.x + node.width / 2,
  y: node.y + node.height / 2
});

const jobRing = (id: string, on: Graph, next: Set<string>): string => {
  if (props.choosing) {
    if (props.chosen.includes(id) && on.nodeIds.has(id)) {
      return 'ring-4 ring-primary-600';
    }
    if (next.has(id)) {
      return 'ring-4 ring-warning-400';
    }
    return '';
  }
  return props.selectedId === id ? 'ring-2 ring-primary-700 ring-offset-2' : '';
};

const needsLicence = (node: WebJobNode): boolean => Boolean(node.step.hardRequirements?.length);

const jobLabel = (node: WebJobNode): string => {
  const pay = node.step.typicalPay;
  const gain = formatGain(pay, props.userPay, props.currency, t);
  const label = t('account.paths.web.node-label', {
    n: node.move,
    title: node.step.title,
    group: node.step.groupTitle,
    pay:
      pay === null
        ? t('account.paths.web.node-no-pay')
        : [money(pay), gain].filter(Boolean).join(' ')
  });
  return needsLicence(node) ? `${label}. ${t('account.paths.web.licence')}` : label;
};

const common = { draggable: false, selectable: false, connectable: false, focusable: false };

const youNodeOf = (id: string, you: WebYouNode): Node => ({
  ...common,
  id,
  type: 'you',
  position: { x: you.x, y: you.y },
  data: {
    ...handles.value,
    width: you.width,
    height: you.height,
    box: you,
    ring: props.choosing && props.chosen.length === 0 ? 'ring-4 ring-primary-600' : '',
    // what a tap does: clears a highlight, or while choosing starts the path again
    label: props.choosing
      ? t('account.paths.web.you-label-choosing', { job: props.userJobTitle })
      : props.userPay === null
        ? t('account.paths.web.you-label-no-pay', { job: props.userJobTitle })
        : t('account.paths.web.you-label', {
            job: props.userJobTitle,
            pay: money(props.userPay)
          })
  }
});

const jobNodeOf = (id: string, node: WebJobNode, on: Graph, next: Set<string>, area = ''): Node => {
  const gain = formatGain(node.step.typicalPay, props.userPay, props.currency, t);
  const up =
    node.step.typicalPay !== null &&
    props.userPay !== null &&
    node.step.typicalPay - props.userPay >= SAME_PAY;
  return {
    ...common,
    id,
    type: 'job',
    position: { x: node.x, y: node.y },
    data: {
      ...handles.value,
      node,
      area,
      box: node,
      gain,
      gainClass: up
        ? node.shade >= 3
          ? 'text-positive-200'
          : 'text-positive-700'
        : PATH_SHADES[node.shade]!.muted,
      ring: jobRing(node.id, on, next),
      dim: highlighting.value && !on.nodeIds.has(node.id) && !next.has(node.id),
      pressed: props.choosing ? undefined : props.selectedId === node.id,
      licence: needsLicence(node),
      label: jobLabel(node)
    }
  };
};

// a web's headings, "You now" and boxes in reading order (column by column, top to bottom), so Tab
// follows what's drawn; grouped, each id carries its area's key, as one job can be in two areas
const webNodesOf = (
  web: PathWebLayout,
  on: Graph,
  next: Set<string>,
  labels: PathWebLayout['labels'],
  area = ''
): Node[] => {
  const prefix = area ? `${area}|` : '';
  const ordered = [...web.jobs].sort((a, b) => a.move - b.move || a.y - b.y || a.x - b.x);
  return [
    ...labels.map((label) => ({
      ...common,
      id: `${prefix}label-${label.move}`,
      type: 'label',
      position: { x: label.x, y: label.y },
      data: { move: label.move }
    })),
    youNodeOf(`${prefix}${YOU_NOW_ID}`, web.you),
    ...ordered.map((node) => jobNodeOf(`${prefix}${node.id}`, node, on, next, area))
  ];
};

const EMPTY: Graph = { nodeIds: new Set(), edgeIds: new Set() };

// grouped: each group's dashed area, then each family area's and its web, behind the boxes and
// letting a drag through to pan (only Show all takes a tap)
const groupedNodes = computed(() =>
  (grouped.value ?? []).flatMap((group) => {
    const routeCount = props.groups?.find((entry) => entry.group === group.group)?.routeCount ?? 0;
    return [
      {
        ...common,
        id: `group:${group.group}`,
        type: 'group-area',
        position: { x: group.x, y: group.y },
        zIndex: -2,
        style: { pointerEvents: 'none' as const },
        data: {
          width: group.width,
          height: group.height,
          group: group.group,
          palette: GROUP_AREA_PALETTES[group.group],
          title: t(`account.paths.groups.name.${group.group}`),
          count: t('account.paths.groups.count', { count: routeCount }, routeCount)
        }
      },
      ...group.areas.flatMap((placed) => {
        const area: PathAreaView = placed.area;
        return [
          {
            ...common,
            id: `area:${area.key}`,
            type: 'family-area',
            position: { x: placed.x, y: placed.y },
            zIndex: -1,
            style: { pointerEvents: 'none' as const },
            data: {
              width: placed.width,
              height: placed.height,
              area,
              fit: t(`account.paths.groups.fit.${area.group}`),
              fitClass: GROUP_AREA_PALETTES[area.group].titleClass,
              // the area's name and Show all, brought into view when Tab reaches the button
              headerBox: {
                x: placed.x,
                y: placed.y,
                width: Math.min(placed.width, GROUPED_WEB_SPACING.areaMinWidth),
                height: GROUPED_WEB_SPACING.areaHeader
              }
            }
          },
          ...webNodesOf(
            placed.layout,
            areaLit.value.get(area.key) ?? EMPTY,
            areaAllowed.value.get(area.key) ?? new Set(),
            placed.layout.labels,
            area.key
          )
        ];
      })
    ];
  })
);

const flowNodes = computed(() => {
  if (grouped.value) {
    return groupedNodes.value;
  }
  return [
    ...webNodesOf(layout.value, lit.value, allowed.value, [
      ...layout.value.labels,
      ...ghosts.value.labels
    ]),
    ...ghosts.value.nodes.map((node) => ({
      ...common,
      id: node.id,
      type: 'ghost',
      position: { x: node.x, y: node.y },
      data: { ...handles.value, width: node.width, height: node.height, dim: highlighting.value }
    }))
  ];
});

const edgeStyle = (
  edge: WebEdge,
  on: Graph = lit.value,
  nextIds: Set<string> = allowed.value
): Record<string, string | number> => {
  if (edge.kind === 'ghost') {
    return {
      stroke: 'var(--color-slate-300)',
      strokeWidth: 2,
      strokeDasharray: '4 4',
      opacity: highlighting.value ? 0.3 : 0.8
    };
  }
  const lineOn = on.edgeIds.has(edge.id);
  // while choosing, the lines to the amber next jobs stay clear, so a close move reads as one
  const next = edge.source === (props.chosen.at(-1) ?? YOU_NOW_ID) && nextIds.has(edge.target);
  return {
    stroke: lineOn ? 'var(--color-primary-600)' : 'var(--color-slate-400)',
    strokeWidth: lineOn ? 3 : 2,
    strokeDasharray: edge.kind === 'dashed' ? '6 4' : 'none',
    opacity: highlighting.value && !lineOn && !next ? 0.25 : 1
  };
};

const edgeOf = (edge: WebEdge, style: Record<string, string | number>, area = ''): Edge => {
  const prefix = area ? `${area}|` : '';
  return {
    id: `${prefix}${edge.id}`,
    source: `${prefix}${edge.source}`,
    target: `${prefix}${edge.target}`,
    type: 'default',
    selectable: false,
    focusable: false,
    style
  };
};

const flowEdges = computed(() =>
  grouped.value
    ? placedAreas.value.flatMap((placed) =>
        placed.layout.edges.map((edge) =>
          edgeOf(
            edge,
            edgeStyle(
              edge,
              areaLit.value.get(placed.area.key) ?? EMPTY,
              areaAllowed.value.get(placed.area.key) ?? new Set()
            ),
            placed.area.key
          )
        )
      )
    : [...layout.value.edges, ...ghosts.value.edges].map((edge) => edgeOf(edge, edgeStyle(edge)))
);

// Opens fitted to the whole web; on a phone never below 60%, centred on "You now" and move 1, as
// fitting a row of up to five boxes into a phone would leave the words too small to read
const PHONE_MIN_ZOOM = 0.6;
// grouped, a wide screen doesn't go below 45% either: a group three family areas wide would fit
// at a size too small to read, so it shows the group's first area instead
const DESKTOP_MIN_GROUPED_ZOOM = 0.45;
const centreOnStart = async (you: Box, ms: number): Promise<void> => {
  const g = WEB_GEOMETRY[direction.value];
  const centre =
    direction.value === 'down'
      ? { x: you.x + you.width / 2, y: you.y + (you.height + 68 + g.job.h) / 2 }
      : { x: you.x + (you.width + 70 + g.job.w) / 2, y: you.y + you.height / 2 };
  await setCenter(centre.x, centre.y, { zoom: PHONE_MIN_ZOOM, duration: ms });
};

// a group fitted to the web: its first area if the whole group would be too small to read, and if
// even the area would be (a phone, or a tall area with Show all on), that area's top left corner
// at the smallest readable zoom, so its name and Show all are in view with its first boxes below
// the zoom fitBounds would pick for a box, as Vue Flow works it out (the web's size over the box's
// plus the padding), so a jump moves once instead of fitting the group and then its first area;
// null before the web is measured
const FIT_PADDING = 0.08;
const fitZoomFor = (rect: Rect): number | null => {
  const { width, height } = dimensions.value;
  if (!width || !height) {
    return null;
  }
  const scale = 1 + FIT_PADDING;
  return Math.min(width / (rect.width * scale), height / (rect.height * scale));
};

const showGroup = async (index: number, ms: number): Promise<void> => {
  const group = grouped.value?.[index];
  const first = group?.areas[0];
  if (!group || !first) {
    return;
  }
  const min = isPhone.value ? PHONE_MIN_ZOOM : DESKTOP_MIN_GROUPED_ZOOM;
  const target = ([group, first] as Rect[]).find((rect) => (fitZoomFor(rect) ?? min) >= min);
  if (target) {
    await fitBounds(target, { padding: FIT_PADDING, duration: ms });
    if (viewport.value.zoom >= min) {
      return;
    }
  }
  const margin = WEB_FOCUS_MARGIN.side;
  await setViewport(
    { x: margin - first.x * min, y: margin - first.y * min, zoom: min },
    { duration: ms }
  );
};

const openFitted = async (): Promise<void> => {
  if (grouped.value) {
    // opens on the first group: Most suited, or the first with routes
    await showGroup(0, 0);
    return;
  }
  await fitView({ padding: 0.08, duration: 0 });
  if (!isPhone.value || viewport.value.zoom >= PHONE_MIN_ZOOM) {
    return;
  }
  await centreOnStart(layout.value.you, 0);
};

/** The groups' jump buttons above the web bring a group into view. */
const jumpToGroup = (group: PathAreaGroupView['group']): void => {
  const index = grouped.value?.findIndex((entry) => entry.group === group) ?? -1;
  if (index >= 0) {
    void showGroup(index, duration.value);
  }
};
defineExpose({ jumpToGroup });

// The pane can be ready before Vue Flow has measured the boxes, and a fit then finds nothing to
// fit: the web stayed at full size with its far boxes past the edge (about 1 load in 12 with the
// machine busy). Fit again once every box is measured, the first time only: later boxes (a path
// being chosen) mustn't move the web under a tap.
let fittedMeasured = false;
const fitOnceMeasured = (): void => {
  if (fittedMeasured) {
    return;
  }
  fittedMeasured = true;
  void openFitted();
};

// Tab to a box that isn't wholly in view (cut off by an edge or under the zoom buttons): bring it
// to the middle at the same zoom. Only for the keyboard: a tap focuses the box too, and panning
// then would slide the web away under the next tap (a box that was in view moves out of it)
const panTo = (box: Box, event: FocusEvent): void => {
  if (!(event.target instanceof HTMLElement) || !event.target.matches(':focus-visible')) {
    return;
  }
  if (!boxInView(box, viewport.value, dimensions.value)) {
    const centre = centreOf(box);
    void setCenter(centre.x, centre.y, { zoom: viewport.value.zoom, duration: duration.value });
  }
};

const refit = async (): Promise<void> => {
  await nextTick();
  updateNodeInternals();
  await nextTick();
  await openFitted();
};

watch(direction, refit);
// other routes drawn (a filter, Show all, Back to the 25): fit the new web. Grouped, only a change
// to the areas or their counts (a filter) refits: Show all in one area keeps the web where it is,
// and its new boxes are measured in place
watch(
  () =>
    props.groups?.length
      ? props.groups
          .map((group) => group.areas.map((area) => `${area.key}:${area.total}`).join(','))
          .join('|')
      : props.paths.map((path) => path.steps.map((step) => step.soc).join('>')).join('|'),
  refit
);
watch(
  () => (props.groups?.length ? props.paths.length : 0),
  async () => {
    await nextTick();
    updateNodeInternals();
  }
);

// ---- full screen
const root = ref<HTMLElement | null>(null);
const isFull = ref(false);
let pushedHistory = false;

// the re-fit waits a frame for the new size; leaving the page cancels it
let refitFrame = 0;
const refitAfterResize = async (): Promise<void> => {
  await nextTick();
  cancelAnimationFrame(refitFrame);
  refitFrame = requestAnimationFrame(() => {
    void openFitted();
  });
};

const focusFullButton = async (): Promise<void> => {
  await nextTick();
  root.value?.querySelector<HTMLElement>('[data-testid="web-full"]')?.focus();
};

const onPopState = (): void => {
  if (isFull.value) {
    exitFull(true);
  }
};

const enterFull = (): void => {
  isFull.value = true;
  document.body.style.overflow = 'hidden';
  // the phone's back gesture leaves full screen: a history entry for the same page, keeping the
  // router's own state so it sees no navigation
  history.pushState({ ...history.state, pathsWebFull: true }, '');
  pushedHistory = true;
  window.addEventListener('popstate', onPopState);
  // on the window, not the layer: Done, Back and Start again disable themselves once used, and a
  // disabled button drops focus on the page body, where the layer would no longer hear Escape or Tab
  window.addEventListener('keydown', onKeydown);
  void focusFullButton();
  void refitAfterResize();
};

const exitFull = (fromBack = false): void => {
  isFull.value = false;
  document.body.style.overflow = '';
  window.removeEventListener('popstate', onPopState);
  window.removeEventListener('keydown', onKeydown);
  if (pushedHistory && !fromBack) {
    history.back();
  }
  pushedHistory = false;
  void focusFullButton();
  void refitAfterResize();
};

const seeRoutes = (): void => {
  exitFull();
  emit('seeRoutes');
};

// keeps Tab inside the full-screen layer, and Escape leaves it
const onKeydown = (event: KeyboardEvent): void => {
  if (!isFull.value) {
    return;
  }
  if (event.key === 'Escape') {
    event.preventDefault();
    exitFull();
    return;
  }
  if (root.value) {
    wrapFocus(event, root.value);
  }
};

onBeforeUnmount(() => {
  cancelAnimationFrame(refitFrame);
  window.removeEventListener('popstate', onPopState);
  window.removeEventListener('keydown', onKeydown);
  document.body.style.overflow = '';
});

const bar = computed<'selection' | 'choosing' | null>(() => {
  if (props.choosing) {
    return 'choosing';
  }
  // none once its routes are no longer drawn (an area back to its top 5)
  return props.selectedId && props.selectedId !== YOU_NOW_ID && selectionText.value
    ? 'selection'
    : null;
});

const selectionText = computed(() => {
  const soc = props.selectedId?.split(':')[1];
  const routes = grouped.value
    ? routesContainingJob(props.paths, props.selectedId)
    : routesThroughNode(props.paths, props.selectedId).routes;
  const job = routes[0]?.steps.find((step) => step.soc === soc)?.title;
  return job ? t('account.paths.web.selected', { count: routes.length, job }, routes.length) : '';
});

// screen readers hear what a tap did: the routes through a job, or that the highlight went
const cleared = ref(false);
watch(
  () => props.selectedId,
  (id, previous) => {
    cleared.value = !id && Boolean(previous);
  }
);
const announcement = computed(() => {
  if (props.choosing) {
    return props.chooseHint;
  }
  return selectionText.value || (cleared.value ? t('account.paths.web.cleared') : '');
});

type Control = {
  id: string;
  label: string;
  icon: Component;
  action: () => void;
  pressed?: boolean;
  class?: string;
};

const controls = computed<Control[]>(() => [
  {
    id: 'zoom-in',
    label: t('account.paths.web.zoom-in'),
    icon: PlusIcon,
    action: (): void => void zoomIn({ duration: duration.value })
  },
  {
    id: 'zoom-out',
    label: t('account.paths.web.zoom-out'),
    icon: MinusIcon,
    action: (): void => void zoomOut({ duration: duration.value })
  },
  {
    id: 'fit',
    label: t('account.paths.web.fit'),
    icon: FitIcon,
    action: (): void => void fitView({ padding: 0.08, duration: duration.value })
  },
  {
    id: 'full',
    label: isFull.value ? t('account.paths.web.exit-full') : t('account.paths.web.full'),
    icon: isFull.value ? MinimizeIcon : MaximizeIcon,
    pressed: isFull.value,
    action: (): void => (isFull.value ? exitFull() : enterFull())
  },
  // a phone's choice of down or across; desktop is always across
  {
    id: 'direction-down',
    label: `${t('account.paths.web.direction')}: ${t('account.paths.web.down')}`,
    icon: ArrowDownIcon,
    pressed: props.phoneDirection === 'down',
    class: `md:!hidden ${props.phoneDirection === 'down' ? '!bg-primary-50 !text-primary-800' : ''}`,
    action: (): void => emit('setDirection', 'down')
  },
  {
    id: 'direction-across',
    label: `${t('account.paths.web.direction')}: ${t('account.paths.web.across')}`,
    icon: ArrowRightIcon,
    pressed: props.phoneDirection === 'across',
    class: `md:!hidden ${props.phoneDirection === 'across' ? '!bg-primary-50 !text-primary-800' : ''}`,
    action: (): void => emit('setDirection', 'across')
  }
]);
</script>
