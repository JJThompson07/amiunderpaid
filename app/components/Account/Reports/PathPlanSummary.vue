<template>
  <!-- A dived path's plan in its report (openspec paths-dive): each move's rough time and its
       actions' summaries, with the plan page linked for the detail, rewrites and versions. Owner
       only, like the report's other plan data: the public page and share image never get it. -->
  <div class="p-4 mt-3 bg-white border rounded-2xl border-slate-200" data-testid="report-path-plan">
    <div class="flex flex-wrap items-center gap-2">
      <MapIcon class="w-4 h-4 text-primary-700" aria-hidden="true" />
      <h3 class="flex-1 text-sm font-black text-slate-900">
        {{ $t('account.reports.path.plan.title') }}
      </h3>
      <span class="text-xs text-slate-500">
        {{ $t('account.reports.path.plan.total-time', { time: plan.plan.totalTime }) }}
      </span>
    </div>
    <ol class="mt-3 space-y-3">
      <li v-for="(move, m) in plan.plan.moves" :key="m" data-testid="report-path-plan-move">
        <p class="text-sm font-bold text-slate-900">
          {{
            $t('account.reports.path.plan.move', {
              n: m + 1,
              total: plan.plan.moves.length,
              job: titleOf(move.soc)
            })
          }}
          <span class="font-normal text-slate-500"> · {{ move.roughTime }}</span>
        </p>
        <ul class="mt-1 space-y-1">
          <li
            v-for="(action, a) in move.actions"
            :key="a"
            class="flex items-start gap-2 text-sm text-slate-700">
            <span
              class="px-2 py-0.5 text-[11px] font-bold rounded-full shrink-0"
              :class="PATH_ACTION_STYLES[action.type].badge">
              {{ $t(`account.paths.dive.type.${action.type}`) }}
            </span>
            <span class="min-w-0">{{ action.summary }} · {{ action.time }}</span>
          </li>
        </ul>
      </li>
    </ol>
    <NuxtLink
      :to="`/account/paths/plan/${plan.diveId}`"
      class="inline-block mt-3 text-sm font-bold underline text-primary-700 hover:text-primary-800"
      data-testid="report-path-plan-link">
      {{ $t('account.reports.path.plan.link') }}
    </NuxtLink>
  </div>
</template>

<script setup lang="ts">
import { Map as MapIcon } from 'lucide-vue-next';
import type { PropType } from 'vue';
import { PATH_ACTION_STYLES } from '~/helpers/pathsView';
import type { ReportPathPlan } from '~~/shared/utils/reports';
import type { CareerPathStepView } from '~~/shared/utils/skills';

const props = defineProps({
  plan: { type: Object as PropType<ReportPathPlan>, required: true },
  /** The path's steps, for each move's job title: the AI never names the jobs. */
  steps: { type: Array as PropType<CareerPathStepView[]>, required: true }
});

const titleOf = (soc: string): string => props.steps.find((step) => step.soc === soc)?.title ?? '';
</script>
