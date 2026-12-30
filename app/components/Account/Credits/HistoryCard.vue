<template>
  <!-- Every change to the balance, newest first (openspec credits, design §6; spends from
       spend-credits). Kinds this page doesn't know yet (a later referral) still show, by amount. -->
  <section
    class="p-6 bg-white border shadow-xl rounded-3xl border-slate-200"
    data-testid="credits-history">
    <h2 class="text-lg font-black">{{ $t('account.credits.history.title') }}</h2>
    <p
      v-if="!entries.length"
      class="mt-4 text-sm text-slate-500"
      data-testid="credits-history-empty">
      {{ $t('account.credits.history.empty') }}
    </p>
    <ul v-else class="mt-4 divide-y divide-slate-100">
      <li
        v-for="entry in entries"
        :key="entry.id"
        class="flex items-center gap-3 py-3 min-w-0"
        data-testid="credits-history-entry">
        <span
          :class="['grid w-9 h-9 shrink-0 rounded-xl place-items-center', styleOf(entry).tile]"
          aria-hidden="true">
          <component :is="styleOf(entry).icon" class="w-4 h-4" />
        </span>
        <div class="flex-1 min-w-0">
          <p class="text-sm font-bold">{{ titleOf(entry) }}</p>
          <p class="text-xs truncate text-slate-500">{{ detailOf(entry) }}</p>
        </div>
        <b
          :class="['text-sm shrink-0', entry.amount > 0 ? 'text-positive-700' : 'text-slate-600']"
          data-testid="credits-history-amount">
          {{ entry.amount > 0 ? `+${entry.amount}` : `−${Math.abs(entry.amount)}` }}
        </b>
      </li>
    </ul>
  </section>
</template>

<script setup lang="ts">
import type { Component } from 'vue';
import { CoinsIcon, CreditCardIcon, GiftIcon, RotateCcwIcon, SparklesIcon } from 'lucide-vue-next';
import { creditTotalMinor, formatCreditPrice } from '~~/shared/utils/credits';
import type { CreditHistoryEntry } from '~~/shared/utils/credits';
import { formatShortDate } from '~/helpers/utility';

defineProps<{ entries: CreditHistoryEntry[] }>();
const { locale, t } = useI18n();

// in the page's locale: "23 Dec 2026" on the UK site, "Dec 23, 2026" on the US one
const day = (iso: string): string => formatShortDate(iso, locale.value);
// what was paid or given back, tax included, in the currency paid (openspec us-credits)
const currencyOf = (entry: CreditHistoryEntry): 'GBP' | 'USD' => entry.currency ?? 'GBP';
const price = (entry: CreditHistoryEntry): string =>
  formatCreditPrice(creditTotalMinor(entry), currencyOf(entry));
/** "$6.99 + $0.58 sales tax", only when tax was charged. */
const taxDetail = (entry: CreditHistoryEntry): string | null =>
  (entry.taxMinor ?? 0) > 0
    ? t('account.credits.history.tax-detail', {
        subtotal: formatCreditPrice(entry.priceMinor ?? 0, currencyOf(entry)),
        tax: formatCreditPrice(entry.taxMinor ?? 0, currencyOf(entry))
      })
    : null;

const styleOf = (entry: CreditHistoryEntry): { icon: Component; tile: string } => {
  switch (entry.kind) {
    case 'purchase':
      return { icon: CreditCardIcon, tile: 'bg-primary-100 text-primary-700' };
    case 'refund':
      return { icon: RotateCcwIcon, tile: 'bg-slate-100 text-slate-600' };
    case 'welcome':
    case 'goodwill':
      return { icon: GiftIcon, tile: 'bg-warning-100 text-warning-800' };
    case 'spend':
      return { icon: SparklesIcon, tile: 'bg-secondary-100 text-secondary-700' };
    default:
      return { icon: CoinsIcon, tile: 'bg-slate-100 text-slate-600' };
  }
};

const spendTitle = (entry: CreditHistoryEntry): string => {
  const depth = entry.depth ? t(`account.depths.${entry.depth}.label`) : '';
  if (entry.toolId === 'cv_reread') {
    return t('account.credits.history.spend', { depth });
  }
  if (entry.toolId && !entry.depth) {
    // a flat-priced tool (the Define Your Path unlock) has no depth to show
    return t('account.credits.history.spend-flat', {
      tool: t(`account.credits.tools.names.${entry.toolId}`)
    });
  }
  return entry.toolId
    ? t('account.credits.history.spend-other', {
        tool: t(`account.credits.tools.names.${entry.toolId}`),
        depth
      })
    : t('account.credits.history.other');
};

const titleOf = (entry: CreditHistoryEntry): string => {
  const count = Math.abs(entry.amount);
  switch (entry.kind) {
    case 'purchase':
      return t('account.credits.history.purchase', { count, price: price(entry) });
    case 'refund':
      return t('account.credits.history.refund', { count, price: price(entry) });
    case 'welcome':
      return t('account.credits.history.welcome');
    case 'goodwill':
      return t('account.credits.history.goodwill');
    case 'spend':
      return spendTitle(entry);
    default:
      return t('account.credits.history.other');
  }
};

const detailOf = (entry: CreditHistoryEntry): string => {
  const parts = [day(entry.createdAt)];
  const tax = entry.kind === 'purchase' || entry.kind === 'refund' ? taxDetail(entry) : null;
  if (tax) {
    parts.push(tax);
  }
  if (entry.kind === 'spend' && entry.targetName) {
    parts.push(entry.targetName);
  } else if (entry.kind === 'purchase' && entry.refundedAt) {
    parts.push(t('account.credits.history.refunded'));
  } else if (entry.refundableUntil) {
    parts.push(t('account.credits.history.refundable', { date: day(entry.refundableUntil) }));
  }
  return parts.join(' · ');
};
</script>
