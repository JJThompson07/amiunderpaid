<template>
  <!-- "Download your report as a PDF" (openspec report-framework, design 3): a live preview of
       both pages, drawn from the same layout model as the file so they always match, and the
       style choice, starting on the style being viewed. -->
  <div
    class="fixed inset-0 z-50 flex items-start justify-center p-4 overflow-y-auto bg-slate-900/60 backdrop-blur-sm"
    role="dialog"
    aria-modal="true"
    aria-labelledby="report-pdf-title"
    tabindex="-1"
    data-testid="report-pdf-modal"
    @keydown.esc="$emit('close')">
    <div class="w-full max-w-2xl min-w-0 p-6 my-8 bg-white shadow-2xl rounded-3xl">
      <div class="flex items-start justify-between gap-4">
        <h2 id="report-pdf-title" class="text-lg font-black">
          {{ $t('account.reports.pdf.title') }}
        </h2>
        <button
          type="button"
          class="text-slate-400 hover:text-slate-700"
          :aria-label="$t('account.reports.actions.close')"
          data-testid="report-pdf-close"
          @click="$emit('close')">
          <XIcon class="w-5 h-5" />
        </button>
      </div>
      <div class="flex flex-col items-center gap-6 mt-4 sm:flex-row sm:items-start">
        <div class="shrink-0">
          <div
            class="flex flex-wrap gap-1 p-1 mb-2 text-xs font-bold rounded-lg bg-slate-100"
            role="tablist"
            :aria-label="$t('account.reports.pdf.preview-label')">
            <button
              v-for="tab in pageTabs"
              :key="tab"
              type="button"
              role="tab"
              :aria-selected="page === tab"
              class="flex-1 px-2 py-1 rounded-md"
              :class="page === tab ? 'bg-white shadow text-slate-900' : 'text-slate-500'"
              :data-testid="`report-pdf-tab-${tab}`"
              @click="page = tab">
              {{ $t('account.reports.pdf.page-tab', { page: tab }) }}
            </button>
          </div>
          <div
            class="overflow-hidden shadow-lg ring-1 ring-slate-200"
            style="width: 298px; height: 421px"
            data-testid="report-pdf-preview"
            :data-style="style">
            <!-- a CV score's page 1: the summary -->
            <div
              v-if="summary && page === 1"
              class="flex flex-col p-10 bg-white origin-top-left"
              style="width: 595px; height: 842px; transform: scale(0.5)"
              data-testid="report-pdf-page-1">
              <div :class="bandClass">
                <p class="text-sm font-black" :class="bold ? 'text-white' : 'text-primary-700'">
                  {{ brand }}
                </p>
                <p class="text-xs" :class="bold ? 'text-primary-100' : 'text-slate-500'">
                  {{ summary.pageLabel }}
                </p>
              </div>
              <p class="mt-6 text-xs text-slate-500" data-testid="report-pdf-prepared">
                {{ summary.preparedFor }}
              </p>
              <h3 class="mt-1 text-2xl font-black">{{ summary.headline }}</h3>
              <p class="text-sm text-slate-500">{{ summary.subtitle }}</p>
              <div class="grid items-center grid-cols-2 gap-6 mt-6">
                <div>
                  <AccountReportsGauge :total="summary.gauge.total" />
                  <p class="-mt-1 text-xs font-bold text-center text-primary-700">
                    {{ summary.gauge.verdict }}
                  </p>
                  <p v-if="summary.gauge.change" class="text-[10px] text-center text-slate-500">
                    {{ summary.gauge.change }}
                  </p>
                </div>
                <div class="space-y-2">
                  <div
                    v-for="tile in summary.glance"
                    :key="tile.tone"
                    class="p-3 rounded-xl"
                    :class="GLANCE_BG[tile.tone]">
                    <p class="text-[10px] font-bold" :class="GLANCE_FG[tile.tone]">
                      {{ tile.label }}
                    </p>
                    <p class="text-sm font-black">{{ tile.value }}</p>
                  </div>
                </div>
              </div>
              <h4 class="mt-8 text-sm font-black">{{ summary.areasTitle }}</h4>
              <div class="grid grid-cols-5 gap-2 mt-2">
                <div
                  v-for="tile in summary.areaTiles"
                  :key="tile.id"
                  class="p-2 text-center rounded-lg"
                  :class="bold ? 'text-white' : 'border border-slate-200'"
                  :style="bold ? { background: tile.solid } : undefined">
                  <AccountReportsAreaIcon
                    class="mx-auto"
                    :area-id="tile.id"
                    :on-colour="bold"
                    small />
                  <b class="block mt-1 text-[10px] truncate">{{ tile.name }}</b>
                  <b class="block text-sm"
                    >{{ tile.score
                    }}<span :class="['text-[9px]', bold ? 'text-white/60' : 'text-slate-400']"
                      >/{{ tile.maxScore }}</span
                    ></b
                  >
                </div>
              </div>
              <h4 class="mt-8 text-sm font-black">{{ summary.fixesTitle }}</h4>
              <ol class="mt-2 space-y-1.5 text-xs list-decimal list-inside text-slate-700">
                <li v-for="(fix, index) in summary.fixes" :key="index">{{ fix }}</li>
              </ol>
              <template v-if="summary.past">
                <h4 class="mt-6 text-sm font-black">{{ summary.past.title }}</h4>
                <div class="flex items-end gap-2 mt-2" data-testid="report-pdf-past">
                  <div
                    v-for="(point, index) in summary.past.points"
                    :key="index"
                    class="w-14 text-center">
                    <div
                      class="rounded"
                      :class="
                        index === summary.past.points.length - 1
                          ? 'bg-primary-500'
                          : 'bg-primary-100'
                      "
                      :style="{ height: `${Math.max(2, point.total * 0.6)}px` }" />
                    <b class="block text-xs">{{ point.total }}</b>
                    <span class="block text-[8px] text-slate-500">{{ point.label }}</span>
                  </div>
                </div>
              </template>
              <span class="flex-1" />
              <p class="pt-3 text-[10px] border-t text-slate-400 border-slate-200">
                {{ summary.footer }}
              </p>
            </div>
            <!-- page 2: the area cards -->
            <div
              v-else-if="cards"
              class="flex flex-col p-10 bg-white origin-top-left"
              style="width: 595px; height: 842px; transform: scale(0.5)"
              data-testid="report-pdf-page-2">
              <div :class="bandClass">
                <p class="text-sm font-black" :class="bold ? 'text-white' : 'text-primary-700'">
                  {{ brand }}
                </p>
                <p class="text-xs" :class="bold ? 'text-primary-100' : 'text-slate-500'">
                  {{ cards.pageLabel }}
                </p>
              </div>
              <h3 class="mt-5 text-base font-black">{{ cards.title }}</h3>
              <div class="grid grid-cols-2 gap-3 mt-3">
                <div
                  v-for="card in cards.cards"
                  :key="card.id"
                  class="p-3 rounded-xl"
                  :class="bold ? 'text-white' : 'border border-slate-200'"
                  :style="bold ? { background: card.solid } : undefined"
                  data-testid="report-pdf-card">
                  <div class="flex items-center gap-2">
                    <AccountReportsAreaIcon :area-id="card.id" :on-colour="bold" small />
                    <span class="flex-1 min-w-0">
                      <b class="block text-xs">{{ card.name }}</b>
                      <span
                        class="text-[9px] font-bold px-1.5 rounded-full"
                        :class="bold ? 'bg-white/20' : STRENGTH_CLASS[card.strength]"
                        >{{ card.strengthLabel }}</span
                      >
                    </span>
                    <b class="text-base"
                      >{{ card.score
                      }}<span :class="['text-[10px]', bold ? 'text-white/60' : 'text-slate-400']"
                        >/{{ card.maxScore }}</span
                      ></b
                    >
                  </div>
                  <AccountReportsSplitBar
                    class="mt-2"
                    thin
                    :segments="card.segments"
                    :report-style="style" />
                  <ul class="mt-2 space-y-1 text-[10px] leading-snug">
                    <li
                      v-for="(line, index) in card.highlights"
                      :key="`h${index}`"
                      class="flex gap-1.5">
                      <b class="shrink-0" :class="bold ? 'text-white' : 'text-positive-600'">✓</b>
                      <span>{{ line }}</span>
                    </li>
                    <li
                      v-for="(reason, index) in card.reasons"
                      :key="`r${index}`"
                      class="flex gap-1.5">
                      <b class="shrink-0" :class="bold ? 'text-white' : 'text-warning-500'">{{
                        $t('account.reports.area.lost', { points: reason.points })
                      }}</b>
                      <span :class="bold ? 'text-white/85' : 'text-slate-600'">{{
                        reason.text
                      }}</span>
                    </li>
                  </ul>
                </div>
              </div>
              <span class="flex-1" />
              <p class="pt-3 text-[10px] border-t text-slate-400 border-slate-200">
                {{ cards.footer }}
              </p>
            </div>
            <AccountReportsPathPdfPages v-else-if="pathLayout" :layout="pathLayout" :page="page" />
          </div>
        </div>
        <div class="flex-1 w-full min-w-0">
          <fieldset class="space-y-2">
            <legend class="mb-1 text-sm font-bold">
              {{ $t('account.reports.pdf.style-legend') }}
            </legend>
            <label
              v-for="option in REPORT_STYLES"
              :key="option"
              class="flex items-start gap-3 p-3 border cursor-pointer rounded-xl"
              :class="style === option ? 'border-primary-500 bg-primary-50' : 'border-slate-200'">
              <input
                v-model="style"
                type="radio"
                name="report-pdf-style"
                :value="option"
                class="mt-1 accent-primary-600"
                :data-testid="`report-pdf-style-${option}`" />
              <span>
                <span class="block text-sm font-semibold">{{
                  $t(`account.reports.style.${option}`)
                }}</span>
                <span class="block text-xs text-slate-500">{{
                  $t(`account.reports.pdf.${option}-description`)
                }}</span>
              </span>
            </label>
          </fieldset>
          <p class="mt-3 text-xs text-slate-500">
            {{ $t('account.reports.pdf.starts-on') }}
            <i18n-t keypath="account.reports.pdf.name-note" tag="span">
              <template #link>
                <NuxtLink
                  to="/account/settings#account"
                  class="font-bold underline text-primary-700"
                  >{{ $t('account.reports.pdf.name-note-link') }}</NuxtLink
                >
              </template>
            </i18n-t>
          </p>
          <p
            v-if="error"
            class="p-3 mt-3 text-sm font-semibold text-red-700 border border-red-200 rounded-xl bg-red-50"
            role="alert"
            data-testid="report-pdf-error">
            {{ error }}
          </p>
          <button
            type="button"
            class="inline-flex items-center justify-center w-full gap-2 px-4 py-3 mt-4 text-sm font-bold text-white rounded-xl bg-primary-600 hover:bg-primary-700 disabled:opacity-60"
            :disabled="downloading"
            data-testid="report-pdf-download"
            @click="$emit('download', style)">
            <DownloadIcon class="w-4 h-4" />
            {{
              downloading
                ? $t('account.reports.pdf.downloading')
                : $t('account.reports.pdf.download')
            }}
          </button>
        </div>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { Download as DownloadIcon, X as XIcon } from 'lucide-vue-next';
import type { PropType } from 'vue';
import { REPORT_STYLES } from '~~/shared/utils/reports';
import type {
  AreaStrength,
  CvScoreReportDetail,
  DefineYourPathReportDetail,
  ReportStyle
} from '~~/shared/utils/reports';
import { pathReportPdfLayout, reportPdfLayout } from '~~/shared/utils/reportPdfLayout';
import type { ConsumerCountry } from '~~/shared/utils/consumerAccount';
import { formatCurrency } from '~~/shared/utils/exchangeRate';
import { reportDate } from '~/helpers/reportView';

const props = defineProps({
  detail: {
    type: Object as PropType<CvScoreReportDetail | DefineYourPathReportDetail>,
    required: true
  },
  /** The account's country, for the date; a path report carries its own. */
  country: { type: String as PropType<ConsumerCountry>, default: 'uk' },
  initialStyle: { type: String as PropType<ReportStyle>, default: 'bold' },
  includePast: { type: Boolean, default: false },
  /** The PDF name, else the display name, else none. */
  name: { type: String as PropType<string | null>, default: null },
  downloading: { type: Boolean, default: false },
  error: { type: String as PropType<string | null>, default: null }
});
defineEmits<{ close: []; download: [style: ReportStyle] }>();

const { t } = useI18n();
const style = ref<ReportStyle>(props.initialStyle);
const page = ref(1);
const bold = computed(() => style.value === 'bold');

// one layout per kind of report (openspec paths-gaps-and-report), dated in the report's country
const dateCountry = computed(() =>
  props.detail.kind === 'define_your_path' ? props.detail.country : props.country
);
const formatDate = (iso: string): string => reportDate(iso, dateCountry.value);
const cvLayout = computed(() =>
  props.detail.kind === 'cv_score'
    ? reportPdfLayout(
        props.detail,
        {
          style: style.value,
          includePast: props.includePast,
          name: props.name,
          date: formatDate(new Date().toISOString()),
          formatDate
        },
        t
      )
    : null
);
const pathLayout = computed(() => {
  const detail = props.detail;
  return detail.kind === 'define_your_path'
    ? pathReportPdfLayout(
        detail,
        {
          style: style.value,
          name: props.name,
          date: formatDate(new Date().toISOString()),
          formatPay: (amount) => formatCurrency(amount, detail.currency)
        },
        t
      )
    : null;
});
// a CV score has two pages; a path report has as many as its plan needs (openspec paths-dive)
const pageTabs = computed(() =>
  Array.from({ length: pathLayout.value?.pages.length ?? 2 }, (_, index) => index + 1)
);
// a new style can make the plan shorter: stay on a page that's there
watch(pageTabs, (tabs) => {
  if (page.value > tabs.length) {
    page.value = tabs.length;
  }
});
const brand = computed(() => cvLayout.value?.brand ?? pathLayout.value?.brand ?? '');
const summary = computed(() => cvLayout.value?.pages[0]);
const cards = computed(() => cvLayout.value?.pages[1]);
const bandClass = computed(() =>
  bold.value
    ? 'flex items-center justify-between px-10 py-4 -mx-10 -mt-10 bg-primary-700'
    : 'flex items-center justify-between pb-3 border-b-2 border-primary-600'
);

const GLANCE_BG = {
  positive: 'bg-positive-50',
  warning: 'bg-warning-50',
  primary: 'bg-primary-50'
};
const GLANCE_FG = {
  positive: 'text-positive-700',
  warning: 'text-warning-800',
  primary: 'text-primary-700'
};
const STRENGTH_CLASS: Record<AreaStrength, string> = {
  strong: 'bg-positive-100 text-positive-700',
  good: 'bg-primary-100 text-primary-700',
  grow: 'bg-warning-100 text-warning-800'
};
</script>
