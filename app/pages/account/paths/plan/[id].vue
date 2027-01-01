<template>
  <AccountPageShell>
    <NuxtLink
      to="/account/paths"
      class="inline-flex items-center gap-1 text-sm font-bold text-primary-600 hover:text-primary-700"
      data-testid="dive-plan-back">
      <ArrowLeftIcon class="w-4 h-4" aria-hidden="true" />
      {{ $t('account.paths.dive.plan.back') }}
    </NuxtLink>

    <AmILoader v-if="!dive && !loadError" />
    <div
      v-else-if="loadError"
      role="alert"
      class="p-4 space-y-2 border border-red-100 rounded-xl bg-red-50"
      data-testid="dive-plan-error">
      <p class="text-sm font-bold text-red-600">{{ loadError }}</p>
      <button type="button" class="text-sm font-bold underline text-primary-700" @click="load">
        {{ $t('account.paths.dive.plan.retry') }}
      </button>
    </div>
    <AccountPathsDivePlanView
      v-else-if="dive"
      :dive="dive"
      :current-soc-code="profile?.socCode ?? null"
      :rewriting="rewriting"
      :extending="extending"
      :extend-options="extendOptions"
      :rewrite-cost="rewriteCost"
      :top-up="topUp"
      :busy="busy"
      :saving="saving"
      :error="actionError"
      @rewrite="rewrite"
      @extend="extend"
      @favourite="favourite" />
  </AccountPageShell>
</template>

<script setup lang="ts">
// One path's plan (openspec paths-dive): read with its versions, written again at the full price
// of the moves it covers (paths-dive-length), and a favourite picked for the report and its PDF. A
// rewrite runs as the same job as a first dive, so the toast follows it, and this page reads the
// plan again once it's ready. A part plan (paths-dive-length) is extended the same way, for the gap
// in price; a new price (409) shows at once, as the credits load again.
import { ArrowLeft as ArrowLeftIcon } from 'lucide-vue-next';
import { cvErrorReason } from '~/helpers/cvErrorMessage';
import { extendDiveOptions } from '~/helpers/pathsView';
import type { PathDiveDetailResponse } from '~~/shared/utils/pathDive';

definePageMeta({ middleware: ['consumer-enabled', 'consumer'] });
const { t } = useI18n();
useSeoMeta({ title: () => t('account.paths.dive.plan.meta-title'), robots: 'noindex, nofollow' });

const route = useRoute();
const { job, loadDive, setFavourite, startDive, errorMessage } = usePathDive();
const { loadProfile, profile } = useConsumerAccount();
const { costFor, loadCredits, toolCosts } = useConsumerCredits();

const id = computed(() => String(route.params.id ?? ''));
const dive = ref<PathDiveDetailResponse | null>(null);
const loadError = ref<string | null>(null);
const actionError = ref('');
// the action they were short of credits for: it offers Top up
const topUp = ref<'rewrite' | 'extend' | ''>('');
const saving = ref(false);

const load = async (): Promise<void> => {
  loadError.value = null;
  try {
    dive.value = await loadDive(id.value);
  } catch (error) {
    loadError.value = errorMessage(error);
  }
};

const writing = computed(() => job.value?.status === 'writing');
// set from the click, before the job answers: a second click can't send a second start
const starting = ref<'rewrite' | 'extend' | null>(null);
const writingThis = computed(() => writing.value && job.value?.diveId === id.value);
const rewriting = computed(
  () => starting.value === 'rewrite' || (writingThis.value && !job.value?.isExtend)
);
const extending = computed(
  () => starting.value === 'extend' || (writingThis.value && job.value?.isExtend === true)
);
const busy = computed(() => writing.value && job.value?.diveId !== id.value);

const rewriteCost = computed(() =>
  dive.value ? costFor('define_your_path_dive', dive.value.plannedMoves) : 0
);

const extendOptions = computed(() =>
  dive.value
    ? extendDiveOptions(dive.value.socs.length, dive.value.plannedMoves, toolCosts.value)
    : []
);

// the rewrite is saved: show its new version
watch(
  () => [job.value?.diveId, job.value?.status] as const,
  ([diveId, status], before) => {
    if (diveId === id.value && status === 'ready' && before?.[1] === 'writing') {
      void load();
    }
  }
);

const begin = async (
  kind: 'rewrite' | 'extend',
  input: Partial<Parameters<typeof startDive>[0]>
): Promise<void> => {
  if (!dive.value || starting.value) {
    return;
  }
  starting.value = kind;
  actionError.value = '';
  topUp.value = '';
  try {
    await startDive({
      socCode: dive.value.socCode,
      socs: dive.value.socs,
      segmentLengths: dive.value.segmentLengths,
      ...input
    });
  } catch (error) {
    actionError.value = errorMessage(error);
    topUp.value = cvErrorReason(error) === 'insufficient-credits' ? kind : '';
  } finally {
    starting.value = null;
  }
};

const rewrite = (): Promise<void> =>
  begin('rewrite', { rewrite: true, plannedMoves: dive.value?.plannedMoves });

const extend = (plannedMoves: number): Promise<void> =>
  begin('extend', {
    plannedMoves,
    extend: true,
    currentPlannedMoves: dive.value?.plannedMoves
  });

const favourite = async (version: number): Promise<void> => {
  saving.value = true;
  actionError.value = '';
  try {
    dive.value = await setFavourite(id.value, version);
  } catch (error) {
    actionError.value = errorMessage(error);
  } finally {
    saving.value = false;
  }
};

// no watch on the id: NuxtPage keys a page by its route's params, so another plan's address
// mounts this page afresh rather than reusing it
onMounted(() => {
  // today's prices, not ones read before a midnight price change on another page
  loadCredits(true).catch(() => undefined);
  void load();
  // the focus move follows their saved job
  if (!profile.value) {
    loadProfile().catch(() => undefined);
  }
});
</script>
