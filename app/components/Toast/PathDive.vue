<template>
  <ToastGeneric
    :model-value="show && visible"
    :duration="0"
    direction="bottom"
    bg-classes="bg-white border-slate-200"
    z-index-class="z-[110]"
    :position-classes="positionClasses">
    <div
      v-if="job"
      role="status"
      aria-live="polite"
      class="flex items-start gap-3"
      data-testid="path-dive-toast">
      <div
        :class="[
          'shrink-0 w-9 h-9 rounded-xl flex items-center justify-center text-white',
          job.status === 'failed' ? 'bg-warning-600' : 'bg-primary-600'
        ]">
        <LoaderCircle
          v-if="job.status === 'writing'"
          class="w-5 h-5 animate-spin motion-reduce:animate-none"
          aria-hidden="true" />
        <CircleCheck v-else-if="job.status === 'ready'" class="w-5 h-5" aria-hidden="true" />
        <CircleAlert v-else class="w-5 h-5" aria-hidden="true" />
      </div>

      <div class="flex-1 min-w-0">
        <template v-if="job.status === 'writing'">
          <h3 class="text-sm font-bold text-slate-900">
            {{ writingTitle }}
          </h3>
          <p class="mt-0.5 text-sm text-slate-600" data-testid="path-dive-stage">
            {{ stageLabel }}
          </p>
          <div
            class="mt-2 h-2 rounded-full bg-slate-100 overflow-hidden"
            role="progressbar"
            :aria-label="$t('account.paths.dive.toast.progress')"
            aria-valuemin="0"
            aria-valuemax="100"
            :aria-valuenow="progress">
            <div
              class="h-full rounded-full bg-primary-600 transition-all duration-500"
              :style="{ width: `${progress}%` }" />
          </div>
          <div class="mt-1.5 flex justify-between gap-2 text-xs text-slate-500">
            <span>{{
              $t('account.paths.dive.toast.step', { n: stageNumber, total: STAGES })
            }}</span>
            <span data-testid="path-dive-time-left">{{ timeLeft }}</span>
          </div>
          <p class="mt-2 text-xs text-slate-500">{{ $t('account.paths.dive.toast.keep-using') }}</p>
        </template>

        <template v-else-if="job.status === 'ready'">
          <h3 class="text-sm font-bold text-slate-900">
            {{
              compare
                ? $t('account.paths.compare.toast.ready-title')
                : $t('account.paths.dive.toast.ready-title')
            }}
          </h3>
          <p class="mt-0.5 text-sm text-slate-600">
            {{
              compare
                ? $t('account.paths.compare.toast.ready-message', compare)
                : $t('account.paths.dive.toast.ready-message', { job: job.endJobTitle })
            }}
          </p>
          <NuxtLink
            :to="openLink"
            class="mt-3 block w-full px-3 py-2 text-center text-sm font-bold text-white rounded-lg bg-primary-600 hover:bg-primary-700 transition-colors shadow-md"
            data-testid="path-dive-see-plan"
            @click="onDismiss">
            {{
              compare ? $t('account.paths.compare.toast.see') : $t('account.paths.dive.see-plan')
            }}
          </NuxtLink>
        </template>

        <template v-else>
          <h3 class="text-sm font-bold text-slate-900">
            {{ $t('account.paths.dive.toast.failed-title') }}
          </h3>
          <p class="mt-0.5 text-sm text-slate-600">
            {{ $t('account.paths.dive.toast.failed-message') }}
          </p>
          <p v-if="retryError" class="mt-2 text-sm text-negative-700" role="alert">
            {{ retryError }}
          </p>
          <button
            type="button"
            class="mt-3 block w-full px-3 py-2 text-center text-sm font-bold text-white rounded-lg bg-primary-600 hover:bg-primary-700 transition-colors shadow-md disabled:opacity-60"
            :disabled="retrying"
            data-testid="path-dive-retry"
            @click="onRetry">
            {{ $t('account.paths.dive.toast.try-again') }}
          </button>
        </template>
      </div>

      <button
        type="button"
        class="shrink-0 -m-2 p-2 text-slate-400 hover:text-slate-600 transition-colors"
        data-testid="path-dive-close"
        @click="job.status === 'writing' ? hide() : onDismiss()">
        <span class="sr-only">{{
          job.status === 'writing' ? $t('account.paths.dive.toast.hide') : $t('common.close')
        }}</span>
        <X class="w-5 h-5" aria-hidden="true" />
      </button>
    </div>
  </ToastGeneric>
</template>

<script setup lang="ts">
// The path dive's toast (openspec paths-dive, design §4): it follows the signed-in user from page
// to page while their plan is written, over the real stages the server records, then turns into
// "Your plan is ready" or "You haven't been charged". Hiding it doesn't stop the plan. Bottom right
// on a computer; across the bottom on a phone, lifted over the cookie banner while it shows.
import { CircleAlert, CircleCheck, LoaderCircle, X } from 'lucide-vue-next';
import { useCurrentUser } from 'vuefire';
import { PATH_DIVE_STAGE_PROGRESS, PATH_DIVE_STAGES } from '~~/shared/utils/pathDive';
import { usAccountsActive } from '~~/shared/utils/usAccounts';

const STAGES = PATH_DIVE_STAGES.length;

const user = useCurrentUser();
const { locale, t } = useI18n();
const { isAdmin, isRoleLoading } = useUserRole();
const { analyticsConsent } = useAnalytics();
const { job, visible, secondsLeft, loadStatus, retry, hide, dismiss, errorMessage } = usePathDive();
const config = useRuntimeConfig().public;
const enabled = config.consumerAccountsEnabled === true;
const usOn = usAccountsActive(config);

const show = computed(
  () =>
    enabled &&
    Boolean(user.value) &&
    (usOn || locale.value !== 'en-US') &&
    !isAdmin.value &&
    !isRoleLoading.value
);

// one read when they arrive signed in (or sign in), then usePathDive polls while it's written
watch(
  [show, (): string | undefined => user.value?.uid],
  ([visibleNow, uid]): void => {
    if (visibleNow && uid) {
      // no toast rather than an error: the paths page shows the plan's state too
      loadStatus().catch(() => undefined);
    }
  },
  { immediate: true }
);

// the cookie banner sits along the bottom of every screen until it is answered, taller from sm up
const positionClasses = computed(() =>
  [
    'left-4 right-4 sm:left-auto sm:right-6 sm:w-full sm:max-w-sm',
    analyticsConsent.value === null || analyticsConsent.value === undefined
      ? 'bottom-28 sm:bottom-36'
      : 'bottom-4 sm:bottom-6'
  ].join(' ')
);

const stageNumber = computed(() =>
  job.value?.stage ? PATH_DIVE_STAGES.indexOf(job.value.stage) + 1 : 1
);
const progress = computed(() =>
  Math.round((job.value?.stage ? PATH_DIVE_STAGE_PROGRESS[job.value.stage] : 0.1) * 100)
);

// a detailed comparison (openspec paths-compare) shares the toast: its two end jobs, its own words
const compare = computed(() => {
  const routes = job.value?.kind === 'compare' ? job.value.compare : null;
  return routes ? { a: routes.endTitleA, b: routes.endTitleB } : null;
});
const writingTitle = computed(() => {
  if (compare.value) {
    return t('account.paths.compare.toast.writing-title', compare.value);
  }
  return t(
    job.value?.isExtend
      ? 'account.paths.dive.toast.extending-title'
      : 'account.paths.dive.toast.writing-title',
    { job: job.value?.endJobTitle ?? '' }
  );
});
const openLink = computed(() =>
  compare.value
    ? `/account/paths?compare=${encodeURIComponent(job.value?.diveId ?? '')}`
    : `/account/paths/plan/${job.value?.diveId ?? ''}`
);

// a user with no confirmed CV (or no consent to an AI reading it) is never told it's being read
const stageLabel = computed(() => {
  const stage = job.value?.stage ?? 'reading_cv';
  if (stage === 'reading_cv') {
    if (job.value?.usesCvProfile === true) {
      return t('account.paths.dive.toast.stage.reading_cv');
    }
    return compare.value
      ? t('account.paths.compare.toast.stage.reading_jobs')
      : t('account.paths.dive.toast.stage.reading_jobs');
  }
  if (stage === 'writing_actions' && compare.value) {
    return t('account.paths.compare.toast.stage.writing');
  }
  return t(`account.paths.dive.toast.stage.${stage}`);
});

const timeLeft = computed(() => {
  const seconds = secondsLeft.value;
  if (seconds === null || seconds <= 10) {
    return t('account.paths.dive.toast.almost-done');
  }
  // 55 and up rounds to a minute, so it says one
  if (seconds < 55) {
    // to the nearest 10, so it doesn't tick every poll
    const rounded = Math.round(seconds / 10) * 10;
    return t('account.paths.dive.toast.seconds-left', { count: rounded }, rounded);
  }
  const minutes = Math.ceil(seconds / 60);
  return t('account.paths.dive.toast.minutes-left', { count: minutes }, minutes);
});

const retrying = ref(false);
const retryError = ref<string | null>(null);
// the toast stays mounted from page to page: a refused retry belongs to its own job only
watch(
  () => [job.value?.jobId, job.value?.status] as const,
  () => {
    retryError.value = null;
  }
);
const onRetry = async (): Promise<void> => {
  retrying.value = true;
  retryError.value = null;
  try {
    await retry();
  } catch (error) {
    retryError.value = errorMessage(error);
  } finally {
    retrying.value = false;
  }
};

const onDismiss = (): void => {
  // closed at once; a lost answer only means it shows again on the next page
  dismiss().catch(() => undefined);
};
</script>
