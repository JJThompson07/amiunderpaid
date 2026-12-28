<template>
  <!-- The two bundles (openspec credits, design §6): Buy stays disabled until the box is ticked, and
       the price and credits come from CREDIT_BUNDLES, as the server's checkout does, in the
       currency where the user lives (openspec us-credits). -->
  <section
    class="min-w-0 p-6 bg-white border shadow-xl rounded-3xl border-slate-200"
    data-testid="credits-buy">
    <h2 id="buy" class="flex items-center gap-3 text-lg font-black scroll-mt-28">
      <span class="grid w-9 h-9 rounded-xl place-items-center bg-warning-100 text-warning-800">
        <CreditCardIcon class="w-5 h-5" aria-hidden="true" />
      </span>
      {{ $t('account.credits.buy.title') }}
    </h2>
    <div class="grid gap-3 mt-4 sm:grid-cols-2">
      <div
        v-for="bundle in CREDIT_BUNDLES"
        :key="bundle.id"
        :class="[
          'relative flex flex-col p-4 rounded-2xl',
          bundle.bestValue ? 'border-2 border-primary-500' : 'border border-slate-200'
        ]"
        :data-testid="`credits-bundle-${bundle.id}`">
        <span
          v-if="bundle.bestValue"
          class="absolute -top-3 right-4 px-2 py-0.5 text-xs font-bold text-white rounded-full bg-primary-600">
          {{ $t('account.credits.buy.best-value') }}
        </span>
        <p class="text-2xl font-black">
          {{ $t('account.credits.buy.bundle', { count: bundle.credits }) }}
        </p>
        <p class="text-sm text-slate-500" :data-testid="`credits-price-${bundle.id}`">
          {{
            salesTax
              ? $t('account.credits.buy.price-plus-tax', { price: priceOf(bundle) })
              : priceOf(bundle)
          }}
        </p>
        <p
          :class="[
            'mt-1 text-xs font-bold',
            bundle.bestValue ? 'text-positive-700' : 'text-transparent select-none'
          ]"
          :aria-hidden="!bundle.bestValue">
          {{
            bundle.bestValue
              ? $t('account.credits.buy.saving', { percent: savingPercent })
              : '\u00a0'
          }}
        </p>
        <button
          type="button"
          class="mt-4 px-4 py-2.5 text-sm font-bold text-white rounded-lg bg-primary-600 hover:bg-primary-700 disabled:opacity-40 disabled:cursor-not-allowed"
          :disabled="!canBuy || !consent || busy !== null"
          :data-testid="`credits-buy-${bundle.id}`"
          @click="buy(bundle.id)">
          {{
            busy === bundle.id
              ? $t('account.credits.buy.opening')
              : $t('account.credits.buy.buy-for', { price: priceOf(bundle) })
          }}
        </button>
      </div>
    </div>
    <p
      v-if="!canBuy"
      class="p-3 mt-4 text-sm font-bold border rounded-xl text-warning-800 border-warning-100 bg-warning-50"
      data-testid="credits-verify">
      {{ $t('account.credits.buy.verify') }}
    </p>
    <label
      class="flex items-start gap-3 p-3 mt-4 text-sm border cursor-pointer rounded-xl border-slate-200 bg-slate-50">
      <input
        v-model="consent"
        type="checkbox"
        class="mt-0.5 w-4 h-4 accent-primary-600"
        :disabled="!canBuy"
        data-testid="credits-consent" />
      <span>{{ $t('account.credits.buy.consent') }}</span>
    </label>
    <p
      v-if="error"
      role="alert"
      class="p-3 mt-3 text-sm font-bold text-red-600 border border-red-100 rounded-xl bg-red-50"
      data-testid="credits-buy-error">
      {{ error }}
    </p>
    <p class="mt-3 text-xs text-slate-500" data-testid="credits-terms">
      {{ $t(salesTax ? 'account.credits.buy.terms-tax' : 'account.credits.buy.terms') }}
    </p>
  </section>
</template>

<script setup lang="ts">
import { CreditCardIcon } from 'lucide-vue-next';
import {
  bundlePriceFor,
  bundleSavingPercent,
  CREDIT_BUNDLES,
  formatCreditPrice
} from '~~/shared/utils/credits';
import type { CreditBundle, CreditBundleId } from '~~/shared/utils/credits';
import { consumerCreditsTaxActive } from '~~/shared/utils/usAccounts';

// `returnTo`: the page to come back to after paying (spend-credits), checked again by the server
const props = withDefaults(defineProps<{ canBuy: boolean; returnTo?: string | null }>(), {
  returnTo: null
});

const { currency, errorMessage, startCheckout } = useConsumerCredits();
const consent = ref(false);
const busy = ref<CreditBundleId | null>(null);
const error = ref('');

// computed from the two prices, never typed in (5a decisions)
const savingPercent = computed(() =>
  bundleSavingPercent(CREDIT_BUNDLES[0]!, CREDIT_BUNDLES[1]!, currency.value)
);
const priceOf = (bundle: CreditBundle): string =>
  formatCreditPrice(bundlePriceFor(bundle, currency.value).amountMinor, currency.value);
// US sales tax goes on top of dollar prices, said upfront, only while its switch is on
const taxOn = consumerCreditsTaxActive(useRuntimeConfig().public);
const salesTax = computed(() => taxOn && currency.value === 'USD');

const buy = async (bundleId: CreditBundleId): Promise<void> => {
  error.value = '';
  busy.value = bundleId;
  try {
    // leaves for the hosted checkout; the page is gone once it resolves
    await startCheckout(bundleId, consent.value, props.returnTo);
  } catch (caught) {
    error.value = errorMessage(caught);
    busy.value = null;
  }
};
</script>
