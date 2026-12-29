<template>
  <!-- The locked rest of Define Your Path (openspec define-your-path, Phase 6b): only the counts.
       The blurred rows are placeholder shapes; no locked job reaches the browser. 6d swaps the
       "coming soon" pill for the 1-credit unlock. -->
  <!-- compact, under the web (6c): the count and the pill alone, as the web's ghost boxes already
       show the shape of what's locked -->
  <section
    v-if="moreRoutes > 0 && compact"
    class="flex flex-wrap items-center gap-3 p-4 bg-white shadow-sm rounded-3xl md:px-5"
    data-testid="paths-locked">
    <span
      class="grid w-10 h-10 rounded-full place-items-center bg-slate-100 text-slate-500 shrink-0">
      <LockIcon class="w-5 h-5" aria-hidden="true" />
    </span>
    <div class="flex-1 min-w-48">
      <p class="font-black text-slate-900" data-testid="paths-locked-count">{{ count }}</p>
      <p class="text-sm text-slate-600">{{ $t('account.paths.locked.body') }}</p>
    </div>
    <p
      class="px-3 py-1 text-xs font-bold rounded-full bg-slate-100 text-slate-500"
      data-testid="paths-locked-soon">
      {{ $t('account.paths.locked.soon') }}
    </p>
  </section>
  <section
    v-else-if="moreRoutes > 0"
    class="relative overflow-hidden rounded-3xl"
    data-testid="paths-locked">
    <!-- shaped like real rows, greyed and blurred; the words are fixed filler that says it is
         hidden, never from the data (6c decisions) -->
    <div
      class="grid gap-3 p-4 select-none pointer-events-none blur-[3px] grayscale opacity-70"
      aria-hidden="true"
      data-testid="paths-locked-rows">
      <div
        v-for="row in 3"
        :key="row"
        class="flex items-center gap-3 p-4 bg-white rounded-3xl md:px-5"
        data-testid="paths-locked-row">
        <div class="flex-1 min-w-0">
          <span class="px-2.5 py-0.5 text-xs font-black rounded-full bg-slate-100 text-slate-500">
            {{ $t('account.paths.locked.hidden-group') }}
          </span>
          <p class="mt-1.5 text-sm text-slate-500">
            {{ $t('account.paths.locked.hidden-title') }} →
            <span class="text-base font-black text-slate-700">
              {{ $t('account.paths.locked.hidden-title') }}
            </span>
          </p>
        </div>
        <span class="font-black text-slate-700 shrink-0">
          {{ $t(`account.paths.locked.hidden-pay-${currency}`) }}
        </span>
      </div>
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
import type { PropType } from 'vue';

const props = defineProps({
  moreRoutes: { type: Number, required: true },
  moreEndJobs: { type: Number, required: true },
  /** The filler pay's symbol only: no figure is ever shown. */
  currency: { type: String as PropType<'GBP' | 'USD'>, default: 'GBP' },
  /** The count alone, with no blurred rows (under the web). */
  compact: { type: Boolean, default: false }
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
