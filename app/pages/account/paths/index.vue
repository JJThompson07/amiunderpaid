<template>
  <AccountPageShell>
    <div class="min-w-0">
      <div class="flex flex-wrap items-center gap-3">
        <span
          class="grid text-white w-11 h-11 rounded-2xl place-items-center bg-secondary-600 shrink-0">
          <RouteIcon class="w-6 h-6" aria-hidden="true" />
        </span>
        <h1 class="text-3xl font-black tracking-tight text-slate-900">
          {{ $t('account.paths.title') }}
        </h1>
        <span
          v-if="unlocked"
          class="px-2.5 py-1 text-xs font-extrabold rounded-full bg-positive-100 text-positive-700"
          data-testid="paths-unlocked">
          {{ $t('account.paths.unlocked') }}
        </span>
      </div>
      <p v-if="intro" class="max-w-2xl mt-3 text-slate-600" data-testid="paths-intro">
        {{ intro }}
      </p>
      <p
        v-if="unlocked?.freeFromTree"
        class="max-w-2xl mt-1 text-sm text-slate-500"
        data-testid="paths-free-from-tree">
        {{ $t('account.paths.free-from-tree') }}
      </p>
    </div>
    <p
      v-if="toppedUp && ready && !unlocked"
      class="flex items-center gap-3 p-3 text-sm font-bold border rounded-xl bg-positive-50 border-positive-100 text-positive-700"
      data-testid="paths-topped-up">
      <CheckIcon class="w-5 h-5 shrink-0" aria-hidden="true" />
      {{ $t('account.paths.topped-up', { count: toppedUp }) }}
    </p>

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
      <!-- unlocked (openspec paths-unlock): the saved path first, pinned whatever the filters say,
           then the filters (board 3) -->
      <AccountPathsDiveNotice v-if="unlocked" />
      <AccountPathsChosenPathPanel
        v-if="savedChosen && !chooser.active"
        :saved="savedChosen"
        :hidden-lines="hiddenLines"
        unlocked
        :saving="saving"
        :error="errorFromList ? '' : chooseError"
        :user-job-title="ready.jobTitle"
        :user-pay="ready.userPay"
        :currency="ready.currency"
        :country="ready.country"
        :gaps="gapsContext"
        :report-to="reportTo"
        :previous="previousChosenPath"
        :kept-full="keptFull"
        :keeping="keeping"
        :dives="unlocked?.dives ?? null"
        @change="chooseAnother"
        @clear="clearSaved"
        @turn-off="turnOffFilter"
        @keep="keepPrevious"
        @dismiss="dismissPreviousChosenPath" />
      <AccountPathsPathFilters
        v-if="unlocked && filtered && previews"
        :filters="filters"
        :previews="previews"
        :routes="filtered.routes.length"
        :end-jobs="filtered.endJobs"
        :chosen-hidden="hiddenLines.length > 0"
        @change="setFilters"
        @clear="clearFilters" />

      <!-- the paths themselves in one titled section (openspec account-navigation), with the job
           tapped or the path being chosen beside the web on a wide screen -->
      <section
        class="p-4 space-y-4 bg-white border shadow-sm md:p-6 rounded-3xl border-slate-200"
        data-testid="paths-explorer">
        <div class="flex flex-wrap items-center justify-between gap-3">
          <div class="flex flex-wrap items-center gap-2">
            <h2 v-if="unlocked" class="text-lg font-black text-slate-900">
              {{ $t('account.paths.all-title') }}
            </h2>
            <template v-else>
              <h2 class="text-lg font-black text-slate-900">
                {{
                  $t('account.paths.free-title', { count: ready.paths.length }, ready.paths.length)
                }}
              </h2>
              <span
                class="px-2 py-0.5 text-[10px] font-bold tracking-wider uppercase rounded-full bg-positive-100 text-positive-700">
                {{ $t('account.paths.free') }}
              </span>
            </template>
          </div>
          <!-- the web first on every screen; the list stays the screen-reader view (6c) -->
          <div
            role="group"
            :aria-label="$t('account.paths.view.label')"
            class="flex max-w-full p-[3px] rounded-xl bg-slate-200"
            data-testid="paths-view">
            <button
              v-for="mode in PATH_VIEW_MODES"
              :key="mode"
              type="button"
              :aria-pressed="viewMode === mode"
              class="inline-flex items-center min-w-0 gap-1.5 px-3.5 text-sm font-extrabold text-left min-h-10 rounded-[9px] wrap-anywhere"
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

        <!-- no route passes: undo the last change or clear them all (board 4) -->
        <section
          v-if="unlocked && filtered && !filtered.routes.length"
          class="p-4 bg-white border border-dashed rounded-3xl border-slate-400"
          data-testid="paths-filters-none">
          <p class="text-sm text-slate-700">{{ $t('account.paths.filters.none') }}</p>
          <div class="flex flex-wrap gap-2 mt-3">
            <button
              v-if="undoLabel"
              type="button"
              class="px-4 text-sm font-bold bg-white border min-h-11 rounded-xl border-slate-300 text-slate-900 hover:bg-slate-50"
              data-testid="paths-filters-undo"
              @click="undoFilters">
              {{ $t('account.paths.filters.undo', { filter: undoLabel }) }}
            </button>
            <button
              type="button"
              class="px-4 text-sm font-bold bg-white border min-h-11 rounded-xl border-slate-300 text-slate-900 hover:bg-slate-50"
              data-testid="paths-filters-none-clear"
              @click="clearFilters">
              {{ $t('account.paths.filters.clear') }}
            </button>
          </div>
        </section>

        <!-- the groups (openspec paths-grouped-web): jump to one, in the web or the list -->
        <nav
          v-if="isGrouped && areaGroups.length"
          :aria-label="$t('account.paths.groups.nav-label')"
          class="flex flex-wrap items-center gap-2"
          data-testid="paths-groups-nav">
          <button
            v-for="group in areaGroups"
            :key="group.group"
            type="button"
            class="inline-flex items-center gap-2 px-3.5 text-sm font-extrabold bg-white border rounded-full min-h-11 border-slate-300 text-slate-900 hover:bg-slate-50"
            :data-testid="`paths-groups-jump-${group.group}`"
            @click="jumpToGroup(group.group)">
            <span
              class="w-3 h-3 border-2 border-dashed rounded-full"
              :class="GROUP_AREA_PALETTES[group.group].boxClass"
              aria-hidden="true" />
            {{ $t(`account.paths.groups.name.${group.group}`) }}
            <span class="font-bold text-slate-500">{{ group.routeCount }}</span>
          </button>
          <p v-if="hiddenAreas" class="text-sm text-slate-600" data-testid="paths-groups-hidden">
            {{ $t('account.paths.groups.hidden', { count: hiddenAreas }, hiddenAreas) }}
          </p>
        </nav>

        <template v-if="viewMode === 'web'">
          <!-- the strongest 25 that pass the filters first, or all of them (board 8, case 4) -->
          <div
            v-if="web && web.total && !isGrouped"
            class="flex flex-wrap items-center gap-3 p-3 border rounded-2xl border-slate-200 bg-slate-50 md:px-4"
            data-testid="paths-web-count">
            <p class="flex-1 text-sm min-w-48">
              <b>{{
                showAll || !web.capped
                  ? $t('account.paths.web.showing-all', { total: web.total })
                  : $t('account.paths.web.showing', {
                      shown: PATH_WEB_FALLBACK_ROUTES,
                      total: web.total
                    })
              }}</b>
              <span class="text-slate-600">
                ·
                {{
                  showAll
                    ? $t('account.paths.web.zoom-hint')
                    : $t('account.paths.web.filters-choose')
                }}
              </span>
            </p>
            <button
              v-if="web.capped"
              type="button"
              class="px-4 text-sm font-extrabold bg-white border min-h-11 rounded-xl border-slate-300 text-primary-700 hover:bg-slate-50"
              data-testid="paths-web-show-all"
              @click="showAll = !showAll">
              {{
                showAll
                  ? $t('account.paths.web.top', { count: PATH_WEB_FALLBACK_ROUTES })
                  : $t('account.paths.web.show-all', { total: web.total })
              }}
            </button>
          </div>
          <div
            :class="
              besideWeb
                ? 'grid items-start gap-5 xl:grid-cols-[minmax(0,1.35fr)_minmax(0,1fr)]'
                : 'space-y-4'
            "
            data-testid="paths-web-area">
            <section v-if="webPaths.length" class="min-w-0" data-testid="paths-free">
              <ClientOnly>
                <AccountPathsPathWeb
                  ref="pathWeb"
                  :paths="webPaths"
                  :groups="isGrouped ? webAreaGroups : null"
                  :user-job-title="ready.jobTitle"
                  :user-pay="ready.userPay"
                  :currency="ready.currency"
                  :more-routes="unlocked ? 0 : ready.moreRoutes"
                  :phone-direction="webDirection"
                  :selected-id="selectedId"
                  :choosing="chooser.active"
                  :chosen="chooser.chosen"
                  :chosen-done="chooser.done"
                  :choose-hint="chooseHint"
                  :can-stop="chosenView?.canStop ?? false"
                  :can-back="chooser.chosen.length > 0"
                  :saving="saving"
                  :error="chooseError"
                  @tap="onTap"
                  @pane-click="onPaneClick"
                  @set-direction="setWebDirection"
                  @see-routes="showSelectedRoutes"
                  @back="chooseBack"
                  @restart="chooseRestart"
                  @done="chooseDone"
                  @toggle-area="toggleArea" />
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
              :unlocked="Boolean(unlocked)"
              :saving="saving"
              :error="chooseError"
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
              class="min-w-0 p-4 border scroll-mt-4 rounded-2xl border-slate-200 bg-slate-50/60"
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
                :show-key="false"
                :gaps="gapsContext"
                :keep-going="Boolean(unlocked)"
                :dives="unlocked?.dives ?? null"
                :area-labels="isGrouped ? selectedAreaLabels : null" />
            </section>
            <div
              v-else-if="!savedChosen && webPaths.length"
              class="flex flex-wrap items-center gap-3 p-4 border rounded-2xl border-slate-200 bg-slate-50/60"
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
            <p
              v-else-if="webPaths.length"
              class="hidden p-4 text-sm border border-dashed xl:block rounded-2xl border-slate-300 text-slate-600"
              data-testid="paths-side-hint">
              {{ $t('account.paths.web.side-hint') }}
            </p>
          </div>
          <AccountPathsLockedPanel v-if="!unlocked" v-bind="lockedProps" compact @unlock="unlock" />
        </template>
        <template v-else>
          <p
            v-if="chooseError && errorFromList"
            class="text-sm font-semibold text-red-600"
            data-testid="paths-list-error">
            {{ chooseError }}
          </p>
          <section v-if="listPaths.length" data-testid="paths-free">
            <AccountPathsPathList
              :paths="listPaths"
              :user-job-title="ready.jobTitle"
              :user-pay="ready.userPay"
              :currency="ready.currency"
              :country="ready.country"
              :more-count="listMore"
              :groups="isGrouped ? listAreaGroups : null"
              :choosable="Boolean(unlocked)"
              :chosen-key="chosenKey"
              :saving-key="savingKey"
              :gaps="gapsContext"
              :keep-going="Boolean(unlocked)"
              :dives="unlocked?.dives ?? null"
              @more="listCount += PATH_LIST_PAGE_SIZE"
              @toggle-area="toggleArea"
              @choose="
                (path) =>
                  saveChosen(
                    path.steps.map((step) => step.soc),
                    true
                  )
              " />
          </section>
          <AccountPathsLockedPanel v-if="!unlocked" v-bind="lockedProps" @unlock="unlock" />
        </template>
      </section>
      <p class="text-xs text-slate-500" data-testid="paths-source">
        {{ $t(`account.paths.source-${ready.country}`) }}
      </p>
      <!-- compare two paths (openspec paths-compare): over the page, which stays as it was -->
      <ClientOnly>
        <AccountPathsPathComparePanel v-if="unlocked" :data="unlocked" />
      </ClientOnly>
    </template>
  </AccountPageShell>
</template>

<script setup lang="ts">
// Define Your Path (openspec define-your-path, Phase 6b): the five strongest career paths from the
// saved job, worked out at import, with official typical pay where they work, then the locked
// count. For the signed-in user only; nothing personal goes in the title or any analytics event.
import {
  Check as CheckIcon,
  Info as InfoIcon,
  List as ListIcon,
  Pencil as PencilIcon,
  Route as RouteIcon,
  Network as WebIcon
} from 'lucide-vue-next';
import {
  allowedNextNodeIds,
  areaLabelsByPath,
  buildChosenPathView,
  canStopChosenPath,
  changedFilter,
  familyAreaPalette,
  filterLabel,
  GROUP_AREA_PALETTES,
  hiddenReasonLines,
  jobTitleOf,
  type PathAreaGroupView,
  pathKeyOf,
  routesContainingJob,
  routesThroughNode,
  selectWebRoutes,
  sharedPrefixForNode,
  socsWithoutPay,
  treePathViews,
  YOU_NOW_ID
} from '~/helpers/pathsView';
import { PATH_VIEW_MODES } from '~/composables/useCareerPaths';
import { comparePathForKey } from '~/helpers/pathCompareView';
import {
  formatFamilyName,
  groupPathRoutes,
  hiddenAreaCount,
  PATH_WEB_FALLBACK_ROUTES,
  shownAreaRoutes
} from '~~/shared/utils/pathGroups';
import {
  type CareerPathView,
  chosenPathHiddenReasons,
  DEFAULT_PATH_FILTERS,
  filterCareerPathTree,
  filterPreviewCounts,
  MAX_KEPT_PATHS,
  PATH_LIST_PAGE_SIZE,
  type PathFilterKey,
  pathLabelOf,
  type PathRatingLabel,
  routeKey,
  type StoredTreeRoute
} from '~~/shared/utils/skills';

definePageMeta({ middleware: ['consumer-enabled', 'consumer'] });
const { t } = useI18n();
useSeoMeta({ title: () => t('account.paths.meta.title'), robots: 'noindex, nofollow' });

const {
  careerPaths: data,
  loadCareerPaths,
  viewMode,
  setViewMode,
  webDirection,
  setWebDirection,
  filters,
  previousFilters,
  setFilters,
  undoFilters,
  clearFilters,
  pays,
  loadPays,
  unlockPaths,
  saveChosenPath,
  clearChosenPath,
  actionError,
  keepPath,
  previousChosenPath,
  dismissPreviousChosenPath
} = useCareerPaths();
const { loadProfile, profile } = useConsumerAccount();
const { balance, costFor, loadCredits } = useConsumerCredits();
const route = useRoute();
const router = useRouter();
const failed = ref(false);
// a retry after a failed read shows the loader, not the paths from an earlier visit
const retrying = ref(false);
// this visit's own read has answered: the paths from an earlier visit may be out of date before it
const freshLoaded = ref(false);

const load = async (): Promise<void> => {
  retrying.value = failed.value;
  failed.value = false;
  try {
    await loadCareerPaths(true);
  } catch {
    failed.value = true;
  } finally {
    retrying.value = false;
    freshLoaded.value = true;
  }
};

onMounted(() => {
  void load();
  // opened straight from a link or reloaded, nothing has loaded the profile yet (6d-2b review):
  // the dashboard's chosen path follows it
  if (!profile.value) {
    loadProfile().catch(() => undefined);
  }
  // the balance beside the unlock; a failure leaves it unknown and the button waits
  // forced, so the price shown is today's
  loadCredits(true).catch(() => undefined);
  readTopUp();
});

// back from a top-up (spend-credits): `?toppedUp=<credits>` says so once, then leaves the address
const toppedUp = ref<number | null>(null);
const readTopUp = (): void => {
  const { toppedUp: added, ...rest } = route.query;
  if (added === undefined) {
    return;
  }
  const credits = typeof added === 'string' && /^\d{1,6}$/.test(added) ? Number(added) : 0;
  toppedUp.value = credits > 0 ? credits : null;
  router.replace({ query: rest }).catch(() => undefined);
};

// a profile or salary change clears it: read it again (not after signing out)
const user = useCurrentUser();
watch(data, (value, previous) => {
  if (value === null && previous && user.value) {
    void load();
  }
});

const ready = computed(() => (data.value?.status === 'ready' ? data.value : null));
const unlocked = computed(() => (ready.value?.unlocked ? ready.value : null));

// ---- compare two paths (openspec paths-compare)
const { openPair, close: closeCompare } = usePathCompare();
// "See comparison" in the toast: `?compare=<id>` opens that pair once, then leaves the address.
// A comparison written since the paths were read isn't in them yet: the address keeps it until this
// visit's read has answered (agy run 1), and if it's still missing then, the paths are read once
// more before it's given up, since the read that follows a finished comparison runs in the
// background and may not have answered yet (agy run 2)
const rechecked = ref<string | null>(null);
const dropCompareQuery = (): void => {
  const { compare: _, ...rest } = route.query;
  router.replace({ query: rest }).catch(() => undefined);
};
watch(
  [unlocked, freshLoaded, (): unknown => route.query.compare],
  ([value, fresh, compareId]): void => {
    if (!value || typeof compareId !== 'string') {
      return;
    }
    const saved = Object.values(value.comparisons).find((entry) => entry.compareId === compareId);
    const sideA = saved ? comparePathForKey(value, saved.routeAKey, pays.value) : null;
    const sideB = saved ? comparePathForKey(value, saved.routeBKey, pays.value) : null;
    if (sideA && sideB) {
      openPair(sideA, sideB);
      dropCompareQuery();
      return;
    }
    if (!fresh) {
      return;
    }
    if (rechecked.value !== compareId) {
      rechecked.value = compareId;
      // a new answer runs this watch again; one that fails or changes nothing gives up here
      loadCareerPaths(true)
        .catch(() => undefined)
        .then(() => {
          const found = Object.values(unlocked.value?.comparisons ?? {}).some(
            (entry) => entry.compareId === compareId
          );
          if (route.query.compare === compareId && !found) {
            dropCompareQuery();
          }
        });
      return;
    }
    dropCompareQuery();
  },
  { immediate: true }
);
// the open pair is page state: it doesn't follow them to another page
onBeforeUnmount(closeCompare);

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
  const key = value.unlocked ? 'account.paths.intro-unlocked' : 'account.paths.intro';
  return value.workAreaName
    ? t(key, { job: value.jobTitle, area: value.workAreaName })
    : t(`${key}-no-area`, { job: value.jobTitle });
});

// ---- 6d-2a (openspec paths-unlock): the unlock, the filters and the whole tree
const unlocking = ref(false);
const unlockError = ref('');
// the price in force (openspec ai-usage-tracking), sent with the unlock so a change is caught
const unlockCost = computed(() => costFor('define_your_path'));
const lockedProps = computed(() => ({
  moreRoutes: ready.value?.moreRoutes ?? 0,
  moreEndJobs: ready.value?.moreEndJobs ?? 0,
  totalRoutes: (ready.value?.moreRoutes ?? 0) + (ready.value?.paths.length ?? 0),
  currency: ready.value?.currency ?? 'GBP',
  cost: unlockCost.value,
  balance: balance.value,
  emailVerified: user.value?.emailVerified === true,
  unlocking: unlocking.value,
  error: unlockError.value
}));

const unlock = async (): Promise<void> => {
  unlocking.value = true;
  unlockError.value = '';
  try {
    await unlockPaths(unlockCost.value);
    toppedUp.value = null;
  } catch (error) {
    unlockError.value = actionError(error);
  } finally {
    unlocking.value = false;
  }
};

// the filters work on the tree in the browser: no read
const filtered = computed(() =>
  unlocked.value ? filterCareerPathTree(unlocked.value.tree, filters.value) : null
);
const previews = computed(() =>
  unlocked.value ? filterPreviewCounts(unlocked.value.tree, filters.value) : null
);
const filteredViews = computed(() =>
  unlocked.value && filtered.value
    ? treePathViews(unlocked.value.tree, filtered.value.routes, pays.value, unlocked.value.userPay)
    : []
);

// the saved path, pinned, with why the filters hide it (board 8, case 2)
const savedChosen = computed(() => unlocked.value?.chosenPath ?? null);
const chosenKey = computed(() => (savedChosen.value ? pathKeyOf(savedChosen.value) : null));
const hiddenLines = computed(() => {
  const tree = unlocked.value?.tree;
  const chosen = savedChosen.value;
  // a saved route a later import dropped from the tree can't be checked, so it isn't flagged
  const stored =
    tree && chosen ? tree.r.find((entry) => routeKey(entry.s) === chosenKey.value) : null;
  if (!tree || !chosen || !stored) {
    return [];
  }
  const reasons = chosenPathHiddenReasons(stored, filters.value, tree.j, tree.startPay);
  return hiddenReasonLines(reasons, chosen, t, {
    // as evaluateTreeRoute reads them: a 0 compares as no figure
    hasStartPay: (tree.startPay ?? 0) > 0,
    hasPay: (soc) => (tree.j[soc]?.p ?? 0) > 0
  }).map((line) => ({
    ...line,
    filterName: filterLabel(line.filter, filters.value, t)
  }));
});
const turnOffFilter = (key: PathFilterKey): void => {
  setFilters({ ...filters.value, [key]: DEFAULT_PATH_FILTERS[key] });
};
// "Undo “Pay cut up to 20%”": named as it was when on, so turning one off can be undone too
const undoLabel = computed(() => {
  const before = previousFilters.value;
  const key = before ? changedFilter(before, filters.value) : null;
  if (!before || !key) {
    return '';
  }
  const on = filters.value[key] !== DEFAULT_PATH_FILTERS[key];
  return filterLabel(key, on ? filters.value : before, t);
});

// the web: the strongest 25 that pass, or all, and the saved path always
const showAll = ref(false);
const web = computed(() =>
  unlocked.value ? selectWebRoutes(filteredViews.value, savedChosen.value, showAll.value) : null
);

// ---- the grouped web and list (openspec paths-grouped-web): the routes that pass the filters in
// three groups by how well they suit, each split into job family areas showing their top 5, or all
// once expanded. A tree whose family names aren't imported yet keeps the single web of 25
const families = computed(() => unlocked.value?.families ?? {});
const isGrouped = computed(() => Boolean(unlocked.value) && Object.keys(families.value).length > 0);
const expandedAreas = ref(new Set<string>());
const toggleArea = (key: string): void => {
  const next = new Set(expandedAreas.value);
  if (!next.delete(key)) {
    next.add(key);
  }
  expandedAreas.value = next;
};
const country = computed(() => ready.value?.country ?? 'uk');
// `pinned` is drawn but not counted: the saved path the filters hide, so Show all and the nav's
// counts stay the filters' own
const groupViews = (
  views: readonly CareerPathView[],
  pinned: CareerPathView | null = null
): PathAreaGroupView[] =>
  groupPathRoutes(pinned ? [...views, pinned] : views, {
    country: country.value,
    families: families.value,
    labelOf: (path) => path.label,
    endSocOf: (path) => path.steps.at(-1)?.soc ?? ''
  }).map((group) => ({
    group: group.group,
    routeCount:
      group.routeCount -
      (pinned && group.areas.some((area) => area.routes.includes(pinned)) ? 1 : 0),
    areas: group.areas.map((area) => {
      const expanded = expandedAreas.value.has(area.key);
      return {
        key: area.key,
        group: area.group,
        familyCode: area.familyCode,
        title: area.familyName ? formatFamilyName(area.familyName) : '',
        total: area.routes.filter((path) => path !== pinned).length,
        expanded,
        palette: familyAreaPalette(area.group, area.familyCode, country.value),
        paths: shownAreaRoutes(area, expanded, (path) => pathKeyOf(path) === chosenKey.value)
      };
    })
  }));
// the web draws the saved path in its area whatever the filters hide, as the single web draws it;
// the list leaves it to the pinned panel above, as the single list does
const webAreaGroups = computed(() => {
  if (!isGrouped.value) {
    return [];
  }
  const views = filteredViews.value;
  const chosen = savedChosen.value;
  return groupViews(
    views,
    chosen && !views.some((path) => pathKeyOf(path) === chosenKey.value) ? chosen : null
  );
});
const listAreaGroups = computed(() => (isGrouped.value ? groupViews(filteredViews.value) : []));
const areaGroups = computed(() =>
  viewMode.value === 'web' ? webAreaGroups.value : listAreaGroups.value
);
const pathsOf = (groups: readonly PathAreaGroupView[]): CareerPathView[] =>
  groups.flatMap((group) => group.areas.flatMap((area) => area.paths));
// the areas the filters emptied, said beside the groups
const hiddenAreas = computed(() => {
  const tree = unlocked.value?.tree;
  if (!isGrouped.value || !tree) {
    return 0;
  }
  const options = {
    country: country.value,
    families: families.value,
    labelOf: (route: StoredTreeRoute): PathRatingLabel => pathLabelOf(route.sc),
    endSocOf: (route: StoredTreeRoute): string => route.s.at(-1) ?? ''
  };
  return hiddenAreaCount(
    groupPathRoutes(tree.r, options),
    groupPathRoutes(filtered.value?.routes ?? [], options)
  );
});
// beside the web, each of a tapped job's routes says which area it's from
const selectedAreaLabels = computed(() =>
  areaLabelsByPath(
    webAreaGroups.value.flatMap((group) => group.areas),
    (group) => t(`account.paths.groups.fit.${group}`)
  )
);
// a group's button: the web brings it into view; the list scrolls to its heading
const pathWeb = ref<{ jumpToGroup: (group: PathRatingLabel) => void } | null>(null);
const jumpToGroup = (group: PathRatingLabel): void => {
  if (viewMode.value === 'web') {
    pathWeb.value?.jumpToGroup(group);
    return;
  }
  document.getElementById(`paths-group-${group}`)?.scrollIntoView({
    behavior: reducedMotion.value ? 'auto' : 'smooth',
    block: 'start'
  });
};

const webPaths = computed(() =>
  isGrouped.value ? pathsOf(webAreaGroups.value) : (web.value?.paths ?? ready.value?.paths ?? [])
);
// the list: 20 at a time, or grouped as the web is
const listCount = ref(PATH_LIST_PAGE_SIZE);
const listPaths = computed(() => {
  if (isGrouped.value) {
    return pathsOf(listAreaGroups.value);
  }
  return unlocked.value
    ? filteredViews.value.slice(0, listCount.value)
    : (ready.value?.paths ?? []);
});
const listMore = computed(() =>
  unlocked.value && !isGrouped.value
    ? Math.max(0, Math.min(PATH_LIST_PAGE_SIZE, filteredViews.value.length - listCount.value))
    : 0
);
watch(filters, () => {
  listCount.value = PATH_LIST_PAGE_SIZE;
});

// pay for the jobs on screen that have none yet; the server priced the first web already
watch(
  () =>
    // with no work area there's no local pay to fetch, so asking again would find none again
    unlocked.value?.workAreaName
      ? socsWithoutPay(viewMode.value === 'web' ? webPaths.value : listPaths.value, pays.value)
      : [],
  (socs) => {
    if (socs.length) {
      void loadPays(socs);
    }
  },
  { immediate: true }
);

// saving the chosen path (Done in the web, or Choose this path on a list row)
const saving = ref(false);
const savingKey = ref<string | null>(null);
const chooseError = ref('');
// a failed Choose this path shows by the list, where they tapped, not at the top of the page
const errorFromList = ref(false);
const saveChosen = async (socs: string[], fromList = false): Promise<boolean> => {
  errorFromList.value = fromList;
  saving.value = true;
  savingKey.value = routeKey(socs);
  chooseError.value = '';
  try {
    const view = await saveChosenPath(socs);
    // the dashboard's Your next move shows it straight away
    if (profile.value) {
      profile.value = { ...profile.value, chosenPath: view };
    }
    // saved, from the web or a list row: the saved path takes the chooser's place
    chooseClear();
    return true;
  } catch (error) {
    chooseError.value = actionError(error, 'save');
    return false;
  } finally {
    saving.value = false;
    savingKey.value = null;
  }
};
const clearSaved = async (): Promise<void> => {
  errorFromList.value = false;
  saving.value = true;
  chooseError.value = '';
  try {
    await clearChosenPath();
    if (profile.value) {
      profile.value = { ...profile.value, chosenPath: null };
    }
  } catch (error) {
    chooseError.value = actionError(error, 'save');
  } finally {
    saving.value = false;
  }
};
// ---- 6d-2b (openspec paths-gaps-and-report): skill gaps, the report and "Keep it"
// each step's gaps start from their own job; only an unlocked tree sends the skills to work them out
const gapsContext = computed(() =>
  unlocked.value
    ? {
        start: { soc: unlocked.value.socCode, title: unlocked.value.jobGroupTitle },
        essentialSkills: unlocked.value.essentialSkills,
        cvMatchedSkillIds: unlocked.value.cvMatchedSkillIds
      }
    : null
);
const reportTo = computed(() =>
  unlocked.value ? `/account/reports/path_${encodeURIComponent(unlocked.value.socCode)}` : null
);
const keptFull = computed(() => (unlocked.value?.keptCount ?? 0) >= MAX_KEPT_PATHS);
const keeping = ref(false);
const keepPrevious = async (): Promise<void> => {
  const previous = previousChosenPath.value;
  if (!previous) {
    return;
  }
  errorFromList.value = false;
  keeping.value = true;
  chooseError.value = '';
  try {
    await keepPath(previous.steps.map((step) => step.soc));
  } catch (error) {
    chooseError.value = actionError(error);
  } finally {
    keeping.value = false;
  }
};

// ---- 6c (openspec paths-web): the web's tapped job and choosing your own path, for this visit
const selectedId = ref<string | null>(null);
const chooser = reactive({ active: false, chosen: [] as string[], done: false });
const selectedSection = ref<HTMLElement | null>(null);

// the chooser follows the routes the web draws: the free five, or the unlocked tree's
const freePaths = computed(() => webPaths.value);
// grouped, a tap lists the job's routes at any move, as the web lights them
const selectedRoutes = computed(() =>
  isGrouped.value
    ? routesContainingJob(freePaths.value, selectedId.value)
    : routesThroughNode(freePaths.value, selectedId.value).routes
);
// the job tapped, or the path being chosen, goes beside the web on a wide screen (openspec
// account-navigation). The column is kept whenever the web shows, holding the way to start
// choosing or a hint until then: the web fits itself once, so narrowing it on a tap would cut off
// the boxes at its edge, and a tap never moves the web
const besideWeb = computed(() => webPaths.value.length > 0);
const selectedTitle = computed(() => {
  const job = jobTitleOf(selectedRoutes.value, selectedId.value);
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

// other routes (a profile change, a filter, Show all) start clean. Grouped, Show all in one area
// keeps what's tapped or being chosen: it only adds routes beside them
watch(
  () => (isGrouped.value ? filteredViews.value : freePaths.value).map(pathKeyOf).join('|'),
  () => {
    selectedId.value = null;
    chooseClear();
  }
);

const startChoosing = (fromSelected: boolean): void => {
  chooser.chosen = fromSelected ? sharedPrefixForNode(freePaths.value, selectedId.value) : [];
  chooser.done = false;
  chooser.active = true;
  selectedId.value = null;
};

// "Choose another": the chooser lives on the web
const chooseAnother = (): void => {
  setViewMode('web');
  startChoosing(false);
};

// a change to the path leaves an earlier save's error behind
const chooseBack = (): void => {
  chooser.chosen = chooser.chosen.slice(0, -1);
  chooser.done = false;
  chooseError.value = '';
};

const chooseRestart = (): void => {
  chooser.chosen = [];
  chooser.done = false;
  chooseError.value = '';
};

const chooseDone = async (): Promise<void> => {
  if (!canStopChosenPath(freePaths.value, chooser.chosen)) {
    return;
  }
  if (!unlocked.value) {
    chooser.done = true;
    return;
  }
  // unlocked: Done saves it (saveChosen ends the chooser)
  await saveChosen(chooser.chosen.map((id) => id.slice(id.indexOf(':') + 1)));
};

// unlocked, the chooser lives on the web: leaving it for the list ends it, so the saved path shows
// again (before the unlock, a path chosen for the visit stays)
watch(viewMode, (mode) => {
  if (mode === 'list' && unlocked.value) {
    chooseClear();
  }
});

// Show top 5 can fold away the routes a choice was following: start again rather than strand it
watch(chosenView, (view) => {
  if (chooser.active && !chooser.done && chooser.chosen.length && !view) {
    chooseClear();
  }
});

function chooseClear(): void {
  chooser.active = false;
  chooser.chosen = [];
  chooser.done = false;
  chooseError.value = '';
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
