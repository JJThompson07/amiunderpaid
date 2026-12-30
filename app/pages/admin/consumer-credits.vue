<template>
  <div class="min-h-screen p-4 pt-24 pb-32 bg-slate-50">
    <SectionSharedBackdrop bg-from="from-secondary-900/50" />

    <div class="relative w-full max-w-5xl px-6 mx-auto md:px-8">
      <header class="mb-8">
        <h1 class="text-2xl font-black text-slate-900">Consumer credits</h1>
        <p class="mt-1 text-slate-500">
          Look up an Am I Underpaid account by email, add goodwill credits, or refund an unspent
          purchase from the last 14 days.
        </p>
      </header>

      <form
        class="flex flex-wrap gap-3 p-4 mb-6 bg-white shadow-sm rounded-xl"
        @submit.prevent="lookup">
        <label for="consumer-credits-email" class="sr-only">Email</label>
        <input
          id="consumer-credits-email"
          v-model="email"
          type="email"
          autocomplete="off"
          placeholder="sam@example.com"
          class="flex-1 min-w-56 px-4 py-2 text-sm border rounded-lg outline-none border-slate-200 focus:border-primary-500"
          data-testid="consumer-credits-email" />
        <button
          type="submit"
          class="px-4 py-2 text-sm font-bold text-white rounded-lg bg-primary-600 hover:bg-primary-700 disabled:opacity-50"
          :disabled="looking || !email.trim()"
          data-testid="consumer-credits-lookup">
          {{ looking ? 'Looking up…' : 'Look up' }}
        </button>
      </form>

      <p v-if="lookupError" role="alert" class="mb-4 text-sm font-semibold text-red-600">
        {{ lookupError }}
      </p>

      <template v-if="account">
        <div class="grid gap-4 mb-6 md:grid-cols-3">
          <div class="p-4 bg-white shadow-sm rounded-xl">
            <p class="text-xs font-black tracking-widest uppercase text-slate-500">Balance</p>
            <p
              class="mt-1 text-3xl font-black text-slate-900"
              data-testid="consumer-credits-balance">
              {{ account.balance }}
            </p>
            <p class="mt-1 text-xs truncate text-slate-500">
              {{ account.displayName ?? 'No display name' }} · {{ account.email }}
            </p>
          </div>
          <form
            class="flex flex-wrap items-end gap-3 p-4 bg-white shadow-sm md:col-span-2 rounded-xl"
            @submit.prevent="grant">
            <p class="w-full text-xs font-black tracking-widest uppercase text-slate-500">
              Grant goodwill credits
            </p>
            <label class="flex flex-col text-xs font-bold text-slate-500">
              Credits
              <input
                v-model.number="goodwillAmount"
                type="number"
                min="1"
                :max="GOODWILL_MAX"
                class="w-24 px-3 py-2 mt-1 text-sm font-normal border rounded-lg border-slate-200 text-slate-900"
                data-testid="consumer-credits-goodwill-amount" />
            </label>
            <label class="flex flex-col flex-1 text-xs font-bold min-w-48 text-slate-500">
              Reason (required)
              <input
                v-model="goodwillReason"
                type="text"
                maxlength="200"
                class="px-3 py-2 mt-1 text-sm font-normal border rounded-lg border-slate-200 text-slate-900"
                data-testid="consumer-credits-goodwill-reason" />
            </label>
            <button
              type="submit"
              class="px-4 py-2 text-sm font-bold text-white rounded-lg bg-primary-600 hover:bg-primary-700 disabled:opacity-50"
              :disabled="granting"
              data-testid="consumer-credits-grant">
              {{ granting ? 'Granting…' : 'Grant' }}
            </button>
            <p v-if="grantError" role="alert" class="w-full text-sm font-semibold text-red-600">
              {{ grantError }}
            </p>
          </form>
        </div>

        <div class="overflow-x-auto bg-white shadow-sm rounded-xl">
          <table class="w-full text-sm" data-testid="consumer-credits-ledger">
            <thead class="text-xs text-left uppercase text-slate-500">
              <tr>
                <th class="px-4 py-3">Date</th>
                <th class="px-4 py-3">Entry</th>
                <th class="px-4 py-3 text-right">Credits</th>
                <th class="px-4 py-3">By</th>
                <th class="px-4 py-3"><span class="sr-only">Action</span></th>
              </tr>
            </thead>
            <tbody class="divide-y divide-slate-100">
              <tr v-if="!account.entries.length">
                <td colspan="5" class="px-4 py-6 text-center text-slate-500">No entries yet.</td>
              </tr>
              <tr v-for="entry in account.entries" :key="entry.id">
                <td class="px-4 py-3 whitespace-nowrap">{{ day(entry.createdAt) }}</td>
                <td class="px-4 py-3">{{ describe(entry) }}</td>
                <td
                  :class="[
                    'px-4 py-3 text-right font-bold',
                    entry.amount > 0 ? 'text-positive-700' : 'text-slate-600'
                  ]">
                  {{ entry.amount > 0 ? `+${entry.amount}` : `−${Math.abs(entry.amount)}` }}
                </td>
                <td class="px-4 py-3">{{ actor(entry) }}</td>
                <td class="px-4 py-3 text-right whitespace-nowrap">
                  <template v-if="entry.refundable">
                    <button
                      v-if="confirming !== entry.id"
                      type="button"
                      class="px-3 py-1.5 text-xs font-bold text-red-700 rounded-lg bg-red-50 hover:bg-red-100"
                      :data-testid="`consumer-credits-refund-${entry.id}`"
                      @click="confirming = entry.id">
                      Refund {{ paid(entry) }}
                    </button>
                    <span v-else class="inline-flex gap-2">
                      <button
                        type="button"
                        class="px-3 py-1.5 text-xs font-bold text-white bg-red-600 rounded-lg hover:bg-red-700 disabled:opacity-50"
                        :disabled="refunding"
                        :data-testid="`consumer-credits-refund-confirm-${entry.id}`"
                        @click="refund(entry.id)">
                        {{ refunding ? 'Refunding…' : 'Confirm refund' }}
                      </button>
                      <button
                        type="button"
                        class="px-3 py-1.5 text-xs font-bold rounded-lg text-slate-600 hover:bg-slate-100"
                        :disabled="refunding"
                        @click="confirming = null">
                        Cancel
                      </button>
                    </span>
                  </template>
                  <span
                    v-else-if="entry.kind === 'purchase' && entry.refundedAt"
                    class="text-xs text-slate-400">
                    Refunded
                  </span>
                </td>
              </tr>
            </tbody>
          </table>
        </div>
        <p v-if="refundError" role="alert" class="mt-3 text-sm font-semibold text-red-600">
          {{ refundError }}
        </p>
        <p class="mt-3 text-xs text-slate-500">
          Refund shows only on a purchase from the last 14 days whose credits haven't been spent. It
          refunds the payment in Stripe and removes the credits together.
        </p>
      </template>
    </div>
  </div>
</template>

<script setup lang="ts">
// Support tools for Am I Underpaid credits (openspec credits, design §6). Admin pages are English
// only (CODE_STANDARDS §6). Every endpoint behind it checks the admin claim itself.
import { definePageMeta } from '#imports';
import { creditTotalMinor, formatCreditPrice } from '~~/shared/utils/credits';
import type { CreditLedgerEntry } from '~~/shared/utils/credits';
import { formatShortDate } from '~/helpers/utility';

type AdminEntry = CreditLedgerEntry & { refundable: boolean; actorLabel: string | null };
type AdminAccount = {
  uid: string;
  email: string | null;
  displayName: string | null;
  balance: number;
  entries: AdminEntry[];
};

definePageMeta({ middleware: 'admin' });
useSeoMeta({ title: 'Consumer credits | Admin', robots: 'noindex, nofollow' });

const GOODWILL_MAX = 10_000;
const adminFetch = useAdminFetch();

const email = ref('');
const account = ref<AdminAccount | null>(null);
const looking = ref(false);
const lookupError = ref('');
const goodwillAmount = ref<number | null>(null);
const goodwillReason = ref('');
const granting = ref(false);
const grantError = ref('');
const confirming = ref<string | null>(null);
const refunding = ref(false);
const refundError = ref('');

const day = (iso: string): string => formatShortDate(iso, 'en-GB');
// in the currency paid, tax included (openspec us-credits)
const paid = (entry: AdminEntry): string =>
  formatCreditPrice(creditTotalMinor(entry), entry.currency ?? 'GBP');
const taxNote = (entry: AdminEntry): string =>
  (entry.taxMinor ?? 0) > 0
    ? ` (${formatCreditPrice(entry.priceMinor ?? 0, entry.currency ?? 'GBP')} + ${formatCreditPrice(entry.taxMinor ?? 0, entry.currency ?? 'GBP')} tax)`
    : '';

const messageOf = (error: unknown, fallback: string): string => {
  const data = (error as { data?: { statusMessage?: unknown } })?.data;
  return typeof data?.statusMessage === 'string' ? data.statusMessage : fallback;
};

const describe = (entry: AdminEntry): string => {
  switch (entry.kind) {
    case 'purchase':
      return `Bought ${entry.amount} · ${paid(entry)}${taxNote(entry)}`;
    case 'refund': {
      const purchase = account.value?.entries.find((item) => item.id === entry.refundedPurchaseId);
      const back = entry.priceMinor !== null ? ` · ${paid(entry)}${taxNote(entry)} back` : '';
      return `${purchase ? `Refund of ${day(purchase.createdAt)} purchase` : 'Refund'}${back}`;
    }
    case 'welcome':
      return 'Welcome credits';
    case 'goodwill':
      return `Goodwill: ${entry.reason ?? ''}`;
    case 'spend': {
      const what =
        entry.toolId === 'cv_reread'
          ? 'CV read'
          : entry.toolId === 'define_your_path'
            ? 'Define Your Path unlock'
            : (entry.toolId ?? 'Spend');
      return [what, entry.depth, entry.targetName].filter(Boolean).join(' · ');
    }
    default:
      return entry.kind;
  }
};

const actor = (entry: AdminEntry): string => {
  if (entry.actorType === 'stripe') {
    return 'Stripe';
  }
  if (entry.actorType === 'admin') {
    return entry.actorLabel ?? 'Admin';
  }
  if (entry.actorType === 'user') {
    return 'User';
  }
  return 'System';
};

const load = async (address: string): Promise<void> => {
  account.value = await adminFetch<AdminAccount>('/api/admin/consumer-credits', {
    query: { email: address }
  });
};

// After a grant or refund that worked: a failed reload says so, not that the change failed
const reloadAfter = async (done: string): Promise<string> => {
  try {
    await load(account.value?.email ?? email.value.trim());
    return '';
  } catch {
    return `${done}, but the account didn't reload. Look it up again to see it.`;
  }
};

const lookup = async (): Promise<void> => {
  looking.value = true;
  lookupError.value = '';
  confirming.value = null;
  refundError.value = '';
  // the goodwill form starts empty for each account
  goodwillAmount.value = null;
  goodwillReason.value = '';
  grantError.value = '';
  try {
    await load(email.value.trim());
  } catch (error) {
    account.value = null;
    lookupError.value = messageOf(error, 'Lookup failed.');
  } finally {
    looking.value = false;
  }
};

const grant = async (): Promise<void> => {
  if (!account.value || granting.value) {
    return;
  }
  granting.value = true;
  grantError.value = '';
  try {
    await adminFetch(
      `/api/admin/consumer-credits/${encodeURIComponent(account.value.uid)}/goodwill`,
      {
        method: 'POST',
        body: { amount: goodwillAmount.value, reason: goodwillReason.value }
      }
    );
  } catch (error) {
    grantError.value = messageOf(error, 'Grant failed.');
    granting.value = false;
    return;
  }
  goodwillAmount.value = null;
  goodwillReason.value = '';
  grantError.value = await reloadAfter('Credits added');
  granting.value = false;
};

const refund = async (entryId: string): Promise<void> => {
  if (!account.value || refunding.value) {
    return;
  }
  refunding.value = true;
  refundError.value = '';
  try {
    await adminFetch(
      `/api/admin/consumer-credits/${encodeURIComponent(account.value.uid)}/refund`,
      {
        method: 'POST',
        body: { entryId }
      }
    );
  } catch (error) {
    refundError.value = messageOf(error, 'Refund failed.');
    refunding.value = false;
    return;
  }
  confirming.value = null;
  refundError.value = await reloadAfter('Refunded');
  refunding.value = false;
};
</script>
