<template>
  <!-- the regions ranked (openspec regions-ranking, living.html screen 6): the header stays in view
       as the table scrolls, and on a phone the Region column stays in view scrolling sideways -->
  <div
    class="overflow-auto bg-white shadow-sm max-h-[70vh] rounded-3xl"
    data-testid="regions-table-scroll">
    <table class="w-full text-sm border-separate border-spacing-0" data-testid="regions-table">
      <thead class="text-xs font-bold text-left text-white">
        <tr>
          <th scope="col" class="sticky top-0 z-20 p-3 bg-secondary-900 whitespace-nowrap">
            {{ $t('account.regions.columns.rank') }}
          </th>
          <th
            scope="col"
            class="sticky top-0 left-0 z-30 p-3 bg-secondary-900 whitespace-nowrap"
            data-testid="regions-head-region">
            {{ $t(`account.regions.columns.${isUs ? 'state' : 'region'}`) }}
          </th>
          <th
            v-for="column in FIGURE_COLUMNS"
            :key="column"
            scope="col"
            class="sticky top-0 z-20 p-3 bg-secondary-900 whitespace-nowrap">
            <!-- "You'd have left" is a what-if on their own pay, which reads unclear without a note -->
            <AmITooltip
              v-if="column === 'your-pay-there'"
              id="regions-your-pay-there-tip"
              :text="$t('account.regions.columns.your-pay-there-tip')"
              :label="$t('account.regions.columns.your-pay-there-tip-label')"
              testid="regions-your-pay-there-tip"
              placement="end">
              {{ $t(`account.regions.columns.${column}`) }}
            </AmITooltip>
            <template v-else>{{ $t(`account.regions.columns.${columnKey(column)}`) }}</template>
          </th>
          <th scope="col" class="sticky top-0 z-20 p-3 bg-secondary-900">
            <span class="sr-only">{{ $t('account.regions.columns.jobs') }}</span>
          </th>
        </tr>
      </thead>
      <tbody>
        <tr
          v-for="row in rows"
          :key="row.id"
          :class="rowBg(row)"
          :data-testid="`regions-row-${row.id}`">
          <td
            class="p-3 font-bold border-b text-slate-400 border-slate-100"
            data-testid="regions-rank">
            {{ row.rank ?? $t('account.regions.dash') }}
          </td>
          <th
            scope="row"
            class="sticky left-0 z-10 p-3 font-bold text-left border-b border-slate-100 min-w-36"
            :class="rowBg(row)"
            data-testid="regions-region">
            {{ row.name }}
            <span
              v-if="row.isLiveRegion && ranking.place.placeMode !== 'fallback'"
              class="px-2 py-0.5 ml-1 text-3xs rounded-full bg-secondary-100 text-secondary-700 uppercase whitespace-nowrap"
              data-testid="regions-tag-live">
              {{ $t('account.regions.tags.live') }}
            </span>
            <span
              v-if="row.isWorkRegion"
              class="px-2 py-0.5 ml-1 text-3xs rounded-full bg-slate-100 text-slate-600 uppercase whitespace-nowrap"
              data-testid="regions-tag-work">
              {{ $t('account.regions.tags.work') }}
            </span>
            <span
              v-if="row.hasLocalIncomeTax"
              class="block font-normal text-3xs text-slate-400"
              data-testid="regions-local-tax">
              {{ $t('account.regions.local-tax') }}
            </span>
          </th>
          <td class="p-3 border-b border-slate-100 whitespace-nowrap" data-testid="regions-pay">
            <template v-if="row.typicalPay !== null">
              {{ money(row.typicalPay) }}
              <span
                v-if="row.estimated && row.basis"
                class="px-2 py-0.5 ml-1 text-3xs rounded-full bg-warning-50 text-warning-800 uppercase cursor-help"
                :title="$t(`explorer.basis.${row.basis}`)"
                :aria-label="`${$t('account.regions.estimated')}: ${$t(`explorer.basis.${row.basis}`)}`"
                tabindex="0"
                data-testid="regions-estimated">
                {{ $t('account.regions.estimated') }}
              </span>
            </template>
            <span v-else class="text-slate-400">{{ $t('account.regions.no-figure') }}</span>
          </td>
          <td class="p-3 border-b border-slate-100" data-testid="regions-take-home">
            {{ money(row.typicalTakeHomeMonthly) }}
          </td>
          <td class="p-3 border-b border-slate-100" data-testid="regions-rent">
            <template v-if="row.rentMonthly !== null">{{ money(row.rentMonthly) }}</template>
            <span v-else class="text-slate-400">{{ $t('account.regions.no-figure') }}</span>
          </td>
          <td
            class="p-3 font-black border-b border-slate-100"
            :class="
              leavesMore(row.leftAfterRent, ranking.currentLeftAfterRent)
                ? 'text-positive-700'
                : 'text-slate-700'
            "
            data-testid="regions-left">
            {{ money(row.leftAfterRent) }}
          </td>
          <td
            class="p-3 border-b border-slate-100"
            :class="
              leavesMore(row.yourPayThere, ranking.currentLeftAfterRent)
                ? 'font-bold text-positive-700'
                : 'text-slate-500'
            "
            data-testid="regions-yours">
            {{ money(row.yourPayThere) }}
          </td>
          <td class="p-3 border-b border-slate-100 whitespace-nowrap">
            <NuxtLink
              v-if="row.jobsRoute"
              :to="row.jobsRoute"
              class="inline-flex items-center gap-1 text-xs font-bold text-primary-700 hover:text-primary-800"
              :aria-label="$t('account.regions.jobs-label', { region: row.name })"
              data-testid="regions-jobs">
              {{ $t('account.regions.jobs') }}
              <ArrowRightIcon class="w-3 h-3" aria-hidden="true" />
            </NuxtLink>
          </td>
        </tr>
      </tbody>
    </table>
  </div>
</template>

<script setup lang="ts">
import { ArrowRight as ArrowRightIcon } from 'lucide-vue-next';
import type { PropType } from 'vue';
import type { ExplorerBasis } from '~~/shared/utils/explorer';
import type { RegionsRankingReady, UsRegionsRankingReady } from '~~/shared/utils/regionsRanking';
import { formatMoney } from '~/helpers/moneyAndPlaceView';
import { leavesMore, regionJobsRoute } from '~/helpers/regionsRankingView';

const props = defineProps({
  /** The GB regions, or the 50 states and DC (openspec us-take-home-living). */
  ranking: {
    type: Object as PropType<RegionsRankingReady | UsRegionsRankingReady>,
    required: true
  }
});

/** One row as the table shows it, whichever country it's for. */
type TableRow = {
  id: string;
  name: string;
  rank: number | null;
  typicalPay: number | null;
  /** UK only: an estimate, and the explorer's reason for it. */
  estimated: boolean;
  basis: ExplorerBasis | null;
  typicalTakeHomeMonthly: number | null;
  rentMonthly: number | null;
  leftAfterRent: number | null;
  yourPayThere: number | null;
  /** US only: city or county income tax there isn't included. */
  hasLocalIncomeTax: boolean;
  isLiveRegion: boolean;
  isWorkRegion: boolean;
  jobsRoute: string | null;
};

const isUs = computed(() => props.ranking.country === 'usa');
const rows = computed<TableRow[]>(() => {
  const ranking = props.ranking;
  return ranking.country === 'usa'
    ? ranking.rows.map((row) => ({
        ...row,
        id: row.region.code,
        name: row.region.name,
        estimated: false,
        basis: null,
        jobsRoute: regionJobsRoute(ranking, row.region.name)
      }))
    : ranking.rows.map((row) => ({
        ...row,
        id: row.region.gss,
        name: row.region.name,
        hasLocalIncomeTax: false,
        jobsRoute: regionJobsRoute(ranking, row.region.name)
      }));
});

const FIGURE_COLUMNS = [
  'typical-pay',
  'take-home',
  'avg-rent',
  'left-after-rent',
  'your-pay-there'
] as const;

// US rent is the Census median, so it's "Typical rent" rather than "Avg rent"
const columnKey = (column: (typeof FIGURE_COLUMNS)[number]): string =>
  isUs.value && column === 'avg-rent' ? 'typical-rent' : column;

const { t } = useI18n();
const money = (value: number | null): string =>
  value === null ? t('account.regions.dash') : formatMoney(value, 1, props.ranking.currency);
// the row where they live is tinted; the sticky Region cell repeats it so nothing shows through
const rowBg = (row: TableRow): string => (row.isLiveRegion ? 'bg-secondary-50' : 'bg-white');
</script>
