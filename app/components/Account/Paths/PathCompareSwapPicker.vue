<template>
  <!-- Choosing a side of the comparison (openspec paths-compare): one of their kept paths (their
       chosen path first, and kept Keep going routes), or any path on their tree found by a job in
       it, searched in the browser as they type. The path on the other side can't be picked. -->
  <section
    class="px-4 pb-6 sm:px-8 sm:pb-8"
    :aria-labelledby="titleId"
    data-testid="path-compare-picker">
    <div class="flex flex-wrap items-center gap-2">
      <span :class="BADGES[side]" aria-hidden="true">{{ side.toUpperCase() }}</span>
      <h3 :id="titleId" class="flex-1 text-lg font-black text-slate-900">
        {{ $t(`account.paths.compare.picker.title-${side}`) }}
      </h3>
      <button
        v-if="canCancel"
        type="button"
        class="px-3 text-sm font-bold underline min-h-10 text-primary-700 hover:text-primary-800"
        data-testid="path-compare-picker-cancel"
        @click="emit('cancel')">
        {{ $t('account.paths.compare.picker.cancel') }}
      </button>
    </div>

    <h4 class="mt-4 text-sm font-extrabold text-slate-900">
      {{ $t('account.paths.compare.picker.kept') }}
    </h4>
    <ul v-if="kept.length" class="grid gap-2 mt-2">
      <li v-for="path in kept" :key="keyOf(path)">
        <button
          type="button"
          :disabled="keyOf(path) === otherKey"
          class="flex items-center w-full gap-3 p-3 text-left bg-white border rounded-2xl border-slate-200 hover:border-primary-400 disabled:opacity-50 disabled:hover:border-slate-200"
          data-testid="path-compare-picker-kept"
          @click="emit('choose', path)">
          <span class="flex-1 min-w-0 text-sm leading-snug text-slate-600">
            {{ routeText(path) }}
          </span>
          <span v-if="keyOf(path) === otherKey" class="text-xs font-bold text-slate-500 shrink-0">
            {{ $t('account.paths.compare.picker.other-side') }}
          </span>
          <span
            v-else-if="path.view.endPay !== null"
            class="text-sm font-black text-slate-900 shrink-0">
            {{ money(path.view.endPay) }}
          </span>
        </button>
      </li>
    </ul>
    <p v-else class="mt-2 text-sm text-slate-500">
      {{ $t('account.paths.compare.picker.none-kept') }}
    </p>

    <label :for="searchId" class="block mt-5 text-sm font-extrabold text-slate-900">
      {{ $t('account.paths.compare.picker.search') }}
    </label>
    <input
      :id="searchId"
      ref="searchInput"
      v-model="query"
      type="search"
      class="w-full px-3 mt-2 text-base border min-h-11 rounded-xl border-slate-300"
      :placeholder="$t('account.paths.compare.picker.search-placeholder')"
      autocomplete="off"
      data-testid="path-compare-picker-search" />
    <ul v-if="found.length" class="grid gap-2 mt-2" data-testid="path-compare-picker-results">
      <li v-for="path in found" :key="keyOf(path)">
        <button
          type="button"
          class="flex items-center w-full gap-3 p-3 text-left bg-white border rounded-2xl border-slate-200 hover:border-primary-400"
          data-testid="path-compare-picker-result"
          @click="emit('choose', path)">
          <span class="flex-1 min-w-0 text-sm leading-snug text-slate-600">
            {{ routeText(path) }}
          </span>
          <span
            class="px-2 py-0.5 text-xs font-black rounded-full shrink-0"
            :class="RATING_CLASSES[path.view.label]">
            {{ $t(`account.paths.rating.${path.view.label}`) }}
          </span>
        </button>
      </li>
    </ul>
    <p
      v-else-if="query.trim()"
      class="mt-2 text-sm text-slate-500"
      data-testid="path-compare-picker-no-results">
      {{ $t('account.paths.compare.picker.no-results') }}
    </p>
  </section>
</template>

<script setup lang="ts">
import type { PropType } from 'vue';
import { formatMoney } from '~/helpers/moneyAndPlaceView';
import {
  keptComparePaths,
  searchTreeRoutes,
  treeComparePath,
  type UnlockedPaths
} from '~/helpers/pathCompareView';
import { RATING_CLASSES } from '~/helpers/pathsView';
import type { ComparePath, CompareSide } from '~~/shared/utils/pathCompare';
import { type PathPays, routeKey } from '~~/shared/utils/skills';

const props = defineProps({
  side: { type: String as PropType<CompareSide>, required: true },
  data: { type: Object as PropType<UnlockedPaths>, required: true },
  /** The path on the other side, which can't be picked here too. */
  other: { type: Object as PropType<ComparePath | null>, default: null },
  pays: { type: Object as PropType<PathPays>, required: true },
  /** Both sides are set, so they can go back without picking. */
  canCancel: { type: Boolean, default: true }
});

const emit = defineEmits<{ choose: [path: ComparePath]; cancel: [] }>();

const BADGES: Record<CompareSide, string> = {
  a: 'inline-grid w-6 h-6 text-xs font-black text-white rounded-md place-items-center bg-primary-600',
  b: 'inline-grid w-6 h-6 text-xs font-black text-white rounded-md place-items-center bg-secondary-600'
};

const titleId = useId();
const searchId = useId();
// it takes the comparison's place, Swap button and all: focus starts here (agy run 2)
const searchInput = ref<HTMLInputElement | null>(null);
onMounted(() => {
  searchInput.value?.focus();
});
const query = ref('');

const keyOf = (path: ComparePath): string => routeKey(path.socs);
const otherKey = computed(() => (props.other ? keyOf(props.other) : null));

const kept = computed(() => keptComparePaths(props.data, props.pays));
const found = computed(() =>
  searchTreeRoutes(props.data.tree, query.value, otherKey.value ? [otherKey.value] : []).map(
    (route) => treeComparePath(props.data.tree, route, props.pays, props.data.userPay)
  )
);

const routeText = (path: ComparePath): string =>
  path.view.steps.map((step) => step.title).join(' → ');
const money = (value: number): string => formatMoney(value, 100, props.data.currency);
</script>
