<template>
  <AccountPageShell>
    <NuxtLink
      to="/account"
      class="inline-flex items-center gap-1 text-sm font-bold text-primary-600 hover:text-primary-700"
      data-testid="paths-back">
      <ArrowLeftIcon class="w-4 h-4" />
      {{ $t('account.paths.back') }}
    </NuxtLink>
    <div class="min-w-0">
      <div class="flex flex-wrap items-center gap-3">
        <span
          class="grid text-white w-11 h-11 rounded-2xl place-items-center bg-secondary-600 shrink-0">
          <RouteIcon class="w-6 h-6" aria-hidden="true" />
        </span>
        <h1 class="text-3xl font-black tracking-tight text-slate-900">
          {{ $t('account.paths.title') }}
        </h1>
      </div>
      <p v-if="intro" class="max-w-2xl mt-3 text-slate-600" data-testid="paths-intro">
        {{ intro }}
      </p>
    </div>

    <div v-if="failed" class="space-y-2" data-testid="paths-error">
      <p class="text-sm font-semibold text-red-600">{{ $t('account.paths.load-error') }}</p>
      <button
        type="button"
        class="text-sm font-bold underline text-primary-700 hover:text-primary-800"
        data-testid="paths-retry"
        @click="load">
        {{ $t('account.paths.retry') }}
      </button>
    </div>
    <AmILoader v-else-if="!data || retrying" />
    <div
      v-else-if="data.status === 'missing_job_group' || data.status === 'coming_soon'"
      class="p-6 bg-white shadow-sm rounded-3xl"
      :data-testid="`paths-${data.status}`">
      <p class="text-sm text-slate-600">{{ $t(missing.body) }}</p>
      <NuxtLink
        :to="missing.to"
        class="inline-flex items-center gap-2 px-4 py-2 mt-3 text-sm font-bold text-white rounded-lg bg-primary-600 hover:bg-primary-700"
        data-testid="paths-missing-link">
        {{ $t(missing.link) }}
      </NuxtLink>
    </div>
    <!-- honest about why, with no tree and no locked panel (6b decisions) -->
    <section
      v-else-if="data.status === 'no_links'"
      class="p-6 bg-white shadow-sm rounded-3xl"
      data-testid="paths-none">
      <span class="grid w-10 h-10 rounded-full place-items-center bg-slate-100 text-slate-500">
        <InfoIcon class="w-5 h-5" aria-hidden="true" />
      </span>
      <p class="mt-3 font-black text-slate-900">{{ $t('account.paths.none.title') }}</p>
      <p class="max-w-xl mt-1 text-slate-600">
        {{ $t('account.paths.none.body', { job: data.jobGroupTitle }) }}
      </p>
      <NuxtLink
        to="/account/profile"
        class="inline-flex items-center gap-1.5 px-4 py-2 mt-4 text-sm font-bold text-white rounded-xl bg-primary-600 hover:bg-primary-700"
        data-testid="paths-none-link">
        <PencilIcon class="w-4 h-4" aria-hidden="true" />
        {{ $t('account.paths.none.link') }}
      </NuxtLink>
      <p class="mt-2 text-xs text-slate-500">{{ $t('account.paths.none.note') }}</p>
    </section>

    <template v-else-if="ready">
      <div class="flex flex-wrap items-center justify-between gap-3">
        <div class="flex flex-wrap items-center gap-2">
          <h2 class="text-lg font-black text-slate-900">
            {{ $t('account.paths.free-title', { count: ready.paths.length }, ready.paths.length) }}
          </h2>
          <span
            class="px-2 py-0.5 text-[10px] font-bold tracking-wider uppercase rounded-full bg-positive-100 text-positive-700">
            {{ $t('account.paths.free') }}
          </span>
        </div>
        <!-- the web first on every screen; the list stays the screen-reader view (6c) -->
        <div
          role="group"
          :aria-label="$t('account.paths.view.label')"
          class="flex p-[3px] rounded-xl bg-slate-200"
          data-testid="paths-view">
          <button
            v-for="mode in PATH_VIEW_MODES"
            :key="mode"
            type="button"
            :aria-pressed="viewMode === mode"
            class="inline-flex items-center gap-1.5 px-3.5 text-sm font-extrabold min-h-10 rounded-[9px]"
            :class="
              viewMode === mode
                ? 'bg-white text-slate-900 shadow-sm'
                : 'text-slate-600 hover:text-slate-900'
            "
            :data-testid="`paths-view-${mode}`"
            @click="setViewMode(mode)">
            <component
              :is="mode === 'web' ? WebIcon : ListIcon"
              class="w-4 h-4"
              aria-hidden="true" />
            {{ $t(`account.paths.view.${mode}`) }}
          </button>
        </div>
      </div>

      <template v-if="viewMode === 'web'">
        <section data-testid="paths-free">
          <ClientOnly>
            <AccountPathsPathWeb
              :paths="ready.paths"
              :user-job-title="ready.jobTitle"
              :user-pay="ready.userPay"
              :currency="ready.currency"
              :more-routes="ready.moreRoutes"
              :phone-direction="webDirection"
              :selected-id="selectedId"
              :choosing="chooser.active"
              :chosen="chooser.chosen"
              :chosen-done="chooser.done"
              :choose-hint="chooseHint"
              :can-stop="chosenView?.canStop ?? false"
              :can-back="chooser.chosen.length > 0"
              @tap="onTap"
              @pane-click="onPaneClick"
              @set-direction="setWebDirection"
              @see-routes="showSelectedRoutes"
              @back="chooseBack"
              @restart="chooseRestart"
              @done="chooseDone" />
            <template #fallback>
              <div
                class="grid border h-[65vh] min-h-[420px] max-h-[720px] place-items-center rounded-3xl border-slate-200 bg-slate-50">
                <AmILoader />
              </div>
            </template>
          </ClientOnly>
        </section>

        <AccountPathsChosenPathPanel
          v-if="chooser.active"
          :view="chosenView"
          :done="chooser.done"
          :hint="chooseHint"
          :can-back="chooser.chosen.length > 0"
          :user-job-title="ready.jobTitle"
          :user-pay="ready.userPay"
          :currency="ready.currency"
          :country="ready.country"
          @back="chooseBack"
          @restart="chooseRestart"
          @done="chooseDone"
          @clear="chooseClear" />
        <section
          v-else-if="selectedRoutes.length"
          ref="selectedSection"
          class="scroll-mt-4"
          data-testid="paths-selected">
          <div class="flex flex-wrap items-center gap-2 mb-3">
            <h2 class="flex-1 font-black text-slate-900" data-testid="paths-selected-title">
              {{ selectedTitle }}
            </h2>
            <button
              type="button"
              class="px-4 text-sm font-extrabold text-white min-h-10 rounded-xl bg-primary-600 hover:bg-primary-700"
              data-testid="paths-selected-choose"
              @click="startChoosing(true)">
              {{ $t('account.paths.selection.choose') }}
            </button>
            <button
              type="button"
              class="px-3 text-sm font-bold underline min-h-10 text-primary-700 hover:text-primary-800"
              data-testid="paths-selected-clear"
              @click="selectedId = null">
              {{ $t('account.paths.selection.clear') }}
            </button>
          </div>
          <AccountPathsPathList
            :paths="selectedRoutes"
            :user-job-title="ready.jobTitle"
            :user-pay="ready.userPay"
            :currency="ready.currency"
            :country="ready.country"
            :show-key="false" />
        </section>
        <div
          v-else
          class="flex flex-wrap items-center gap-3 p-4 bg-white shadow-sm rounded-3xl md:px-5"
          data-testid="paths-choose-start">
          <p class="flex-1 text-sm text-slate-600 min-w-48">
            {{ $t('account.paths.choose.start-body') }}
          </p>
          <button
            type="button"
            class="px-4 text-sm font-extrabold text-white min-h-10 rounded-xl bg-primary-600 hover:bg-primary-700"
            data-testid="paths-choose-start-button"
            @click="startChoosing(false)">
            {{ $t('account.paths.choose.start') }}
          </button>
        </div>
        <AccountPathsLockedPanel
          :more-routes="ready.moreRoutes"
          :more-end-jobs="ready.moreEndJobs"
          :currency="ready.currency"
          compact />
      </template>
      <template v-else>
        <section data-testid="paths-free">
          <AccountPathsPathList
            :paths="ready.paths"
            :user-job-title="ready.jobTitle"
            :user-pay="ready.userPay"
            :currency="ready.currency"
            :country="ready.country" />
        </section>
        <AccountPathsLockedPanel
          :more-routes="ready.moreRoutes"
          :more-end-jobs="ready.moreEndJobs"
          :currency="ready.currency" />
      </template>
      <p class="text-xs text-slate-500" data-testid="paths-source">
        {{ $t(`account.paths.source-${ready.country}`) }}
      </p>
    </template>
  </AccountPageShell>
</template>

<script setup lang="ts">
// Define Your Path (openspec define-your-path, Phase 6b): the five strongest career paths from the
// saved job, worked out at import, with official typical pay where they work, then the locked
// count. For the signed-in user only; nothing personal goes in the title or any analytics event.
import {
  ArrowLeft as ArrowLeftIcon,
  Info as InfoIcon,
  List as ListIcon,
  Pencil as PencilIcon,
  Route as RouteIcon,
  Network as WebIcon
} from 'lucide-vue-next';
import {
  allowedNextNodeIds,
  buildChosenPathView,
  canStopChosenPath,
  routesThroughNode,
  sharedPrefixForNode,
  YOU_NOW_ID
} from '~/helpers/pathsView';
import { PATH_VIEW_MODES } from '~/composables/useCareerPaths';

definePageMeta({ middleware: ['consumer-enabled', 'consumer'] });
const { t } = useI18n();
useSeoMeta({ title: () => t('account.paths.meta.title'), robots: 'noindex, nofollow' });

const {
  careerPaths: data,
  loadCareerPaths,
  viewMode,
  setViewMode,
  webDirection,
  setWebDirection
} = useCareerPaths();
const failed = ref(false);
// a retry after a failed read shows the loader, not the paths from an earlier visit
const retrying = ref(false);

const load = async (): Promise<void> => {
  retrying.value = failed.value;
  failed.value = false;
  try {
    await loadCareerPaths(true);
  } catch {
    failed.value = true;
  } finally {
    retrying.value = false;
  }
};

onMounted(() => {
  void load();
});

// a profile or salary change clears it: read it again (not after signing out)
const user = useCurrentUser();
watch(data, (value, previous) => {
  if (value === null && previous && user.value) {
    void load();
  }
});

const ready = computed(() => (data.value?.status === 'ready' ? data.value : null));

const missing = computed(() =>
  data.value?.status === 'coming_soon'
    ? {
        body: 'account.paths.coming-soon.body',
        link: 'account.paths.coming-soon.link',
        to: '/account'
      }
    : {
        body: 'account.paths.missing.body',
        link: 'account.paths.missing.link',
        to: '/account/settings#profile'
      }
);

const intro = computed(() => {
  const value = ready.value;
  if (!value) {
    return '';
  }
  return value.workAreaName
    ? t('account.paths.intro', { job: value.jobTitle, area: value.workAreaName })
    : t('account.paths.intro-no-area', { job: value.jobTitle });
});
// ---- 6c (openspec paths-web): the web's tapped job and choosing your own path, for this visit
const selectedId = ref<string | null>(null);
const chooser = reactive({ active: false, chosen: [] as string[], done: false });
const selectedSection = ref<HTMLElement | null>(null);

const freePaths = computed(() => ready.value?.paths ?? []);
const selectedRoutes = computed(() => routesThroughNode(freePaths.value, selectedId.value).routes);
const selectedTitle = computed(() => {
  const parts = selectedId.value?.split(':');
  const move = Number(parts?.[0]);
  const job = selectedRoutes.value[0]?.steps[move - 1]?.title ?? '';
  const count = selectedRoutes.value.length;
  return t('account.paths.web.selected', { count, job }, count);
});

const chosenView = computed(() =>
  buildChosenPathView(freePaths.value, chooser.chosen, ready.value?.userPay ?? null)
);

const chooseHint = computed(() => {
  if (chooser.done) {
    return t('account.paths.choose.hint-done');
  }
  if (!chooser.chosen.length) {
    return t('account.paths.choose.hint-first');
  }
  const view = chosenView.value;
  if (view?.canStop) {
    return t(view.hasNext ? 'account.paths.choose.hint-next' : 'account.paths.choose.hint-end');
  }
  return t('account.paths.choose.hint-next-only');
});

// new paths (a profile change) start clean
watch(freePaths, () => {
  selectedId.value = null;
  chooseClear();
});

const startChoosing = (fromSelected: boolean): void => {
  chooser.chosen = fromSelected ? sharedPrefixForNode(freePaths.value, selectedId.value) : [];
  chooser.done = false;
  chooser.active = true;
  selectedId.value = null;
};

const chooseBack = (): void => {
  chooser.chosen = chooser.chosen.slice(0, -1);
  chooser.done = false;
};

const chooseRestart = (): void => {
  chooser.chosen = [];
  chooser.done = false;
};

const chooseDone = (): void => {
  if (canStopChosenPath(freePaths.value, chooser.chosen)) {
    chooser.done = true;
  }
};

function chooseClear(): void {
  chooser.active = false;
  chooser.chosen = [];
  chooser.done = false;
}

// a tap in the web: while choosing, follow the lines (the last chosen job steps back, You now
// starts again); otherwise show the routes through the job, and You now clears them
const onTap = (nodeId: string): void => {
  if (!chooser.active) {
    selectedId.value = nodeId === YOU_NOW_ID ? null : nodeId;
    return;
  }
  // once Done, only stepping back or starting again changes it (the amber rings are gone)
  if (nodeId === YOU_NOW_ID) {
    chooser.chosen = [];
    chooser.done = false;
  } else if (nodeId === chooser.chosen.at(-1)) {
    chooser.chosen = chooser.chosen.slice(0, -1);
    chooser.done = false;
  } else if (
    !chooser.done &&
    allowedNextNodeIds(freePaths.value, chooser.chosen).includes(nodeId)
  ) {
    chooser.chosen = [...chooser.chosen, nodeId];
  }
};

const onPaneClick = (): void => {
  if (!chooser.active) {
    selectedId.value = null;
  }
};

// "See the routes" in full screen: back on the page at the routes under the web
const reducedMotion = useMediaQuery('(prefers-reduced-motion: reduce)');
const showSelectedRoutes = async (): Promise<void> => {
  await nextTick();
  selectedSection.value?.scrollIntoView({
    behavior: reducedMotion.value ? 'auto' : 'smooth',
    block: 'start'
  });
};
</script>
