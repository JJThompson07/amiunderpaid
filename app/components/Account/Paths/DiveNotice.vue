<template>
  <!-- A plan being written, or ready and not yet opened (openspec paths-dive): on the dashboard and
       the paths page, so a plan that finished after they left the site is waiting when they come
       back. It reads the toast's job; opening the plan dismisses both. -->
  <div
    v-if="notice"
    class="flex flex-wrap items-center gap-3 p-4 border shadow-sm rounded-2xl"
    :class="notice.ready ? 'border-primary-200 bg-primary-50' : 'border-slate-200 bg-white'"
    role="status"
    data-testid="path-dive-notice">
    <span
      class="grid text-white w-9 h-9 rounded-xl place-items-center shrink-0"
      :class="notice.ready ? 'bg-primary-600' : 'bg-slate-500'">
      <MapIcon v-if="notice.ready" class="w-5 h-5" aria-hidden="true" />
      <LoaderCircle
        v-else
        class="w-5 h-5 animate-spin motion-reduce:animate-none"
        aria-hidden="true" />
    </span>
    <p class="flex-1 text-sm font-bold text-slate-900 min-w-48">
      {{ message }}
    </p>
    <NuxtLink
      v-if="notice.ready"
      :to="notice.to"
      class="px-4 py-2 text-sm font-extrabold text-white rounded-xl bg-primary-600 hover:bg-primary-700"
      data-testid="path-dive-notice-open"
      @click="dismiss().catch(() => undefined)">
      {{
        notice.compare ? $t('account.paths.compare.toast.see') : $t('account.paths.dive.see-plan')
      }}
    </NuxtLink>
  </div>
</template>

<script setup lang="ts">
import { LoaderCircle, Map as MapIcon } from 'lucide-vue-next';

const { t } = useI18n();
const { job, dismiss } = usePathDive();

const notice = computed(() => {
  const current = job.value;
  if (
    !current ||
    current.status === 'failed' ||
    (current.status === 'ready' && current.dismissed)
  ) {
    return null;
  }
  // a detailed comparison (openspec paths-compare) waits here too, and opens on this page
  const compare =
    current.kind === 'compare' && current.compare
      ? { a: current.compare.endTitleA, b: current.compare.endTitleB }
      : null;
  return {
    ready: current.status === 'ready',
    job: current.endJobTitle,
    compare,
    to: compare
      ? `/account/paths?compare=${encodeURIComponent(current.diveId)}`
      : `/account/paths/plan/${current.diveId}`
  };
});

const message = computed(() => {
  const value = notice.value;
  if (!value) {
    return '';
  }
  if (value.compare) {
    return value.ready
      ? t('account.paths.compare.notice.ready', value.compare)
      : t('account.paths.compare.notice.writing', value.compare);
  }
  return value.ready
    ? t('account.paths.dive.notice.ready', { job: value.job })
    : t('account.paths.dive.notice.writing', { job: value.job });
});
</script>
