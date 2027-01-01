<template>
  <!-- A Define Your Path report (openspec paths-gaps-and-report), read live from its tree: the
       chosen path with pay, licence lines and skill gaps, the paths they kept (each with Remove;
       one that is also the chosen path shows once, under it), and the job's top five. A dived
       path shows its plan instead of Remove (openspec paths-dive). -->
  <div class="space-y-6" data-testid="report-path">
    <div class="flex flex-col gap-4 md:flex-row md:items-end md:justify-between">
      <div class="min-w-0">
        <p class="text-xs font-bold tracking-wide uppercase text-primary-700">
          {{ $t('account.reports.tools.define_your_path') }}
        </p>
        <h1 class="text-2xl font-black md:text-3xl text-slate-900" data-testid="report-title">
          {{ $t('account.reports.path.headline') }}
        </h1>
        <p class="mt-1 text-sm text-slate-500">
          {{
            detail.workAreaName
              ? $t('account.reports.path.subtitle', {
                  job: detail.jobGroupTitle,
                  area: detail.workAreaName
                })
              : $t('account.reports.path.subtitle-no-area', { job: detail.jobGroupTitle })
          }}
          · {{ reportDate(detail.report.updatedAt, detail.country) }}
        </p>
      </div>
      <div class="flex flex-wrap gap-2">
        <button
          type="button"
          class="inline-flex items-center gap-2 px-4 py-2 text-sm font-bold bg-white border rounded-xl border-slate-200 hover:border-primary-300"
          data-testid="report-download"
          @click="emit('download')">
          <DownloadIcon class="w-4 h-4" />{{ $t('account.reports.actions.download') }}
        </button>
        <button
          type="button"
          class="inline-flex items-center gap-2 px-4 py-2 text-sm font-bold text-white rounded-xl bg-primary-600 hover:bg-primary-700"
          data-testid="report-share"
          @click="emit('share')">
          <Share2Icon class="w-4 h-4" />{{ $t('account.reports.actions.share') }}
        </button>
      </div>
    </div>

    <p
      class="p-3 text-sm border rounded-2xl border-slate-200 bg-slate-50 text-slate-600"
      data-testid="report-path-tree-note">
      <template v-if="detail.isCurrentJobGroup">
        {{ $t('account.reports.path.current-note') }}
        <NuxtLink
          to="/account/paths"
          class="font-bold underline text-primary-700"
          data-testid="report-path-open">
          {{ $t('account.reports.path.open-paths') }}
        </NuxtLink>
      </template>
      <template v-else>
        {{ $t('account.reports.path.older-note', { job: detail.jobGroupTitle }) }}
      </template>
    </p>

    <section data-testid="report-path-chosen">
      <h2 class="mb-3 text-lg font-black text-slate-900">
        {{ $t('account.reports.path.chosen-title') }}
      </h2>
      <template v-if="detail.chosenPath">
        <AccountPathsPathList
          :paths="[detail.chosenPath]"
          :user-job-title="startTitle"
          :you-now="detail.isCurrentJobGroup"
          :user-pay="detail.userPay"
          :currency="detail.currency"
          :country="detail.country"
          :show-key="false"
          :gaps="gaps" />
        <AccountReportsPathPlanSummary
          v-if="detail.chosenPlan"
          :plan="detail.chosenPlan"
          :steps="detail.chosenPath.steps" />
        <div
          v-if="chosenIsKept && !detail.chosenPlan && !isPaidKept(detail.chosenPath)"
          class="flex flex-wrap items-center gap-3 mt-2 text-sm text-slate-600"
          data-testid="report-path-chosen-kept">
          <span class="inline-flex items-center gap-1.5 font-bold text-primary-700">
            <BookmarkIcon class="w-4 h-4" aria-hidden="true" />
            {{ $t('account.reports.path.also-kept') }}
          </span>
          <button
            type="button"
            :disabled="removingKey !== null"
            class="font-bold underline text-red-600 hover:text-red-700 disabled:opacity-40"
            data-testid="report-path-remove"
            @click="emit('remove', detail.chosenPath)">
            {{
              removingKey === pathKeyOf(detail.chosenPath)
                ? $t('account.reports.path.removing')
                : $t('account.reports.path.remove')
            }}
          </button>
        </div>
      </template>
      <p v-else class="text-sm text-slate-600" data-testid="report-path-chosen-empty">
        {{ $t('account.reports.path.chosen-empty') }}
      </p>
    </section>

    <section data-testid="report-path-kept">
      <h2 class="text-lg font-black text-slate-900">
        {{ $t('account.reports.path.kept-title') }}
        <span class="text-sm font-bold text-slate-500">
          {{
            $t('account.reports.path.kept-count', {
              count: freeKeptCount,
              max: MAX_KEPT_PATHS
            })
          }}
        </span>
      </h2>
      <p
        v-if="!kept.length"
        class="mt-2 text-sm text-slate-600"
        data-testid="report-path-kept-empty">
        {{
          detail.keptPaths.length
            ? $t('account.reports.path.kept-is-chosen')
            : $t('account.reports.path.kept-empty')
        }}
      </p>
      <div
        v-for="path in kept"
        :key="pathKeyOf(path)"
        class="mt-3"
        data-testid="report-path-kept-item">
        <AccountPathsPathList
          :paths="[path]"
          :user-job-title="startTitle"
          :you-now="detail.isCurrentJobGroup"
          :user-pay="detail.userPay"
          :currency="detail.currency"
          :country="detail.country"
          :show-key="false"
          :gaps="gaps" />
        <!-- a path with a plan, or kept with a comparison, stays kept: it was paid for, so there is
             no Remove -->
        <AccountReportsPathPlanSummary
          v-if="planOf(path)"
          :plan="planOf(path)!"
          :steps="path.steps" />
        <p
          v-else-if="isPaidKept(path)"
          class="inline-flex items-center gap-1.5 mt-2 text-sm font-bold text-secondary-800"
          data-testid="report-path-kept-by-compare">
          <ArrowLeftRightIcon class="w-4 h-4" aria-hidden="true" />
          {{ $t('account.reports.path.comparisons.kept-by-compare') }}
        </p>
        <button
          v-else
          type="button"
          :disabled="removingKey !== null"
          class="mt-2 text-sm font-bold underline text-red-600 hover:text-red-700 disabled:opacity-40"
          data-testid="report-path-remove"
          @click="emit('remove', path)">
          {{
            removingKey === pathKeyOf(path)
              ? $t('account.reports.path.removing')
              : $t('account.reports.path.remove')
          }}
        </button>
      </div>
      <p v-if="removeError" class="mt-2 text-sm font-semibold text-red-600" role="alert">
        {{ removeError }}
      </p>
    </section>

    <!-- detailed comparison summaries (openspec paths-compare): here only, never in the PDF, the
         share image or a public link -->
    <section v-if="detail.comparisons.length" data-testid="report-path-comparisons">
      <h2 class="text-lg font-black text-slate-900">
        {{ $t('account.reports.path.comparisons.title') }}
      </h2>
      <p class="mt-1 text-sm text-slate-600">{{ $t('account.reports.path.comparisons.intro') }}</p>
      <article
        v-for="comparison in detail.comparisons"
        :key="comparison.compareId"
        class="p-4 mt-3 bg-white border shadow-sm rounded-3xl border-violet-200 md:p-5"
        data-testid="report-path-comparison">
        <p class="flex flex-wrap items-center gap-2 text-sm">
          <span class="inline-flex items-center gap-1.5 font-bold">
            <span :class="BADGES.a" aria-hidden="true">A</span>{{ comparison.endTitleA }}
          </span>
          <span class="text-slate-400" aria-hidden="true">·</span>
          <span class="inline-flex items-center gap-1.5 font-bold">
            <span :class="BADGES.b" aria-hidden="true">B</span>{{ comparison.endTitleB }}
          </span>
          <span class="flex-1" />
          <span class="text-xs text-slate-500">
            {{
              $t(
                'account.reports.path.comparisons.versions',
                { count: comparison.versionCount },
                comparison.versionCount
              )
            }}
          </span>
        </p>
        <h3 class="mt-3 text-lg font-black leading-snug text-slate-900">
          {{ comparison.result.verdictHeadline }}
        </h3>
        <p class="mt-1 text-sm font-bold text-violet-800">
          {{
            comparison.result.betterFit === 'either'
              ? $t('account.reports.path.comparisons.either')
              : $t('account.reports.path.comparisons.better-fit', {
                  job:
                    comparison.result.betterFit === 'a'
                      ? comparison.endTitleA
                      : comparison.endTitleB
                })
          }}
        </p>
        <p class="mt-2 text-sm leading-relaxed text-slate-700">
          {{ comparison.result.verdictDetail }}
        </p>
        <div class="grid gap-3 mt-3 md:grid-cols-2">
          <div
            v-for="side in SIDES"
            :key="side"
            class="p-3 border rounded-2xl"
            :class="
              side === 'a'
                ? 'border-primary-200 bg-primary-50/50'
                : 'border-secondary-200 bg-secondary-50/50'
            ">
            <p class="flex items-center gap-1.5 text-sm font-extrabold">
              <span :class="BADGES[side]" aria-hidden="true">{{ side.toUpperCase() }}</span>
              {{ side === 'a' ? comparison.endTitleA : comparison.endTitleB }}
            </p>
            <p class="mt-2 text-xs font-extrabold text-slate-700">
              {{ $t('account.reports.path.comparisons.trade-offs') }}
            </p>
            <ul class="pl-5 text-sm list-disc text-slate-800">
              <li v-for="(point, p) in sideOf(comparison, side).tradeOffs" :key="p">{{ point }}</li>
            </ul>
            <p class="mt-2 text-xs font-extrabold text-slate-700">
              {{ $t('account.reports.path.comparisons.risks') }}
            </p>
            <ul class="pl-5 text-sm list-disc text-slate-800">
              <li v-for="(point, p) in sideOf(comparison, side).risksAndChecks" :key="p">
                {{ point }}
              </li>
            </ul>
          </div>
        </div>
        <NuxtLink
          v-if="detail.isCurrentJobGroup"
          :to="`/account/paths?compare=${encodeURIComponent(comparison.compareId)}`"
          class="inline-block mt-3 text-sm font-bold underline text-primary-700 hover:text-primary-800"
          data-testid="report-path-comparison-open">
          {{ $t('account.reports.path.comparisons.open') }}
        </NuxtLink>
      </article>
    </section>

    <section v-if="detail.topPaths.length" data-testid="report-path-top">
      <h2 class="mb-3 text-lg font-black text-slate-900">
        {{ $t('account.reports.path.top-title') }}
      </h2>
      <AccountPathsPathList
        :paths="detail.topPaths"
        :user-job-title="startTitle"
        :you-now="detail.isCurrentJobGroup"
        :user-pay="detail.userPay"
        :currency="detail.currency"
        :country="detail.country"
        :show-key="false"
        :gaps="gaps" />
    </section>

    <div class="flex justify-end">
      <button
        type="button"
        class="inline-flex items-center gap-2 text-sm font-bold text-red-600 hover:text-red-700"
        data-testid="report-delete"
        @click="emit('delete')">
        <Trash2Icon class="w-4 h-4" />{{ $t('account.reports.cv.delete') }}
      </button>
    </div>
  </div>
</template>

<script setup lang="ts">
import {
  ArrowLeftRight as ArrowLeftRightIcon,
  Bookmark as BookmarkIcon,
  Download as DownloadIcon,
  Share2 as Share2Icon,
  Trash2 as Trash2Icon
} from 'lucide-vue-next';
import type { PropType } from 'vue';
import { pathKeyOf } from '~/helpers/pathsView';
import { reportDate } from '~/helpers/reportView';
import type { CompareSide, PathCompareSideSummary } from '~~/shared/utils/pathCompare';
import type {
  DefineYourPathReportDetail,
  ReportPathComparison,
  ReportPathPlan
} from '~~/shared/utils/reports';
import { keptPathsBesidesChosen } from '~~/shared/utils/reportPdfLayout';
import { type CareerPathView, MAX_KEPT_PATHS, routeKey } from '~~/shared/utils/skills';

const props = defineProps({
  detail: { type: Object as PropType<DefineYourPathReportDetail>, required: true },
  /** The kept path being removed; every Remove waits for it. */
  removingKey: { type: String as PropType<string | null>, default: null },
  removeError: { type: String as PropType<string | null>, default: null }
});

const emit = defineEmits<{
  download: [];
  share: [];
  delete: [];
  remove: [path: CareerPathView];
}>();

// an older tree starts from that job group, not the job title they have now (6d-2b review)
const startTitle = computed(() =>
  props.detail.isCurrentJobGroup
    ? props.detail.jobTitle || props.detail.jobGroupTitle
    : props.detail.jobGroupTitle
);
const gaps = computed(() => ({
  start: { soc: props.detail.socCode, title: props.detail.jobGroupTitle },
  essentialSkills: props.detail.essentialSkills,
  cvMatchedSkillIds: props.detail.cvMatchedSkillIds
}));
const kept = computed(() =>
  keptPathsBesidesChosen(props.detail.keptPaths, props.detail.chosenPath)
);
// openspec paths-dive: a dived kept path's plan, and the five counts only the ones kept for free
const planOf = (path: CareerPathView): ReportPathPlan | null =>
  props.detail.keptPlans[routeKey(path.steps.map((step) => step.soc))] ?? null;
const chosenRoute = computed(() =>
  props.detail.chosenPath ? routeKey(props.detail.chosenPath.steps.map((step) => step.soc)) : null
);
// a path kept by a plan or a comparison (openspec paths-compare) isn't one of the five
const isPaidKept = (path: CareerPathView): boolean =>
  props.detail.paidKeptKeys.includes(routeKey(path.steps.map((step) => step.soc)));
const freeKeptCount = computed(
  () =>
    props.detail.keptPaths.filter((path) => {
      const key = routeKey(path.steps.map((step) => step.soc));
      return (
        !isPaidKept(path) &&
        !props.detail.keptPlans[key] &&
        !(props.detail.chosenPlan && key === chosenRoute.value)
      );
    }).length
);

const SIDES: readonly CompareSide[] = ['a', 'b'];
const BADGES: Record<CompareSide, string> = {
  a: 'inline-grid w-5 h-5 text-[11px] font-black text-white rounded-md place-items-center bg-primary-600',
  b: 'inline-grid w-5 h-5 text-[11px] font-black text-white rounded-md place-items-center bg-secondary-600'
};
// a summary is kept in the order it was first asked for, which its two end titles follow
const sideOf = (comparison: ReportPathComparison, side: CompareSide): PathCompareSideSummary =>
  side === 'a' ? comparison.result.pathA : comparison.result.pathB;
const chosenIsKept = computed(
  () => props.detail.chosenPath !== null && kept.value.length < props.detail.keptPaths.length
);
</script>
