<template>
  <!-- Keep going from a path's end job (openspec paths-gaps-and-report): that job's own top paths,
       asked for once per job (useCareerPaths keeps the answer) and shown inline, each of which can
       keep going in turn, up to `KEEP_GOING_MAX_DEPTH` deep. -->
  <div class="mt-4" data-testid="paths-keep-going">
    <button
      v-if="!open"
      type="button"
      class="inline-flex items-center gap-1.5 px-4 text-sm font-bold bg-white border min-h-11 rounded-xl border-slate-300 text-slate-900 hover:bg-slate-50"
      data-testid="paths-keep-going-button"
      @click="show">
      <CornerDownRightIcon class="w-4 h-4" aria-hidden="true" />
      {{ $t('account.paths.keep-going.button', { job: from.title }) }}
    </button>
    <div v-else class="pl-3 border-l-2 md:pl-4 border-primary-200">
      <div class="flex flex-wrap items-center gap-2 mb-3">
        <h3 class="flex-1 text-sm font-black text-slate-900">
          {{ $t('account.paths.keep-going.title', { job: from.title }) }}
        </h3>
        <button
          type="button"
          class="text-sm font-bold underline text-primary-700 hover:text-primary-800"
          data-testid="paths-keep-going-hide"
          @click="open = false">
          {{ $t('account.paths.keep-going.hide') }}
        </button>
      </div>
      <p v-if="loading" class="text-sm text-slate-500" data-testid="paths-keep-going-loading">
        {{ $t('account.paths.keep-going.loading') }}
      </p>
      <p
        v-else-if="error"
        class="text-sm font-semibold text-red-600"
        data-testid="paths-keep-going-error">
        {{ error }}
      </p>
      <p
        v-else-if="result?.status === 'no_links'"
        class="text-sm text-slate-600"
        data-testid="paths-keep-going-none">
        {{ $t('account.paths.keep-going.none', { job: from.title }) }}
      </p>
      <template v-else-if="result?.status === 'ready'">
        <p
          v-if="result.mayBeTopOfPath"
          class="flex items-start gap-2 p-3 mb-3 text-sm rounded-2xl bg-slate-100 text-slate-700"
          data-testid="paths-keep-going-top">
          <MountainIcon class="w-4 h-4 mt-0.5 shrink-0" aria-hidden="true" />
          {{ $t('account.paths.keep-going.top', { job: from.title }) }}
        </p>
        <AccountPathsPathList
          :paths="result.paths"
          :user-job-title="from.title"
          :user-pay="result.basePay"
          :currency="currency"
          :country="country"
          :show-key="false"
          :gaps="{
            start: { soc: from.soc, title: from.title },
            essentialSkills: result.essentialSkills,
            cvMatchedSkillIds
          }"
          :keep-going="depth + 1 < KEEP_GOING_MAX_DEPTH"
          :depth="depth + 1"
          :dives="dives"
          :dive-prefix="divePrefix" />
      </template>
    </div>
  </div>
</template>

<script setup lang="ts">
import { CornerDownRight as CornerDownRightIcon, Mountain as MountainIcon } from 'lucide-vue-next';
import type { PropType } from 'vue';
import type { DivePrefix } from '~/helpers/pathsView';
import type { ConsumerCountry } from '~~/shared/utils/consumerAccount';
import { KEEP_GOING_MAX_DEPTH } from '~~/shared/utils/skills';
import type { KeepGoingResponse } from '~~/shared/utils/skills';

const props = defineProps({
  from: { type: Object as PropType<{ soc: string; title: string }>, required: true },
  currency: { type: String as PropType<'GBP' | 'USD'>, required: true },
  country: { type: String as PropType<ConsumerCountry>, required: true },
  cvMatchedSkillIds: { type: Array as PropType<string[] | null>, default: null },
  depth: { type: Number, default: 0 },
  /** Their plans by route, passed on so these paths offer theirs (openspec paths-dive). */
  dives: {
    type: Object as PropType<Record<string, { diveId: string }> | null>,
    default: null
  },
  /** The route from their job to `from`, which these paths continue. */
  divePrefix: { type: Object as PropType<DivePrefix | null>, default: null }
});

const { keepGoing, actionError } = useCareerPaths();
const open = ref(false);
const loading = ref(false);
const error = ref('');
const result = ref<KeepGoingResponse | null>(null);

const show = async (): Promise<void> => {
  open.value = true;
  if (result.value) {
    return;
  }
  loading.value = true;
  error.value = '';
  try {
    result.value = await keepGoing(props.from.soc);
  } catch (failure) {
    error.value = actionError(failure);
  } finally {
    loading.value = false;
  }
};
</script>
