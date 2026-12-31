<template>
  <!-- "Your reports" on the dashboard (openspec report-framework): the newest report, and a link
       to them all. It loads on its own, so a failure touches only this card. -->
  <section
    class="p-6 bg-white border shadow-xl md:p-8 rounded-3xl border-slate-200"
    data-testid="reports-card">
    <div class="flex flex-wrap items-center justify-between gap-3">
      <h2 class="flex items-center gap-3 text-lg font-black text-slate-900">
        <span class="grid w-9 h-9 rounded-xl place-items-center bg-primary-100 text-primary-700">
          <FileChartColumnIcon class="w-5 h-5" />
        </span>
        {{ $t('account.consumer.home.reports-card.title') }}
      </h2>
      <NuxtLink
        to="/account/reports"
        class="inline-flex items-center gap-1 px-4 py-2 text-sm font-bold text-white rounded-lg bg-primary-600 hover:bg-primary-700"
        data-testid="reports-card-all">
        {{ $t('account.consumer.home.reports-card.all') }}
        <ChevronRightIcon class="w-4 h-4" />
      </NuxtLink>
    </div>
    <AmILoader v-if="!loaded && !failed" />
    <p v-else-if="failed" class="mt-4 text-sm text-red-600" data-testid="reports-card-error">
      {{ $t('account.consumer.home.reports-card.load-error') }}
      <button
        type="button"
        class="ml-1 font-bold underline text-primary-700"
        @click="$emit('retry')">
        {{ $t('account.reports.retry') }}
      </button>
    </p>
    <p v-else-if="!newest" class="mt-4 text-sm text-slate-500" data-testid="reports-card-empty">
      {{ $t('account.consumer.home.reports-card.empty') }}
    </p>
    <NuxtLink
      v-else
      :to="`/account/reports/${encodeURIComponent(newest.id)}`"
      class="flex items-center min-w-0 gap-4 p-4 mt-4 border rounded-2xl border-slate-200 hover:border-primary-300"
      data-testid="reports-card-newest">
      <span class="flex-1 min-w-0">
        <span class="block text-xs font-bold tracking-wide uppercase text-slate-500">
          {{ $t('account.consumer.home.reports-card.newest') }}
        </span>
        <span class="block font-bold truncate text-slate-900">{{ reportRowTitle(newest, t) }}</span>
        <span class="block text-xs text-slate-500">{{
          reportDate(newest.updatedAt, country)
        }}</span>
      </span>
      <span
        class="px-2 py-1 text-xs font-bold rounded-full shrink-0"
        :class="newest.shared ? 'bg-positive-50 text-positive-700' : 'bg-slate-100 text-slate-500'">
        {{
          newest.shared
            ? $t('account.consumer.home.reports-card.shared')
            : $t('account.consumer.home.reports-card.private')
        }}
      </span>
      <ChevronRightIcon class="w-5 h-5 text-slate-400 shrink-0" />
    </NuxtLink>
  </section>
</template>

<script setup lang="ts">
import {
  ChevronRight as ChevronRightIcon,
  FileChartColumn as FileChartColumnIcon
} from 'lucide-vue-next';
import type { PropType } from 'vue';
import type { ConsumerCountry } from '~~/shared/utils/consumerAccount';
import type { ReportListItem } from '~~/shared/utils/reports';
import { reportDate, reportRowTitle } from '~/helpers/reportView';

const props = defineProps({
  reports: { type: Array as PropType<ReportListItem[]>, required: true },
  loaded: { type: Boolean, required: true },
  failed: { type: Boolean, required: true },
  /** The account's country, for the date (openspec paths-gaps-and-report). */
  country: { type: String as PropType<ConsumerCountry>, default: 'uk' }
});
defineEmits<{ retry: [] }>();

const { t } = useI18n();
// the list comes newest first
const newest = computed(() => props.reports[0] ?? null);
</script>
