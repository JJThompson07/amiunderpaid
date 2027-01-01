<template>
  <AccountPageShell :breadcrumb-tail="breadcrumbTail">
    <AmILoader v-if="!detail && !loadError" />
    <div
      v-else-if="loadError"
      role="alert"
      class="p-4 space-y-2 border border-red-100 rounded-xl bg-red-50"
      data-testid="report-error">
      <p class="text-sm font-bold text-red-600">{{ loadError }}</p>
      <button type="button" class="text-sm font-bold underline text-primary-700" @click="load">
        {{ $t('account.reports.retry') }}
      </button>
    </div>

    <!-- the CV score: a dashboard report -->
    <template v-else-if="cv">
      <div class="flex flex-col gap-4 md:flex-row md:items-end md:justify-between">
        <div class="min-w-0">
          <p class="text-xs font-bold tracking-wide uppercase text-primary-700">
            {{ $t('account.reports.tools.cv_score') }}
          </p>
          <h1 class="text-2xl font-black md:text-3xl text-slate-900" data-testid="report-title">
            {{ $t('account.reports.cv.page-title', { total: cv.score.total }) }}
          </h1>
          <p class="mt-1 text-sm text-slate-500">
            {{
              cv.jobTitle
                ? $t('account.reports.cv.page-subtitle', {
                    job: cv.jobTitle,
                    band: bandName,
                    date: reportDate(cv.score.scoredAt, country)
                  })
                : $t('account.reports.cv.page-subtitle-band', {
                    band: bandName,
                    date: reportDate(cv.score.scoredAt, country)
                  })
            }}
          </p>
        </div>
        <div class="flex flex-wrap gap-2">
          <span
            class="inline-flex p-1 bg-white border rounded-xl border-slate-200"
            role="group"
            :aria-label="$t('account.reports.style.label')">
            <button
              v-for="option in REPORT_STYLES"
              :key="option"
              type="button"
              class="px-3 py-1 text-sm font-bold rounded-lg"
              :class="
                reportStyle === option
                  ? 'bg-primary-600 text-white'
                  : 'text-slate-600 hover:text-slate-900'
              "
              :aria-pressed="reportStyle === option"
              :data-testid="`report-style-${option}`"
              @click="setStyle(option)">
              {{ $t(`account.reports.style.${option}`) }}
            </button>
          </span>
          <button
            type="button"
            class="inline-flex items-center gap-2 px-4 py-2 text-sm font-bold bg-white border rounded-xl border-slate-200 hover:border-primary-300"
            data-testid="report-download"
            @click="openPdf">
            <DownloadIcon class="w-4 h-4" />{{ $t('account.reports.actions.download') }}
          </button>
          <button
            type="button"
            class="inline-flex items-center gap-2 px-4 py-2 text-sm font-bold text-white rounded-xl bg-primary-600 hover:bg-primary-700"
            data-testid="report-share"
            @click="shareOpen = true">
            <Share2Icon class="w-4 h-4" />{{ $t('account.reports.actions.share') }}
          </button>
        </div>
      </div>
      <p v-if="styleError" class="text-xs font-semibold text-red-600" role="alert">
        {{ $t('account.reports.style.save-error') }}
      </p>

      <div class="grid gap-6 lg:grid-cols-5">
        <section
          class="flex flex-col items-center min-w-0 p-6 text-center bg-white border shadow-xl lg:col-span-2 rounded-3xl border-slate-200">
          <div class="w-full max-w-64">
            <AccountReportsGauge :total="cv.score.total" />
          </div>
          <p class="-mt-2 text-sm font-bold text-primary-700" data-testid="report-verdict">
            {{ $t(`account.reports.verdict.${cvScoreVerdict(cv.score.total)}`) }}
          </p>
          <p v-if="change" class="mt-1 text-xs text-slate-500" data-testid="report-change">
            {{ change }}
          </p>
        </section>
        <section
          class="min-w-0 p-6 bg-white border shadow-xl lg:col-span-3 rounded-3xl border-slate-200">
          <h2 class="text-lg font-black">{{ $t('account.reports.glance.title') }}</h2>
          <AccountReportsAtAGlanceCard class="mt-3" :score="cv.score" />
          <label
            v-if="cv.pastScores.length > 1"
            class="flex items-start gap-3 p-3 mt-4 border rounded-xl border-slate-200">
            <input
              v-model="includePast"
              type="checkbox"
              class="mt-1 accent-primary-600"
              data-testid="report-include-past" />
            <span>
              <span class="block text-sm font-semibold">{{
                $t('account.reports.cv.include-past')
              }}</span>
              <span class="block text-xs text-slate-500">{{
                $t('account.reports.cv.include-past-note')
              }}</span>
            </span>
          </label>
          <div
            v-if="includePast && cv.pastScores.length > 1"
            class="mt-3"
            data-testid="report-past">
            <svg viewBox="0 0 300 80" class="w-full h-20" role="img" :aria-label="pastLabel">
              <polyline
                :points="pastPoints.map((point) => `${point.x},${point.y}`).join(' ')"
                fill="none"
                stroke="#1cabb0"
                stroke-width="3"
                stroke-linecap="round"
                stroke-linejoin="round" />
              <g fill="#14868d">
                <circle
                  v-for="(point, index) in pastPoints"
                  :key="index"
                  :cx="point.x"
                  :cy="point.y"
                  r="4" />
              </g>
              <g font-size="10" fill="#64748b" text-anchor="middle">
                <template v-for="(point, index) in pastPoints" :key="index">
                  <text
                    v-if="point.showLabel"
                    :x="point.x"
                    :y="point.y > 40 ? point.y - 8 : point.y + 16"
                    data-testid="report-past-label">
                    {{ point.label }}
                  </text>
                </template>
              </g>
            </svg>
          </div>
        </section>
      </div>

      <div
        class="flex flex-wrap items-center text-xs gap-x-4 gap-y-1 text-slate-500"
        data-testid="report-legend">
        <template v-if="reportStyle === 'bold'">
          <span class="inline-flex items-center gap-1.5"
            ><span class="w-3 h-3 rounded-sm bg-slate-700" />{{
              $t('account.reports.legend.bold-earned')
            }}</span
          >
          <span class="inline-flex items-center gap-1.5"
            ><span class="w-3 h-3 rounded-sm bg-slate-700/30" />{{
              $t('account.reports.legend.bold-missed')
            }}</span
          >
        </template>
        <template v-else>
          <span class="inline-flex items-center gap-1.5"
            ><span class="w-3 h-3 rounded-sm bg-primary-500" />{{
              $t('account.reports.legend.light-earned')
            }}</span
          >
          <span class="inline-flex items-center gap-1.5"
            ><span class="w-3 h-3 rounded-sm bg-warning-200 ring-1 ring-warning-500" />{{
              $t('account.reports.legend.light-missed')
            }}</span
          >
        </template>
      </div>
      <div class="grid gap-4 lg:grid-cols-2" data-testid="report-areas">
        <AccountReportsAreaCard
          v-for="area in cv.score.areas"
          :key="area.id"
          :area="area"
          :report-style="reportStyle" />
      </div>

      <div class="flex flex-wrap items-center justify-between gap-3">
        <NuxtLink
          to="/account/score"
          class="inline-flex items-center gap-1 text-sm font-bold text-primary-700"
          data-testid="report-fix-link">
          {{ $t('account.reports.cv.fix-link') }}<ChevronRightIcon class="w-4 h-4" />
        </NuxtLink>
        <button
          type="button"
          class="inline-flex items-center gap-2 text-sm font-bold text-red-600 hover:text-red-700"
          data-testid="report-delete"
          @click="deleteOpen = true">
          <Trash2Icon class="w-4 h-4" />{{ $t('account.reports.cv.delete') }}
        </button>
      </div>
    </template>

    <!-- Define Your Path: read live from its tree (openspec paths-gaps-and-report) -->
    <AccountReportsPathReport
      v-else-if="path"
      :detail="path"
      :removing-key="removingKey"
      :remove-error="removeError"
      @download="openPdf"
      @share="shareOpen = true"
      @delete="deleteOpen = true"
      @remove="removeKept" />

    <!-- a paid report: its versions -->
    <template v-else-if="paid">
      <div>
        <p class="text-xs font-bold tracking-wide uppercase text-secondary-700">
          {{ $t(`account.reports.tools.${paid.report.toolId}`) }}
        </p>
        <h1 class="text-2xl font-black md:text-3xl text-slate-900" data-testid="report-title">
          {{ paid.report.title }}
        </h1>
        <p class="mt-1 text-sm text-slate-500">
          {{
            $t('account.reports.versions.paid-summary', {
              credits: paid.report.paidCredits,
              depth: paid.report.paidDepth
                ? $t(`account.depths.${paid.report.paidDepth}.label`)
                : '',
              left: paid.regenerationsLeft
            })
          }}
        </p>
      </div>
      <AccountReportsVersionsView
        :detail="paid"
        :country="country"
        :busy="favouriteBusy"
        @favourite="makeFavourite"
        @share="shareOpen = true" />
      <p v-if="favouriteError" class="text-xs font-semibold text-red-600" role="alert">
        {{ favouriteError }}
      </p>
      <div class="flex justify-end">
        <button
          type="button"
          class="inline-flex items-center gap-2 text-sm font-bold text-red-600 hover:text-red-700"
          data-testid="report-delete"
          @click="deleteOpen = true">
          <Trash2Icon class="w-4 h-4" />{{ $t('account.reports.cv.delete') }}
        </button>
      </div>
    </template>

    <AccountReportsPdfModal
      v-if="pdfOpen && (cv || path)"
      :detail="(cv ?? path)!"
      :country="country"
      :initial-style="reportStyle"
      :include-past="includePast"
      :name="profile?.pdfName ?? profile?.displayName ?? null"
      :downloading="downloading"
      :error="pdfError"
      @close="pdfOpen = false"
      @download="download" />
    <AccountReportsShareModal
      v-if="shareOpen && detail"
      :detail="detail"
      :display-name="profile?.displayName ?? null"
      :origin="origin"
      :update="share"
      @close="shareOpen = false" />
    <AccountReportsDeleteModal
      v-if="deleteOpen && detail"
      :is-paid="detail.report.isPaid"
      :tool-id="detail.report.toolId"
      :deleting="deleting"
      :error="deleteError"
      @cancel="deleteOpen = false"
      @confirm="remove" />
  </AccountPageShell>
</template>

<script setup lang="ts">
// One report (openspec report-framework): the CV score as a dashboard, in Bold or Light (the
// choice saved on the account), with Download PDF, Share and Delete; a paid report shows its
// versions instead, and a Define Your Path report its chosen, kept and top paths.
import {
  ChevronRight as ChevronRightIcon,
  Download as DownloadIcon,
  Share2 as Share2Icon,
  Trash2 as Trash2Icon
} from 'lucide-vue-next';
import {
  cvScoreVerdict,
  DEFAULT_REPORT_STYLE,
  REPORT_STYLES,
  scoreChange
} from '~~/shared/utils/reports';
import type {
  CvScoreReportDetail,
  DefineYourPathReportDetail,
  PaidReportDetail,
  ReportDetailResponse,
  ReportSharingPatch,
  ReportStyle
} from '~~/shared/utils/reports';
import { pathKeyOf } from '~/helpers/pathsView';
import { pastChartPoints, reportDate } from '~/helpers/reportView';
import type { CareerPathView } from '~~/shared/utils/skills';

definePageMeta({ middleware: ['consumer-enabled', 'consumer'] });
const { t } = useI18n();
useSeoMeta({ title: () => t('account.reports.meta.report-title'), robots: 'noindex, nofollow' });

const route = useRoute();
const id = computed(() => String(route.params.id ?? ''));
const { profile, loadProfile, updateProfile } = useConsumerAccount();
const {
  cachedReport,
  deleteReport,
  downloadPdf,
  errorMessage,
  loadReport,
  removeKeptPath,
  setFavouriteVersion,
  updateSharing
} = useConsumerReports();

const detail = ref<ReportDetailResponse | null>(cachedReport(id.value));
const loadError = ref<string | null>(null);
const includePast = ref(false);
const styleChoice = ref<ReportStyle | null>(null);
const styleError = ref(false);
const pdfOpen = ref(false);
const shareOpen = ref(false);
const deleteOpen = ref(false);
const downloading = ref(false);
const pdfError = ref<string | null>(null);
const deleting = ref(false);
const deleteError = ref<string | null>(null);
const favouriteBusy = ref(false);
const favouriteError = ref<string | null>(null);
const origin = ref('');

const cv = computed((): CvScoreReportDetail | null =>
  detail.value?.kind === 'cv_score' ? detail.value : null
);
// the breadcrumb ends in the report's own heading, once it's loaded (openspec account-navigation)
const breadcrumbTail = computed((): string | null => {
  if (cv.value) {
    return t('account.reports.cv.page-title', { total: cv.value.score.total });
  }
  if (path.value) {
    return t('account.reports.path.headline');
  }
  return paid.value?.report.title ?? null;
});
const paid = computed((): PaidReportDetail | null =>
  detail.value?.kind === 'paid' ? detail.value : null
);
const path = computed((): DefineYourPathReportDetail | null =>
  detail.value?.kind === 'define_your_path' ? detail.value : null
);
// dates in the account's country (openspec paths-gaps-and-report)
const country = computed(() => profile.value?.country ?? 'uk');

const removingKey = ref<string | null>(null);
const removeError = ref<string | null>(null);
const removeKept = async (kept: CareerPathView): Promise<void> => {
  if (!path.value) {
    return;
  }
  removingKey.value = pathKeyOf(kept);
  removeError.value = null;
  try {
    await removeKeptPath(
      id.value,
      path.value.socCode,
      kept.steps.map((step) => step.soc)
    );
    detail.value = cachedReport(id.value) ?? detail.value;
  } catch (error) {
    removeError.value = errorMessage(error);
  } finally {
    removingKey.value = null;
  }
};
const reportStyle = computed<ReportStyle>(
  () => styleChoice.value ?? profile.value?.reportStyle ?? DEFAULT_REPORT_STYLE
);
const bandName = computed(() =>
  cv.value ? t(`account.cv-profile.band.names.${cv.value.band}`) : ''
);

const change = computed(() => {
  const found = cv.value ? scoreChange(cv.value.pastScores) : null;
  if (!found) {
    return null;
  }
  const direction = found.change > 0 ? 'up' : found.change < 0 ? 'down' : 'same';
  return t(`account.reports.change.${direction}`, {
    points: Math.abs(found.change),
    previous: found.previous.total,
    date: reportDate(found.previous.scoredAt, country.value)
  });
});

const pastPoints = computed(() => pastChartPoints(cv.value?.pastScores ?? [], t, country.value));
const pastLabel = computed(() => pastPoints.value.map((point) => point.label).join(', '));

const load = async (): Promise<void> => {
  loadError.value = null;
  try {
    detail.value = await loadReport(id.value);
  } catch (error) {
    loadError.value = errorMessage(error);
  }
};

const setStyle = async (option: ReportStyle): Promise<void> => {
  styleChoice.value = option;
  styleError.value = false;
  if (profile.value?.reportStyle === option) {
    return;
  }
  try {
    await updateProfile({ reportStyle: option });
  } catch {
    // the page keeps the choice; it just won't be remembered
    styleError.value = true;
  }
};

const openPdf = (): void => {
  pdfError.value = null;
  pdfOpen.value = true;
};

const download = async (option: ReportStyle): Promise<void> => {
  downloading.value = true;
  pdfError.value = null;
  try {
    await downloadPdf(id.value, { style: option, includePast: includePast.value });
    pdfOpen.value = false;
  } catch (error) {
    pdfError.value = errorMessage(error);
  } finally {
    downloading.value = false;
  }
};

const share = async (patch: ReportSharingPatch): Promise<void> => {
  try {
    const sharing = await updateSharing(id.value, patch);
    const { favouriteVersion: _favourite, ...rest } = sharing;
    if (detail.value) {
      detail.value = { ...detail.value, sharing: rest } as ReportDetailResponse;
    }
    void _favourite;
  } catch (error) {
    throw new Error(errorMessage(error));
  }
};

const makeFavourite = async (version: number): Promise<void> => {
  favouriteBusy.value = true;
  favouriteError.value = null;
  try {
    await setFavouriteVersion(id.value, version);
    detail.value = cachedReport(id.value) ?? detail.value;
  } catch (error) {
    favouriteError.value = errorMessage(error);
  } finally {
    favouriteBusy.value = false;
  }
};

const remove = async (): Promise<void> => {
  deleting.value = true;
  deleteError.value = null;
  try {
    await deleteReport(id.value);
    deleteOpen.value = false;
    await navigateTo('/account/reports');
  } catch (error) {
    deleteError.value = errorMessage(error);
  } finally {
    deleting.value = false;
  }
};

onMounted(() => {
  origin.value = window.location.origin;
  void load();
  if (!profile.value) {
    loadProfile().catch(() => undefined);
  }
});
</script>
