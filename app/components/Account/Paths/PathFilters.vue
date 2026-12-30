<template>
  <!-- The five filters on an unlocked tree (openspec paths-unlock, boards 3 and 4): worked out in
       the browser from the tree the page already has, so each change is instant and reads
       nothing. Each choice says how many paths it would leave with the others as they are. On a
       phone the panel folds behind "Filters · 2". -->
  <section
    :aria-label="$t('account.paths.filters.label')"
    class="p-4 bg-white border rounded-3xl border-slate-200 md:p-5"
    data-testid="paths-filters">
    <div class="flex flex-wrap items-center gap-x-3 gap-y-1">
      <button
        type="button"
        class="inline-flex items-center gap-1.5 px-3.5 text-sm font-extrabold border-2 min-h-11 rounded-xl md:hidden"
        :class="
          active
            ? 'border-primary-600 bg-primary-50 text-primary-700'
            : 'border-slate-300 text-slate-900'
        "
        :aria-expanded="open"
        :aria-controls="panelId"
        data-testid="paths-filters-toggle"
        @click="open = !open">
        <FilterIcon class="w-4 h-4" aria-hidden="true" />
        {{ $t('account.paths.filters.toggle', { count: active }, active ? 2 : 1) }}
      </button>
      <h2 class="hidden font-extrabold md:block text-slate-900">
        {{ $t('account.paths.filters.title') }}
      </h2>
      <span class="hidden text-sm md:inline text-slate-600">
        {{ $t('account.paths.filters.body') }}
      </span>
      <span class="flex-1" />
      <button
        v-if="active"
        type="button"
        class="px-2 text-sm font-bold min-h-9 text-primary-700 hover:text-primary-800"
        data-testid="paths-filters-clear"
        @click="emit('clear')">
        {{ $t('account.paths.filters.clear') }}
      </button>
    </div>

    <div
      :id="panelId"
      class="flex-col gap-3 mt-3 md:flex md:flex-row md:flex-wrap md:items-center"
      :class="open ? 'flex' : 'hidden'"
      data-testid="paths-filters-panel">
      <fieldset class="p-0 m-0 border-0 md:flex md:items-center md:gap-2">
        <legend class="float-left mb-2 text-sm font-extrabold md:mb-0 md:mr-2 text-slate-900">
          {{ $t('account.paths.filters.max-pay-cut') }}
        </legend>
        <div class="grid grid-cols-5 gap-1.5 clear-both md:clear-none md:flex">
          <button
            v-for="limit in PAY_CUT_LIMITS"
            :key="String(limit)"
            type="button"
            :aria-pressed="filters.maxPayCut === limit"
            :aria-label="`${limitLabel(limit)}, ${$t('account.paths.filters.would-leave', { count: previews.maxPayCut[String(limit)] ?? 0 })}`"
            class="px-2.5 text-sm min-h-11 rounded-xl"
            :class="pressedClass(filters.maxPayCut === limit)"
            :data-testid="`paths-filter-cut-${limit}`"
            @click="set({ maxPayCut: limit })">
            {{ limitLabel(limit) }}
          </button>
        </div>
      </fieldset>
      <button
        v-for="key in SWITCHES"
        :key="key"
        type="button"
        :aria-pressed="filters[key]"
        class="inline-flex items-center gap-2 px-3.5 text-sm text-left min-h-11 rounded-xl"
        :class="pressedClass(filters[key])"
        :data-testid="`paths-filter-${key}`"
        @click="set({ [key]: !filters[key] })">
        <CheckIcon v-if="filters[key]" class="w-4 h-4 shrink-0" aria-hidden="true" />
        <span class="flex-1">{{ filterLabel(key, filters, t) }}</span>
        <!-- what turning it on would leave; nothing to add once it's on -->
        <span
          v-if="!filters[key]"
          class="text-xs font-semibold text-slate-500"
          :data-testid="`paths-filter-${key}-leaves`">
          <span aria-hidden="true">{{
            $t('account.paths.filters.leaves', { count: previews[key] })
          }}</span>
          <span class="sr-only">
            {{ $t('account.paths.filters.would-leave', { count: previews[key] }) }}
          </span>
        </span>
      </button>
    </div>

    <p
      class="pt-3 mt-3 text-sm border-t border-slate-100"
      aria-live="polite"
      data-testid="paths-filters-count">
      <b>{{ countText }}</b>
      <span v-if="chosenHidden" class="text-slate-600" data-testid="paths-filters-chosen-hidden">
        · {{ $t('account.paths.filters.chosen-hidden') }}
      </span>
    </p>
  </section>
</template>

<script setup lang="ts">
import { Check as CheckIcon, ListFilter as FilterIcon } from 'lucide-vue-next';
import type { PropType } from 'vue';
import { filterLabel } from '~/helpers/pathsView';
import {
  activePathFilterCount,
  type PathFilterKey,
  type PathFilterPreviews,
  type PathTreeFilters,
  PAY_CUT_LIMITS,
  type PayCutLimit
} from '~~/shared/utils/skills';

const SWITCHES: readonly Exclude<PathFilterKey, 'maxPayCut'>[] = [
  'noManagement',
  'samePayOrMore',
  'fewerBigChanges',
  'noHardRequirements'
];

const props = defineProps({
  filters: { type: Object as PropType<PathTreeFilters>, required: true },
  previews: { type: Object as PropType<PathFilterPreviews>, required: true },
  /** The routes and end jobs that pass. */
  routes: { type: Number, required: true },
  endJobs: { type: Number, required: true },
  /** A filter hides their saved chosen path. */
  chosenHidden: { type: Boolean, default: false }
});

const emit = defineEmits<{ change: [filters: PathTreeFilters]; clear: [] }>();

const { t } = useI18n();
const panelId = useId();
// on a phone the panel starts folded; desktop always shows it
const open = ref(false);

const active = computed(() => activePathFilterCount(props.filters));

const set = (change: Partial<PathTreeFilters>): void => {
  emit('change', { ...props.filters, ...change });
};

const limitLabel = (limit: PayCutLimit): string =>
  limit === 'any'
    ? t('account.paths.filters.max-pay-cut-any')
    : t('account.paths.filters.max-pay-cut-option', { pct: Math.round(limit * 100) });

const pressedClass = (pressed: boolean): string =>
  pressed
    ? 'border-2 border-primary-600 bg-primary-50 font-extrabold text-primary-700'
    : 'border border-slate-300 bg-white font-bold text-slate-900 hover:bg-slate-50';

const countText = computed(() =>
  t('account.paths.filters.count', {
    routes: t('account.paths.filters.routes', { count: props.routes }, props.routes),
    jobs: t('account.paths.filters.jobs', { count: props.endJobs }, props.endJobs)
  })
);
</script>
