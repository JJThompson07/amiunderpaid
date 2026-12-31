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
          v-if="chosenIsKept && !detail.chosenPlan"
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
        <!-- a path with a plan stays kept: it was paid for, so there is no Remove -->
        <AccountReportsPathPlanSummary
          v-if="planOf(path)"
          :plan="planOf(path)!"
          :steps="path.steps" />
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
  Bookmark as BookmarkIcon,
  Download as DownloadIcon,
  Share2 as Share2Icon,
  Trash2 as Trash2Icon
} from 'lucide-vue-next';
import type { PropType } from 'vue';
import { pathKeyOf } from '~/helpers/pathsView';
import { reportDate } from '~/helpers/reportView';
import type { DefineYourPathReportDetail, ReportPathPlan } from '~~/shared/utils/reports';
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
const freeKeptCount = computed(
  () =>
    props.detail.keptPaths.filter((path) => {
      const key = routeKey(path.steps.map((step) => step.soc));
      return (
        !props.detail.keptPlans[key] && !(props.detail.chosenPlan && key === chosenRoute.value)
      );
    }).length
);
const chosenIsKept = computed(
  () => props.detail.chosenPath !== null && kept.value.length < props.detail.keptPaths.length
);
</script>
