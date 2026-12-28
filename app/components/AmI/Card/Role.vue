<template>
  <div
    class="ami-role relative rounded-2xl flex flex-col flex-1 bg-white border border-slate-200 shadow-md overflow-hidden">
    <header class="flex gap-3 py-3 px-4 items-start justify-between">
      <div class="flex gap-3 items-center min-w-0">
        <div
          class="shrink-0 w-10 h-10 rounded-full bg-secondary-100 text-secondary-700 flex items-center justify-center font-bold text-sm uppercase">
          {{ companyInitial }}
        </div>
        <div class="ami-role-describe min-w-0">
          <h3 class="font-semibold line-clamp-1">{{ title }}</h3>
          <div class="flex flex-row gap-2 items-center text-slate-500 min-w-0">
            <span class="text-2xs line-clamp-1">{{ company }}</span>
            <span class="text-2xs flex gap-1 items-center line-clamp-1 shrink-0"
              ><MapPinIcon class="w-3 h-3" />{{ location }}</span
            >
          </div>
        </div>
      </div>
      <AmIChip
        v-if="!figures && userSalary && isSalaryProvided"
        v-bind="comparisonChipAttributes"
        class="shrink-0"
        >{{ salaryMaxComparison }}%</AmIChip
      >
    </header>
    <!-- signed in (openspec jobs-and-salary-pages): the take-home difference and three figures, as
         living.html screen 4; no description, chips or chart beside them -->
    <template v-if="figures">
      <div
        class="flex items-end justify-between gap-3 px-4 py-3"
        :class="BAND_CLASS[figures.band.tone]"
        data-testid="role-band">
        <div class="min-w-0">
          <p
            class="flex items-center gap-2 text-3xl font-black"
            :class="TONE_CLASS[figures.band.tone]">
            <component :is="bandIcon" v-if="bandIcon" class="w-6 h-6 shrink-0" />{{
              figures.band.value
            }}
          </p>
          <p class="text-xs font-bold" :class="TONE_CLASS[figures.band.tone]">
            {{ figures.band.unit }}
          </p>
          <p
            v-if="figures.band.reason"
            class="text-xs text-slate-400"
            data-testid="role-band-reason">
            {{ figures.band.reason }}
          </p>
        </div>
        <div class="text-right">
          <p class="text-sm font-black whitespace-nowrap text-slate-700">
            {{ salaryRange }}
          </p>
          <!-- an hourly advert is compared as full-time yearly pay, and says so (Josh) -->
          <p
            v-if="figures.hourlyNote"
            class="text-xs text-slate-400"
            data-testid="role-hourly-note">
            {{ figures.hourlyNote }}
          </p>
        </div>
      </div>
      <div class="flex-1 px-4 pb-1 mt-1">
        <div
          v-for="row in figures.rows"
          :key="row.key"
          class="flex items-start justify-between gap-3 py-2.5 border-t border-slate-100"
          :data-testid="`role-figure-${row.key}`">
          <div class="min-w-0">
            <p class="text-sm font-bold text-slate-700">{{ row.label }}</p>
            <p class="text-xs text-slate-400">{{ row.note }}</p>
          </div>
          <p class="text-right whitespace-nowrap">
            <span class="font-black" :class="TONE_CLASS[row.tone]">{{ row.value }}</span>
            <span v-if="row.unit" class="ml-1 text-xs font-bold text-slate-400">{{
              row.unit
            }}</span>
          </p>
        </div>
      </div>
    </template>
    <p v-if="!figures && description" class="text-xs text-slate-500 line-clamp-3 px-4">
      {{ description }}
    </p>
    <section v-if="!figures" class="ami-role-range flex flex-col gap-2 py-2 px-4">
      <div class="flex flex-col gap-1 bg-slate-50 rounded-xl p-3">
        <span class="uppercase text-2xs text-slate-400 font-bold tracking-wide">{{
          $t('card.role.salary')
        }}</span>
        <div class="min-h-8 flex items-center">
          <span
            :class="
              isSalaryProvided
                ? 'text-2xl font-black text-slate-900'
                : 'text-slate-400 text-xs italic'
            "
            >{{ salaryRange }}</span
          >
        </div>
        <span
          v-if="userSalary && isSalaryProvided"
          class="text-2xs font-bold"
          :class="
            salaryMaxComparison === 0
              ? 'text-slate-400'
              : salaryMaxComparison < 0
                ? 'text-negative-700'
                : 'text-positive-700'
          "
          >{{
            salaryMaxComparison === 0
              ? $t('card.role.amiunderpaid.compare.no-change')
              : salaryMaxComparison < 0
                ? $t('card.role.amiunderpaid.compare.pay-cut')
                : $t('card.role.amiunderpaid.compare.pay-rise')
          }}</span
        >
      </div>
      <div class="flex flex-row flex-wrap gap-1">
        <AmIChip
          bg-colour="bg-slate-100"
          text-colour="text-slate-600"
          text-size="text-2xs"
          font="font-base"
          compact
          class="capitalize"
          :icon="FilePenLine"
          >{{ contract.replace(/_/g, ' ').toLowerCase() }}</AmIChip
        >
        <AmIChip
          bg-colour="bg-slate-100"
          text-colour="text-slate-600"
          text-size="text-2xs"
          font="font-base"
          compact
          class="capitalize"
          :icon="CalendarRange"
          >{{ schedule.replace(/_/g, ' ').toLowerCase() }}</AmIChip
        >
      </div>
    </section>
    <footer class="py-2 px-4 flex justify-end">
      <AmIButton class="w-max" @click="handleViewRole">{{ $t('card.role.view-job') }}</AmIButton>
    </footer>
  </div>
</template>

<script setup lang="ts">
import {
  CalendarRange,
  Equal,
  FilePenLine,
  MapPinIcon,
  TrendingDown,
  TrendingUp
} from 'lucide-vue-next';
import type { PropType } from 'vue';
import { advertCardFigures, type FigureTone } from '~/helpers/jobComparisonView';
import { getRawUncappedDiffPercentage } from '~/helpers/utility';
import type { AdvertComparison } from '~~/shared/utils/jobComparison';

import { sanitizeUrl } from '~~/shared/utils/sanitize';

const props = defineProps({
  title: {
    type: String,
    required: true
  },
  company: {
    type: String,
    required: true
  },
  contract: {
    type: String,
    required: true
  },
  schedule: {
    type: String,
    required: true
  },
  description: {
    type: String,
    default: ''
  },
  location: {
    type: String,
    required: true
  },
  salaryMin: {
    type: Number,
    required: true
  },
  salaryMax: {
    type: Number,
    required: true
  },
  rawSalary: {
    type: String,
    default: ''
  },
  userSalary: {
    type: Number,
    default: 0
  },
  currencySymbol: {
    type: String,
    required: true
  },
  url: {
    type: String,
    default: ''
  },
  /** The advert compared with the signed-in user; null shows the card as it is signed out. */
  comparison: {
    type: Object as PropType<AdvertComparison | null>,
    default: null
  }
});

const TONE_CLASS: Record<FigureTone, string> = {
  positive: 'text-positive-700',
  negative: 'text-negative-700',
  neutral: 'text-slate-700',
  missing: 'text-slate-400'
};
const BAND_CLASS: Record<FigureTone, string> = {
  positive: 'bg-positive-50',
  negative: 'bg-negative-50',
  neutral: 'bg-slate-50',
  missing: 'bg-slate-50'
};
const BAND_ICON = { positive: TrendingUp, negative: TrendingDown, neutral: Equal };

const { t } = useI18n();
const { trackViewRole } = useAnalytics();

const companyInitial = computed<string>(
  () => props.company?.trim()?.charAt(0)?.toUpperCase() || '?'
);

// a range needs both ends, and two different ones; a lone figure shows on its own
const hasRange = computed<boolean>(() =>
  Boolean(props.salaryMin && props.salaryMax && props.salaryMax !== props.salaryMin)
);

const isSalaryProvided = computed<boolean>(() => {
  if (props.rawSalary) {
    return true;
  }
  return Boolean(props.salaryMin) || Boolean(props.salaryMax);
});

const figures = computed(() =>
  props.comparison && isSalaryProvided.value ? advertCardFigures(props.comparison, t) : null
);
// no icon beside a "–" band: there's no figure to point up or down
const bandIcon = computed(() => {
  const tone = figures.value?.band.tone;
  return tone && tone !== 'missing' ? BAND_ICON[tone] : null;
});

const salaryMaxComparison = computed<number>(() => {
  if (!props.userSalary || !isSalaryProvided.value) {
    return 0;
  }

  return getRawUncappedDiffPercentage(props.salaryMax, props.userSalary);
});

const comparisonChipAttributes = computed(() => {
  const background =
    salaryMaxComparison.value === 0
      ? 'bg-slate-200'
      : salaryMaxComparison.value < 0
        ? 'bg-negative-100'
        : 'bg-positive-100';
  const text =
    salaryMaxComparison.value === 0
      ? 'text-slate-400'
      : salaryMaxComparison.value < 0
        ? 'text-negative-900'
        : 'text-positive-900';
  const icon =
    salaryMaxComparison.value === 0
      ? Equal
      : salaryMaxComparison.value < 0
        ? TrendingDown
        : TrendingUp;

  return {
    bgColour: background,
    textColour: text,
    icon,
    textSize: 'text-sm',
    compact: true
  };
});

const salaryRange = computed(() => {
  if (!isSalaryProvided.value) {
    return t('card.role.not-provided');
  }

  if (props.rawSalary) {
    return props.rawSalary;
  }

  const min = [props.currencySymbol, Math.round(props.salaryMin).toLocaleString()].join('');
  const max = [props.currencySymbol, Math.round(props.salaryMax).toLocaleString()].join('');

  return hasRange.value
    ? `${min} - ${max}`
    : [props.currencySymbol, Math.round(props.salaryMax || props.salaryMin).toLocaleString()].join(
        ''
      );
});

const handleViewRole = (): void => {
  trackViewRole(props.title, props.company, props.location, props.url);

  const safeUrl = sanitizeUrl(props.url);
  window.open(safeUrl, '_blank');
};
</script>

<style scoped></style>
