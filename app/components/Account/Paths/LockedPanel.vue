<template>
  <!-- The locked rest of Define Your Path (openspec define-your-path, Phase 6b): only the counts.
       The blurred rows are placeholder shapes; no locked job reaches the browser. 6d-2a (openspec
       paths-unlock) adds the 1-credit unlock beside them (board 2), with the balance, Top up when
       it's short and a verify-your-email notice. -->
  <section
    v-if="moreRoutes > 0"
    aria-labelledby="paths-unlock-title"
    class="grid gap-6 p-5 bg-white shadow-sm rounded-3xl md:p-6"
    :class="compact ? '' : 'md:grid-cols-[minmax(0,1.1fr)_minmax(0,1fr)]'"
    data-testid="paths-locked">
    <div v-if="!compact">
      <!-- shaped like real rows, greyed and blurred; the words are fixed filler that says it is
           hidden, never from the data (6c decisions) -->
      <div
        class="grid gap-2 select-none pointer-events-none blur-[3px] grayscale opacity-60"
        aria-hidden="true"
        data-testid="paths-locked-rows">
        <div
          v-for="row in 3"
          :key="row"
          class="flex items-center gap-3 px-4 py-3 border rounded-2xl border-slate-200"
          data-testid="paths-locked-row">
          <span class="px-2 py-0.5 text-xs rounded-full bg-slate-200">
            {{ $t('account.paths.locked.hidden-group') }}
          </span>
          <span class="flex-1 text-sm">{{ $t('account.paths.locked.hidden-title') }}</span>
          <b class="text-sm">{{ $t(`account.paths.locked.hidden-pay-${currency}`) }}</b>
        </div>
      </div>
      <p class="mt-3 font-black text-slate-900" data-testid="paths-locked-count">{{ count }}</p>
    </div>
    <div>
      <div class="flex items-center gap-3">
        <span
          class="grid w-10 h-10 rounded-full place-items-center bg-slate-100 text-slate-500 shrink-0">
          <LockIcon class="w-5 h-5" aria-hidden="true" />
        </span>
        <div>
          <h2 id="paths-unlock-title" class="text-lg font-black text-slate-900">
            {{ $t('account.paths.locked.title') }}
          </h2>
          <p v-if="compact" class="text-sm text-slate-600" data-testid="paths-locked-count">
            {{ count }}
          </p>
        </div>
      </div>
      <ul class="grid gap-2 mt-3 text-sm text-slate-700">
        <li v-for="perk in perks" :key="perk" class="flex gap-2">
          <CheckIcon class="w-4 h-4 mt-0.5 shrink-0 text-primary-600" aria-hidden="true" />
          {{ perk }}
        </li>
      </ul>
      <p
        v-if="!emailVerified"
        class="p-3 mt-4 text-sm border rounded-xl border-warning-200 bg-warning-50 text-warning-800"
        data-testid="paths-unlock-verify">
        {{ $t('account.paths.locked.verify') }}
      </p>
      <div
        v-else-if="short"
        class="flex flex-wrap items-center justify-between gap-3 p-3 mt-4 text-sm rounded-xl bg-warning-100 text-warning-800"
        data-testid="paths-unlock-short">
        <span class="font-bold">
          {{ $t('account.paths.locked.short', { count: cost }, cost) }}
        </span>
        <NuxtLink
          :to="topUpLink"
          class="px-3 py-1.5 text-xs font-bold text-white rounded-lg bg-warning-800 hover:bg-warning-900"
          data-testid="paths-unlock-top-up">
          {{ $t('account.paths.locked.top-up') }}
        </NuxtLink>
      </div>
      <button
        type="button"
        :disabled="!emailVerified || short || unlocking"
        class="px-5 mt-4 text-sm font-extrabold text-white min-h-12 rounded-xl bg-primary-600 hover:bg-primary-700 disabled:opacity-50"
        data-testid="paths-unlock"
        @click="emit('unlock')">
        {{
          unlocking
            ? $t('account.paths.locked.unlocking')
            : $t('account.paths.locked.unlock', { count: cost }, cost)
        }}
      </button>
      <p
        v-if="error"
        class="mt-2 text-sm font-semibold text-red-600"
        data-testid="paths-unlock-error">
        {{ error }}
      </p>
      <p class="mt-2 text-xs text-slate-500" data-testid="paths-unlock-balance">
        <template v-if="balance !== null">
          {{ $t('account.paths.locked.balance', { count: balance }, balance) }}
        </template>
        {{ $t('account.paths.locked.keeps') }}
      </p>
    </div>
  </section>
</template>

<script setup lang="ts">
import { Check as CheckIcon, Lock as LockIcon } from 'lucide-vue-next';
import type { PropType } from 'vue';

const props = defineProps({
  moreRoutes: { type: Number, required: true },
  moreEndJobs: { type: Number, required: true },
  /** Every route, the free five included, for "All 315 paths". */
  totalRoutes: { type: Number, required: true },
  /** The filler pay's symbol only: no figure is ever shown. */
  currency: { type: String as PropType<'GBP' | 'USD'>, default: 'GBP' },
  /** Under the web: no blurred rows, as the web's ghost boxes already show the shape. */
  compact: { type: Boolean, default: false },
  /** What the unlock costs: its price in force, from the credits the page loaded. */
  cost: { type: Number, required: true },
  /** Their balance; null until loaded, or when it couldn't be: Unlock stays open and the server
   * still refuses a short balance. */
  balance: { type: Number as PropType<number | null>, default: null },
  emailVerified: { type: Boolean, default: false },
  unlocking: { type: Boolean, default: false },
  error: { type: String, default: '' }
});

const emit = defineEmits<{ unlock: [] }>();

const { t } = useI18n();

// "780 more paths, to 34 different jobs"
const count = computed(() =>
  t('account.paths.locked.count', {
    routes: t('account.paths.locked.routes', { count: props.moreRoutes }, props.moreRoutes),
    jobs: t('account.paths.locked.jobs', { count: props.moreEndJobs }, props.moreEndJobs)
  })
);

const perks = computed(() => [
  t('account.paths.locked.perk-all', { count: props.totalRoutes }),
  t('account.paths.locked.perk-filters'),
  t('account.paths.locked.perk-choose')
]);

const short = computed(() => props.balance !== null && props.balance < props.cost);

// Top up comes back here with `?toppedUp=` (spend-credits)
const topUpLink = { path: '/account/credits', query: { returnTo: '/account/paths' }, hash: '#buy' };
</script>
