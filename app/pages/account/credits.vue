<template>
  <AccountPageShell>
    <NuxtLink
      to="/account"
      class="inline-flex items-center gap-1 text-sm font-bold text-primary-600 hover:text-primary-700"
      data-testid="credits-back">
      <ArrowLeftIcon class="w-4 h-4" />
      {{ $t('account.credits.back') }}
    </NuxtLink>
    <div>
      <h1 class="text-3xl font-black tracking-tight text-slate-900">
        {{ $t('account.credits.title') }}
      </h1>
      <p class="mt-1 text-slate-600">{{ $t('account.credits.subtitle') }}</p>
    </div>

    <AccountVerifyEmail v-if="user && !emailVerified" @verified="onVerified" />

    <!-- the return from checkout: the webhook adds the credits, never this page -->
    <div
      v-if="checkout === 'adding'"
      role="status"
      class="flex items-center gap-3 p-4 text-sm font-bold border rounded-2xl bg-secondary-50 border-secondary-200 text-secondary-700"
      data-testid="credits-checkout-adding">
      <LoaderIcon class="w-5 h-5 animate-spin" aria-hidden="true" />
      {{ $t('account.credits.checkout.adding') }}
    </div>
    <div
      v-else-if="checkout === 'added'"
      role="status"
      class="flex items-center gap-3 p-4 text-sm font-bold border rounded-2xl bg-positive-50 border-positive-100 text-positive-700"
      data-testid="credits-checkout-added">
      <CheckIcon class="w-5 h-5" aria-hidden="true" />
      {{ $t('account.credits.checkout.added', { count: addedCredits }) }}
    </div>
    <div
      v-else-if="checkout === 'slow'"
      role="status"
      class="flex flex-wrap items-center justify-between gap-3 p-4 text-sm font-bold border rounded-2xl bg-secondary-50 border-secondary-200 text-secondary-700"
      data-testid="credits-checkout-slow">
      <span>{{ $t('account.credits.checkout.slow') }}</span>
      <button
        type="button"
        class="px-3 py-1.5 text-xs font-bold text-white rounded-lg bg-secondary-600 hover:bg-secondary-700"
        data-testid="credits-checkout-check-again"
        @click="startPolling">
        {{ $t('account.credits.checkout.check-again') }}
      </button>
    </div>
    <div
      v-else-if="checkout === 'cancelled'"
      role="status"
      class="p-4 text-sm font-bold border rounded-2xl bg-slate-50 border-slate-200 text-slate-600"
      data-testid="credits-checkout-cancelled">
      {{ $t('account.credits.checkout.cancelled') }}
    </div>

    <AmILoader v-if="!gauge && !loadError" />
    <div
      v-else-if="!gauge"
      role="alert"
      class="flex flex-wrap items-center justify-between gap-3 p-4 text-sm font-bold text-red-600 border border-red-100 rounded-xl bg-red-50"
      data-testid="credits-load-error">
      <span>{{ $t('account.credits.load-failed') }}</span>
      <button
        type="button"
        class="px-3 py-1.5 text-xs font-bold text-white bg-red-600 rounded-lg hover:bg-red-700"
        @click="load">
        {{ $t('account.credits.retry') }}
      </button>
    </div>
    <template v-else>
      <!-- the gauge beside the bundles from 900px, stacked below it -->
      <div class="grid gap-6 min-[900px]:grid-cols-3">
        <AccountCreditsFuelGaugeCard :gauge="gauge" />
        <AccountCreditsBuyBundlesCard
          class="min-[900px]:col-span-2"
          :can-buy="emailVerified"
          :return-to="returnTo" />
      </div>
      <AccountCreditsWhatCreditsAreForCard />
      <AccountCreditsHistoryCard :entries="entries" />
    </template>
  </AccountPageShell>
</template>

<script setup lang="ts">
import { ArrowLeftIcon, CheckIcon, LoaderIcon } from 'lucide-vue-next';
import { useCurrentUser } from 'vuefire';
import { safeConsumerReturnPath } from '~~/shared/utils/credits';

// The credits page (openspec credits, design §3, §6). UK only, like every account page. With
// `?returnTo=` (spend-credits), a purchase sends the user back to the page they topped up from
// once the credits are in; only one of our own `/account/…` paths is ever followed.
definePageMeta({ country: 'uk', middleware: ['consumer-enabled', 'consumer'] });
const { t } = useI18n();
useSeoMeta({ title: () => t('account.credits.meta.title'), robots: 'noindex, nofollow' });

const user = useCurrentUser();
const route = useRoute();
const { entries, gauge, loadCredits } = useConsumerCredits();

// the user object isn't reactive to reload(), so a verification here is tracked separately
const verifiedHere = ref(false);
const emailVerified = computed(() => verifiedHere.value || user.value?.emailVerified === true);
const loadError = ref(false);

const load = async (): Promise<void> => {
  loadError.value = false;
  try {
    // forced, so a newly verified email gets its welcome credits and the balance is current
    await loadCredits(true);
  } catch {
    loadError.value = true;
  }
};

const onVerified = (): void => {
  verifiedHere.value = true;
  void load();
};

// --- the return from checkout ---------------------------------------------------------------------

const POLL_INTERVAL_MS = 1500;
const POLL_ATTEMPTS = 15;
type CheckoutState = 'adding' | 'added' | 'slow' | 'cancelled' | null;
const checkout = ref<CheckoutState>(null);
const addedCredits = ref(0);
const returnTo = computed(() => safeConsumerReturnPath(route.query.returnTo));
const sessionId = computed(() => {
  const value = route.query.session_id;
  return typeof value === 'string' && /^cs_[A-Za-z0-9_]+$/.test(value) ? value : null;
});
let timer: ReturnType<typeof setTimeout> | null = null;
let attempts = 0;
// cleared on leaving: an ask still in flight then schedules no more
let active = true;

const stopPolling = (): void => {
  if (timer) {
    clearTimeout(timer);
    timer = null;
  }
};

const poll = async (): Promise<void> => {
  timer = null;
  attempts += 1;
  // this ask's own answer, never the stored one: after a failed ask that would still hold an
  // earlier checkout's result
  let fulfilled: { credits: number } | null = null;
  try {
    fulfilled = (await loadCredits({ sessionId: sessionId.value! })).checkoutFulfilled;
  } catch {
    // a failed ask counts as an attempt; the notice offers another go once they run out
  }
  if (!active) {
    return;
  }
  if (fulfilled && returnTo.value) {
    const back = returnTo.value;
    await navigateTo(`${back}${back.includes('?') ? '&' : '?'}toppedUp=${fulfilled.credits}`, {
      replace: true
    });
  } else if (fulfilled) {
    addedCredits.value = fulfilled.credits;
    checkout.value = 'added';
  } else if (attempts >= POLL_ATTEMPTS) {
    checkout.value = 'slow';
    // not one ask got through: show the load error under the notice, not a loader for ever
    loadError.value = !gauge.value;
  } else {
    timer = setTimeout(poll, POLL_INTERVAL_MS);
  }
};

const startPolling = (): void => {
  stopPolling();
  attempts = 0;
  // a load error from the last round of asks goes while this one runs
  loadError.value = false;
  checkout.value = 'adding';
  void poll();
};

onMounted(() => {
  if (route.query.checkout === 'success' && sessionId.value) {
    // the first ask loads the balance too
    startPolling();
    return;
  }
  if (route.query.checkout === 'cancelled') {
    checkout.value = 'cancelled';
  }
  void load();
});

onBeforeUnmount(() => {
  active = false;
  stopPolling();
});
</script>
