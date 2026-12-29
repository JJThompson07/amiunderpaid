<template>
  <!-- The locked rest of Define Your Path (openspec define-your-path, Phase 6b): only the counts.
       The blurred rows are placeholder shapes; no locked job reaches the browser. 6d swaps the
       "coming soon" pill for the 1-credit unlock. -->
  <section
    v-if="moreRoutes > 0"
    class="relative overflow-hidden rounded-3xl"
    data-testid="paths-locked">
    <div class="grid gap-3 p-4 select-none blur-[3px] opacity-70" aria-hidden="true">
      <div v-for="row in 3" :key="row" class="h-24 bg-white rounded-2xl" />
    </div>
    <div
      class="absolute inset-0 grid p-4 place-items-center bg-gradient-to-b from-transparent to-secondary-100/80">
      <div class="max-w-sm p-5 text-center bg-white shadow-xl rounded-2xl">
        <span
          class="grid w-10 h-10 mx-auto rounded-full place-items-center bg-slate-100 text-slate-500">
          <LockIcon class="w-5 h-5" aria-hidden="true" />
        </span>
        <p class="mt-2 font-black text-slate-900" data-testid="paths-locked-count">
          {{ count }}
        </p>
        <p class="mt-1 text-sm text-slate-600">{{ $t('account.paths.locked.body') }}</p>
        <p
          class="inline-block px-3 py-1 mt-3 text-xs font-bold rounded-full bg-slate-100 text-slate-500"
          data-testid="paths-locked-soon">
          {{ $t('account.paths.locked.soon') }}
        </p>
      </div>
    </div>
  </section>
</template>

<script setup lang="ts">
import { Lock as LockIcon } from 'lucide-vue-next';

const props = defineProps({
  moreRoutes: { type: Number, required: true },
  moreEndJobs: { type: Number, required: true }
});

const { t } = useI18n();

// "780 more paths, to 34 different jobs"
const count = computed(() =>
  t('account.paths.locked.count', {
    routes: t('account.paths.locked.routes', { count: props.moreRoutes }, props.moreRoutes),
    jobs: t('account.paths.locked.jobs', { count: props.moreEndJobs }, props.moreEndJobs)
  })
);
</script>
