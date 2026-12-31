<template>
  <!-- "How do I get here?" on one path (openspec paths-dive): starts its plan for the price shown,
       or opens the plan it has. One plan is written at a time, so while one runs every other
       path's button says so, and this path's can't be bought twice. -->
  <div v-if="divable" class="flex flex-wrap items-center gap-2" data-testid="path-dive">
    <NuxtLink
      v-if="state.kind === 'ready'"
      :to="`/account/paths/plan/${state.diveId}`"
      class="inline-flex items-center gap-1.5 px-4 text-sm font-extrabold border-2 min-h-11 rounded-xl border-primary-600 text-primary-700 hover:bg-primary-50"
      data-testid="path-dive-open">
      <MapIcon class="w-4 h-4" aria-hidden="true" />
      {{ $t('account.paths.dive.see-plan') }}
    </NuxtLink>
    <button
      v-else
      type="button"
      :disabled="state.kind !== 'start' || starting"
      class="inline-flex items-center gap-2 px-4 text-sm font-extrabold text-white min-h-11 rounded-xl bg-primary-600 hover:bg-primary-700 disabled:opacity-60"
      data-testid="path-dive-start"
      @click="start">
      <LoaderCircle
        v-if="state.kind === 'writing' || starting"
        class="w-4 h-4 animate-spin motion-reduce:animate-none"
        aria-hidden="true" />
      <MapIcon v-else class="w-4 h-4" aria-hidden="true" />
      <template v-if="state.kind === 'writing' || starting">
        {{ $t('account.paths.dive.writing') }}
      </template>
      <template v-else-if="state.kind === 'busy'">
        {{ $t('account.paths.dive.busy') }}
      </template>
      <template v-else>
        {{ $t('account.paths.dive.button') }}
        <span class="px-2 py-0.5 text-xs rounded-full bg-white/20" data-testid="path-dive-cost">
          {{ $t('account.paths.dive.cost', { count: cost }, cost) }}
        </span>
      </template>
    </button>
    <p
      v-if="error"
      class="w-full text-sm font-semibold text-red-600"
      role="alert"
      data-testid="path-dive-error">
      {{ error }}
    </p>
  </div>
</template>

<script setup lang="ts">
import { LoaderCircle, Map as MapIcon } from 'lucide-vue-next';
import type { PropType } from 'vue';
import { canDiveRoute, diveButtonState } from '~/helpers/pathsView';

const props = defineProps({
  /** The whole route from their job, and its parts (the tree path, then each Keep going). */
  route: {
    type: Object as PropType<{ socs: string[]; segmentLengths: number[] }>,
    required: true
  },
  /** Their plans by route, from the paths page. */
  dives: { type: Object as PropType<Record<string, { diveId: string }>>, required: true }
});

const { job, startDive, errorMessage } = usePathDive();
const { costFor } = useConsumerCredits();
const { profile } = useConsumerAccount();

// a Keep going hop that comes back to a job on the route has no plan to offer
const divable = computed(() => canDiveRoute(props.route.socs, profile.value?.socCode ?? null));

const state = computed(() => diveButtonState(props.route.socs, props.dives, job.value));
const cost = computed(() => costFor('define_your_path_dive'));
const starting = ref(false);
const error = ref('');

const start = async (): Promise<void> => {
  starting.value = true;
  error.value = '';
  try {
    await startDive(props.route);
  } catch (failure) {
    error.value = errorMessage(failure);
  } finally {
    starting.value = false;
  }
};
</script>
