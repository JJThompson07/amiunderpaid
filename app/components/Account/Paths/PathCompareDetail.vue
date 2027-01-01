<template>
  <!-- The detailed comparison summary (openspec paths-compare): the one paid part of comparing,
       1 credit, written by the AI in the path job's one slot and followed by the same toast as a
       plan. Once bought, comparing the same two paths again, in either order, opens it free; each
       rewrite is a new version at the full price, and the favourite is what the report shows. -->
  <section
    v-if="summary || offered"
    class="p-4 border rounded-2xl sm:p-5 border-violet-200 bg-violet-50"
    aria-labelledby="path-compare-detail-title"
    data-testid="path-compare-detail">
    <template v-if="summary">
      <p
        v-if="loading && !detail"
        class="text-sm text-violet-900"
        data-testid="path-compare-detail-loading">
        {{ $t('account.paths.compare.detail.loading') }}
      </p>
      <p v-else-if="loadError" class="text-sm font-semibold text-red-600" role="alert">
        {{ loadError }}
      </p>
      <template v-else-if="detail && result && shown">
        <div class="p-4 text-white sm:p-5 rounded-2xl bg-violet-900">
          <p class="flex flex-wrap items-center gap-2 text-xs">
            <span class="px-2.5 py-0.5 font-extrabold rounded-full bg-violet-100 text-violet-900">
              {{ $t('account.paths.compare.detail.badge') }}
            </span>
            <span class="text-violet-200" data-testid="path-compare-detail-version">
              {{
                $t('account.paths.compare.detail.version-line', {
                  n: shown.version,
                  date: dateOf(shown.createdAt)
                })
              }}
              <template v-if="shown.version === detail.favouriteVersion">
                · {{ $t('account.paths.compare.detail.favourite') }}
              </template>
            </span>
          </p>
          <h3
            id="path-compare-detail-title"
            class="mt-3 text-xl font-black leading-snug sm:text-2xl"
            data-testid="path-compare-verdict">
            {{ result.verdictHeadline }}
          </h3>
          <p class="mt-2 text-sm leading-relaxed text-violet-100">{{ result.verdictDetail }}</p>
          <p
            v-if="result.betterFit !== 'either'"
            class="inline-flex items-center gap-2 px-3 py-1.5 mt-3 text-sm rounded-lg bg-white/10"
            data-testid="path-compare-better-fit">
            <span :class="BADGES[result.betterFit]" aria-hidden="true">{{
              result.betterFit.toUpperCase()
            }}</span>
            {{ $t('account.paths.compare.detail.better-fit', { job: endTitle(result.betterFit) }) }}
          </p>
        </div>

        <div v-for="part in PARTS" :key="part" class="mt-5">
          <h4 class="font-extrabold text-slate-900">
            {{ $t(`account.paths.compare.detail.${part}`) }}
          </h4>
          <div class="grid gap-3 mt-2 sm:grid-cols-2">
            <div
              v-for="side in SIDES"
              :key="side"
              class="p-3 bg-white border rounded-xl"
              :class="side === 'a' ? 'border-primary-200' : 'border-secondary-200'"
              :data-testid="`path-compare-${part}-${side}`">
              <p class="flex items-center gap-1.5 text-sm font-extrabold">
                <span :class="BADGES[side]" aria-hidden="true">{{ side.toUpperCase() }}</span>
                {{ endTitle(side) }}
              </p>
              <ul class="pl-5 mt-2 text-sm leading-relaxed list-disc text-slate-800">
                <li v-for="(point, p) in pointsOf(side, part)" :key="p">{{ point }}</li>
              </ul>
            </div>
          </div>
        </div>

        <div class="flex flex-wrap items-center gap-2 pt-4 mt-5 border-t border-violet-200">
          <div
            v-if="detail.versions.length > 1"
            role="group"
            :aria-label="$t('account.paths.compare.detail.versions')"
            class="flex flex-wrap gap-1.5">
            <button
              v-for="version in detail.versions"
              :key="version.version"
              type="button"
              :aria-pressed="version.version === shown.version"
              class="px-3 text-xs font-bold border min-h-10 rounded-lg"
              :class="
                version.version === shown.version
                  ? 'border-2 border-violet-700 bg-white text-violet-900'
                  : 'border-slate-300 bg-white text-slate-700'
              "
              data-testid="path-compare-version"
              @click="selected = version.version">
              {{ $t('account.paths.compare.detail.version', { n: version.version }) }}
            </button>
          </div>
          <button
            v-if="shown.version !== detail.favouriteVersion"
            type="button"
            :disabled="savingFavourite"
            class="px-3 text-xs font-bold underline min-h-10 text-violet-800 disabled:opacity-50"
            data-testid="path-compare-make-favourite"
            @click="makeFavourite(shown.version)">
            {{ $t('account.paths.compare.detail.make-favourite') }}
          </button>
          <span class="flex-1" />
          <button
            type="button"
            :disabled="!canStart"
            class="px-4 text-sm font-extrabold bg-white border min-h-11 rounded-xl border-violet-300 text-violet-800 hover:bg-violet-100 disabled:opacity-50"
            data-testid="path-compare-rewrite"
            @click="start(true)">
            {{ startLabel(true) }}
          </button>
        </div>
        <p class="mt-3 text-xs text-slate-600">
          {{
            shown.usedCvProfile
              ? $t('account.paths.compare.detail.note-cv')
              : $t('account.paths.compare.detail.note-no-cv')
          }}
        </p>
      </template>
    </template>

    <div v-else class="flex flex-wrap items-center gap-4" data-testid="path-compare-offer">
      <div class="flex-1 min-w-64">
        <h3 id="path-compare-detail-title" class="font-extrabold text-violet-950">
          {{ $t('account.paths.compare.detail.offer-title') }}
        </h3>
        <p class="mt-1 text-sm leading-relaxed text-violet-900">
          {{ $t('account.paths.compare.detail.offer-body') }}
        </p>
      </div>
      <button
        type="button"
        :disabled="!canStart"
        class="inline-flex items-center gap-2 px-5 text-sm font-extrabold text-white min-h-11 rounded-xl bg-violet-700 hover:bg-violet-800 disabled:opacity-60"
        data-testid="path-compare-buy"
        @click="start(false)">
        <LoaderCircle
          v-if="writingThis || starting"
          class="w-4 h-4 animate-spin motion-reduce:animate-none"
          aria-hidden="true" />
        {{ startLabel(false) }}
      </button>
    </div>

    <p
      v-if="!verified"
      class="p-3 mt-3 text-sm border rounded-xl border-warning-200 bg-warning-50 text-warning-800"
      data-testid="path-compare-verify">
      {{ $t('account.paths.locked.verify') }}
    </p>
    <div
      v-else-if="short && !busy && !writingThis"
      class="flex flex-wrap items-center justify-between gap-3 p-3 mt-3 text-sm rounded-xl bg-warning-100 text-warning-800"
      data-testid="path-compare-short-credits">
      <span class="font-bold">
        {{ $t('account.paths.locked.short', { count: cost }, cost) }}
      </span>
      <NuxtLink
        :to="TOP_UP_LINK"
        class="px-3 py-1.5 text-xs font-bold text-white rounded-lg bg-warning-800 hover:bg-warning-900"
        data-testid="path-compare-top-up">
        {{ $t('account.paths.locked.top-up') }}
      </NuxtLink>
    </div>
    <p
      v-if="error"
      class="mt-3 text-sm font-semibold text-red-600"
      role="alert"
      data-testid="path-compare-error">
      {{ error }}
    </p>
  </section>
</template>

<script setup lang="ts">
import { LoaderCircle } from 'lucide-vue-next';
import type { PropType } from 'vue';
import { useCurrentUser } from 'vuefire';
import { canCompareInDetail } from '~/helpers/pathCompareView';
import type { UnlockedPaths } from '~/helpers/pathCompareView';
import {
  comparePairKey,
  type ComparePath,
  type CompareSide,
  orientComparisonResult,
  type PathCompareDetailResponse,
  type PathCompareResult
} from '~~/shared/utils/pathCompare';
import { routeKey } from '~~/shared/utils/skills';

const props = defineProps({
  data: { type: Object as PropType<UnlockedPaths>, required: true },
  sideA: { type: Object as PropType<ComparePath>, required: true },
  sideB: { type: Object as PropType<ComparePath>, required: true }
});

const SIDES: readonly CompareSide[] = ['a', 'b'];
const PARTS = ['trade-offs', 'risks'] as const;
const BADGES: Record<CompareSide, string> = {
  a: 'inline-grid w-5 h-5 text-[11px] font-black text-white rounded-md place-items-center bg-primary-600',
  b: 'inline-grid w-5 h-5 text-[11px] font-black text-white rounded-md place-items-center bg-secondary-600'
};
const TOP_UP_LINK = {
  path: '/account/credits',
  query: { returnTo: '/account/paths' },
  hash: '#buy'
};

const { locale, t } = useI18n();
const { job, startCompare, loadComparison, setCompareFavourite, errorMessage } = usePathDive();
const { costFor, balance } = useConsumerCredits();
const user = useCurrentUser();

const keyA = computed(() => routeKey(props.sideA.socs));
// a Keep going route that loops back is compared free only: the server refuses it a summary
const offered = computed(() => canCompareInDetail(props.sideA, props.sideB, props.data.socCode));
const pairKey = computed(() => comparePairKey(keyA.value, routeKey(props.sideB.socs)));
const summary = computed(() => props.data.comparisons[pairKey.value] ?? null);

// the one job slot: this pair being written, or something else holding it
const writingThis = computed(() => {
  const current = job.value;
  return (
    current?.status === 'writing' &&
    current.kind === 'compare' &&
    !!current.compare &&
    comparePairKey(routeKey(current.compare.socsA), routeKey(current.compare.socsB)) ===
      pairKey.value
  );
});
const busy = computed(() => job.value?.status === 'writing' && !writingThis.value);

const cost = computed(() => costFor('define_your_path_compare'));
const verified = computed(() => user.value?.emailVerified === true);
const short = computed(() => balance.value !== null && balance.value < cost.value);
const starting = ref(false);
const error = ref('');
const canStart = computed(
  () => verified.value && !short.value && !busy.value && !writingThis.value && !starting.value
);

const startLabel = (rewrite: boolean): string => {
  if (writingThis.value || starting.value) {
    return t('account.paths.compare.detail.writing');
  }
  if (busy.value) {
    return t('account.paths.compare.detail.busy');
  }
  return t(
    rewrite ? 'account.paths.compare.detail.rewrite' : 'account.paths.compare.detail.buy',
    { count: cost.value },
    cost.value
  );
};

const start = async (rewrite: boolean): Promise<void> => {
  const asked = pairKey.value;
  starting.value = true;
  error.value = '';
  try {
    await startCompare({
      a: { socs: props.sideA.socs, segmentLengths: props.sideA.segmentLengths },
      b: { socs: props.sideB.socs, segmentLengths: props.sideB.segmentLengths },
      rewrite
    });
  } catch (failure) {
    // a refusal for a pair they've swapped away from isn't this pair's (agy run 3)
    if (pairKey.value === asked) {
      error.value = errorMessage(failure);
    }
  } finally {
    starting.value = false;
  }
};

// ---- a saved summary: read once per pair, again when a rewrite of it is ready
const detail = ref<PathCompareDetailResponse | null>(null);
const loading = ref(false);
const loadError = ref('');
const selected = ref<number | null>(null);
const savingFavourite = ref(false);

const load = async (compareId: string, latest = false): Promise<void> => {
  loading.value = true;
  loadError.value = '';
  // a slow read for a pair they've swapped away from changes nothing (agy run 1)
  const current = (): boolean => summary.value?.compareId === compareId;
  try {
    const next = await loadComparison(compareId);
    if (!current()) {
      return;
    }
    detail.value = next;
    selected.value = latest ? next.versionCount : next.favouriteVersion;
  } catch (failure) {
    if (current()) {
      loadError.value = errorMessage(failure);
    }
  } finally {
    if (current()) {
      loading.value = false;
    }
  }
};
watch(
  () => summary.value?.compareId ?? null,
  (compareId) => {
    detail.value = null;
    selected.value = null;
    loading.value = false;
    loadError.value = '';
    if (compareId) {
      void load(compareId);
    }
  },
  { immediate: true }
);
// a refusal belongs to the pair it was for
watch(pairKey, () => {
  error.value = '';
});
// a rewrite of this pair finished: show the new version
watch(
  () => job.value?.status,
  (status, before) => {
    const compareId = summary.value?.compareId;
    if (
      status === 'ready' &&
      before === 'writing' &&
      compareId &&
      job.value?.kind === 'compare' &&
      job.value.diveId === compareId
    ) {
      void load(compareId, true);
    }
  }
);

const shown = computed(
  () =>
    detail.value?.versions.find((version) => version.version === selected.value) ??
    detail.value?.versions.at(-1) ??
    null
);
// the summary is saved in the order it was first asked for: turn it to the columns on screen
const result = computed((): PathCompareResult | null =>
  shown.value && detail.value
    ? orientComparisonResult(shown.value.result, detail.value.routeAKey, keyA.value)
    : null
);

const endTitle = (side: CompareSide): string =>
  (side === 'a' ? props.sideA : props.sideB).view.steps.at(-1)?.title ?? '';
const pointsOf = (side: CompareSide, part: (typeof PARTS)[number]): string[] => {
  const summaryOf = side === 'a' ? result.value?.pathA : result.value?.pathB;
  return (part === 'trade-offs' ? summaryOf?.tradeOffs : summaryOf?.risksAndChecks) ?? [];
};

const dateOf = (iso: string): string =>
  new Date(iso).toLocaleDateString(locale.value, {
    day: 'numeric',
    month: 'short',
    year: 'numeric'
  });

const makeFavourite = async (version: number): Promise<void> => {
  const compareId = summary.value?.compareId;
  if (!compareId) {
    return;
  }
  savingFavourite.value = true;
  error.value = '';
  try {
    const next = await setCompareFavourite(compareId, version);
    if (summary.value?.compareId === compareId) {
      detail.value = next;
    }
  } catch (failure) {
    if (summary.value?.compareId === compareId) {
      error.value = errorMessage(failure);
    }
  } finally {
    savingFavourite.value = false;
  }
};
</script>
