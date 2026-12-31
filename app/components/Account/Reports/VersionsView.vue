<template>
  <!-- A paid report's versions (openspec report-framework): the first plus two free
       regenerations, all kept. Compare any two; the favourite is what the list, the PDF and the
       share link use unless they pick another there. The tool's own report fills each card from
       Phase 6 on; 5c gives every tool this frame. -->
  <div data-testid="report-versions">
    <div class="flex flex-wrap items-center gap-2">
      <span class="text-sm font-bold text-slate-600">{{
        $t('account.reports.versions.compare')
      }}</span>
      <select
        v-model.number="left"
        class="px-3 py-1.5 text-sm bg-white border rounded-lg border-slate-200"
        data-testid="report-versions-left">
        <option v-for="entry in detail.versions" :key="entry.version" :value="entry.version">
          {{ optionLabel(entry) }}
        </option>
      </select>
      <span class="text-sm text-slate-500">{{ $t('account.reports.versions.with') }}</span>
      <select
        v-model.number="right"
        class="px-3 py-1.5 text-sm bg-white border rounded-lg border-slate-200"
        data-testid="report-versions-right">
        <option v-for="entry in detail.versions" :key="entry.version" :value="entry.version">
          {{ optionLabel(entry) }}
        </option>
      </select>
    </div>

    <div class="grid gap-4 mt-4 md:grid-cols-2">
      <article
        v-for="entry in compared"
        :key="entry.version"
        class="min-w-0 p-5 bg-white shadow-sm rounded-2xl"
        :class="isFavourite(entry) ? 'border-2 border-warning-500' : 'border border-slate-200'"
        :data-version="entry.version"
        data-testid="report-version-card">
        <div class="flex items-center justify-between gap-3">
          <p class="font-black">
            {{ $t('account.reports.versions.version', { version: entry.version }) }}
            <span class="text-xs font-bold text-slate-500" data-testid="report-version-meta">{{
              metaLabel(entry)
            }}</span>
          </p>
          <span
            v-if="isFavourite(entry)"
            class="inline-flex items-center gap-1 px-2 py-1 text-xs font-bold rounded-lg bg-warning-100 text-warning-800"
            data-testid="report-version-favourite">
            <StarIcon class="w-3.5 h-3.5" />{{ $t('account.reports.versions.favourite') }}
          </span>
          <button
            v-else
            type="button"
            class="inline-flex items-center gap-1 px-2 py-1 text-xs font-bold border rounded-lg border-slate-200 text-slate-600 disabled:opacity-60"
            :disabled="busy"
            data-testid="report-version-make-favourite"
            @click="$emit('favourite', entry.version)">
            <StarIcon class="w-3.5 h-3.5" />{{ $t('account.reports.versions.make-favourite') }}
          </button>
        </div>
        <p v-if="entry.headline.total !== null" class="mt-3 text-sm font-bold">
          {{ $t('account.reports.versions.headline', { total: entry.headline.total }) }}
        </p>
        <p v-if="isFavourite(entry)" class="mt-3 text-xs text-slate-600">
          {{ $t('account.reports.versions.favourite-note') }}
        </p>
      </article>
    </div>
    <div class="flex flex-wrap gap-2 mt-4">
      <button
        type="button"
        class="inline-flex items-center gap-2 px-4 py-2 text-sm font-bold bg-white border rounded-xl border-slate-200 hover:border-primary-300"
        data-testid="report-versions-share"
        @click="$emit('share')">
        <Share2Icon class="w-4 h-4" />{{ $t('account.reports.actions.share') }}
      </button>
      <button
        type="button"
        class="inline-flex items-center gap-2 px-4 py-2 text-sm font-bold rounded-xl bg-slate-100 text-slate-400"
        disabled
        data-testid="report-versions-regenerate">
        <RotateCcwIcon class="w-4 h-4" />{{
          detail.regenerationsLeft > 0
            ? $t('account.reports.versions.regenerate', { left: detail.regenerationsLeft })
            : $t('account.reports.versions.regenerate-none')
        }}
      </button>
    </div>
    <p class="mt-3 text-xs text-slate-500">{{ $t('account.reports.versions.pdf-soon') }}</p>
  </div>
</template>

<script setup lang="ts">
import {
  RotateCcw as RotateCcwIcon,
  Share2 as Share2Icon,
  Star as StarIcon
} from 'lucide-vue-next';
import type { PropType } from 'vue';
import type { ConsumerCountry } from '~~/shared/utils/consumerAccount';
import type { PaidReportDetail, ReportVersion } from '~~/shared/utils/reports';
import { reportDate } from '~/helpers/reportView';

const props = defineProps({
  detail: { type: Object as PropType<PaidReportDetail>, required: true },
  /** The account's country, for the dates. */
  country: { type: String as PropType<ConsumerCountry>, default: 'uk' },
  busy: { type: Boolean, default: false }
});
defineEmits<{ favourite: [version: number]; share: [] }>();

const { t } = useI18n();

const favourite = computed(() => props.detail.report.favouriteVersion);
// starts on the first version against the favourite (or the newest, if the first is the favourite)
const first = props.detail.versions[0]?.version ?? 1;
const newest = props.detail.versions.at(-1)?.version ?? first;
const left = ref(first === favourite.value ? newest : first);
const right = ref(favourite.value);

const compared = computed(() =>
  [left.value, right.value]
    .filter((version, index, all) => all.indexOf(version) === index)
    .flatMap((version) => props.detail.versions.find((entry) => entry.version === version) ?? [])
);

const isFavourite = (entry: ReportVersion): boolean => entry.version === favourite.value;
// a version with no depth recorded leaves the depth out, rather than showing "Version 2 ()"
const depthLabel = (entry: ReportVersion): string | null =>
  entry.depth ? t(`account.depths.${entry.depth}.label`) : null;
const optionLabel = (entry: ReportVersion): string => {
  const depth = depthLabel(entry);
  return depth
    ? t('account.reports.versions.version-option', { version: entry.version, depth })
    : t('account.reports.versions.version', { version: entry.version });
};
const metaLabel = (entry: ReportVersion): string => {
  const depth = depthLabel(entry);
  const date = reportDate(entry.createdAt, props.country);
  return depth ? t('account.reports.versions.version-meta', { depth, date }) : date;
};
</script>
