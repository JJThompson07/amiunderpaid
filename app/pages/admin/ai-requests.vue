<template>
  <div class="min-h-screen p-4 pt-24 pb-32 bg-slate-50">
    <SectionSharedBackdrop bg-from="from-secondary-900/50" />

    <div class="relative w-full max-w-7xl px-6 mx-auto md:px-8">
      <header class="mb-6">
        <h1 class="text-2xl font-black text-slate-900">AI requests</h1>
        <p class="mt-1 text-slate-500">
          What each AI request and charged action costs us and earns, this month and in total, and
          what each one charges in credits. A new price starts at the next midnight UK time.
        </p>
      </header>

      <p v-if="loadError" role="alert" class="mb-4 text-sm font-semibold text-red-600">
        {{ loadError }}
      </p>
      <p v-else-if="!data" class="text-sm text-slate-500">Loading…</p>

      <template v-if="data">
        <div class="grid gap-4 mb-6 md:grid-cols-3">
          <div class="p-4 bg-white shadow-sm rounded-xl" data-testid="ai-requests-credit-price">
            <p class="text-xs font-black tracking-widest uppercase text-slate-500">
              A credit sells for
            </p>
            <p class="mt-1 text-sm text-slate-900">
              UK: <b>{{ pence(data.unitPrices.GBP.cheapestMinor, 'GBP') }}</b> to
              <b>{{ pence(data.unitPrices.GBP.dearestMinor, 'GBP') }}</b>
            </p>
            <p class="mt-1 text-sm text-slate-900">
              US: <b>{{ pence(data.unitPrices.USD.cheapestMinor, 'USD') }}</b> to
              <b>{{ pence(data.unitPrices.USD.dearestMinor, 'USD') }}</b>
            </p>
            <p class="mt-1 text-xs text-slate-500">Before VAT and sales tax.</p>
          </div>
          <div class="p-4 bg-white shadow-sm rounded-xl">
            <p class="text-xs font-black tracking-widest uppercase text-slate-500">Costs</p>
            <p class="mt-1 text-sm text-slate-900">
              In US dollars, from Anthropic's prices checked {{ day(data.pricingCheckedAt) }}.
            </p>
            <p class="mt-1 text-xs text-slate-500">
              {{
                data.usdPerGbp
                  ? `Pound margins at the latest ECB rate, $${data.usdPerGbp.toFixed(4)} to the pound.`
                  : 'No exchange rate just now: pound margins are not shown.'
              }}
            </p>
          </div>
          <div class="p-4 bg-white shadow-sm rounded-xl">
            <p class="text-xs font-black tracking-widest uppercase text-slate-500">This month</p>
            <p class="mt-1 text-3xl font-black text-slate-900" data-testid="ai-requests-month">
              {{ monthTotal }}
            </p>
            <p class="mt-1 text-xs text-slate-500">
              uses in {{ data.month }} (UTC), {{ allTimeTotal }} in total
            </p>
          </div>
        </div>

        <div class="overflow-x-auto bg-white shadow-sm rounded-xl">
          <table class="w-full text-sm" data-testid="ai-requests-table">
            <thead class="text-xs text-left uppercase text-slate-500 bg-slate-50">
              <tr>
                <th class="px-3 py-2">Request</th>
                <th class="px-3 py-2">Price</th>
                <th class="px-3 py-2 text-right">Month</th>
                <th class="px-3 py-2 text-right">Total</th>
                <th class="px-3 py-2 text-right">Avg cost</th>
                <th class="px-3 py-2 text-right">Median / p90</th>
                <th class="px-3 py-2 text-right">Credits free / bought</th>
                <th class="px-3 py-2 text-right">Avg earned</th>
                <th class="px-3 py-2 text-right">Margin a use (UK)</th>
                <th class="px-3 py-2 text-right">Margin a use (US)</th>
              </tr>
            </thead>
            <tbody>
              <tr
                v-for="row in data.rows"
                :key="rowKey(row)"
                class="border-t border-slate-100 align-top"
                :data-testid="`ai-requests-row-${rowKey(row)}`">
                <td class="px-3 py-2">
                  <p class="font-bold text-slate-900">
                    {{ row.label
                    }}<span v-if="row.depth" class="text-slate-500"> · {{ row.depth }}</span>
                  </p>
                  <p class="text-xs text-slate-500">
                    {{ row.usesAi ? 'AI' : 'No AI' }}{{ row.comingSoon ? ' · not built yet' : '' }}
                  </p>
                </td>
                <td class="px-3 py-2">
                  <template v-if="row.priced">
                    <input
                      v-model.number="drafts[rowKey(row)]"
                      type="number"
                      min="1"
                      step="1"
                      :aria-label="`Credits for ${row.label}${row.depth ? ` ${row.depth}` : ''}`"
                      class="w-16 px-2 py-1 border rounded-lg border-slate-200 text-slate-900"
                      :data-testid="`ai-requests-price-${rowKey(row)}`" />
                    <p class="mt-1 text-xs text-slate-500">now {{ row.currentCost }}</p>
                    <p
                      v-if="row.pending && row.pending.cost !== row.currentCost"
                      class="mt-1 text-xs font-semibold text-amber-700"
                      :data-testid="`ai-requests-pending-${rowKey(row)}`">
                      {{ row.pending.cost }} from {{ when(row.pending.from) }}
                      <button
                        type="button"
                        class="ml-1 underline disabled:opacity-50"
                        :disabled="saving"
                        @click="cancel(row.toolId)">
                        Cancel
                      </button>
                    </p>
                  </template>
                  <span v-else class="font-bold text-emerald-700">Free</span>
                </td>
                <td class="px-3 py-2 text-right">
                  <b>{{ row.month.count }}</b>
                  <p v-if="row.month.failedCount || row.month.timedOutCount" class="text-xs">
                    {{ row.month.failedCount }} failed, {{ row.month.timedOutCount }} timed out
                  </p>
                </td>
                <td class="px-3 py-2 text-right">{{ row.total.count }}</td>
                <td class="px-3 py-2 text-right">{{ dollars(row.total.avgCostUsd) }}</td>
                <td class="px-3 py-2 text-right">
                  {{ dollars(row.total.medianCostUsd) }} /
                  {{ dollars(row.total.p90CostUsd) }}
                </td>
                <td class="px-3 py-2 text-right">
                  {{ row.total.creditsFromFreeSum }} / {{ row.total.creditsBoughtSum }}
                </td>
                <td class="px-3 py-2 text-right">
                  {{ earned(row.total.avgIncomeMinor.GBP, 'GBP') }}
                  <p class="text-xs text-slate-500">
                    {{ earned(row.total.avgIncomeMinor.USD, 'USD') }}
                  </p>
                </td>
                <td class="px-3 py-2 text-right">
                  <template v-if="margins(row, 'GBP')">
                    <b>{{ margins(row, 'GBP')!.cheapest }}</b>
                    <span class="block text-xs text-slate-500">
                      to {{ margins(row, 'GBP')!.dearest }}
                    </span>
                  </template>
                  <span v-else class="text-slate-400">–</span>
                </td>
                <td class="px-3 py-2 text-right">
                  <template v-if="margins(row, 'USD')">
                    <b>{{ margins(row, 'USD')!.cheapest }}</b>
                    <span class="block text-xs text-slate-500">
                      to {{ margins(row, 'USD')!.dearest }}
                    </span>
                  </template>
                  <span v-else class="text-slate-400">–</span>
                </td>
              </tr>
            </tbody>
          </table>
        </div>
        <p class="mt-2 text-xs text-slate-500">
          Costs and their spread are from uses whose cost is known (not failures before the AI
          answered). Margins are a use's credits at the bundle prices, less its average cost; "avg
          earned" is what bought credits actually brought in, per use that worked.
        </p>

        <div class="flex flex-wrap items-center gap-3 mt-4">
          <button
            type="button"
            class="px-4 py-2 text-sm font-bold text-white rounded-lg bg-primary-600 hover:bg-primary-700 disabled:opacity-50"
            :disabled="saving || !changes"
            data-testid="ai-requests-save"
            @click="save">
            {{ saving ? 'Saving…' : 'Save prices from midnight' }}
          </button>
          <p v-if="saved" class="text-sm text-emerald-700" data-testid="ai-requests-saved">
            {{ saved }}
          </p>
          <p
            v-if="saveError"
            role="alert"
            class="text-sm font-semibold text-red-600"
            data-testid="ai-requests-save-error">
            {{ saveError }}
          </p>
        </div>

        <section class="mt-8">
          <h2 class="mb-2 text-lg font-black text-slate-900">Price changes</h2>
          <p v-if="!data.history.length" class="text-sm text-slate-500">None yet.</p>
          <ul v-else class="space-y-2 text-sm" data-testid="ai-requests-history">
            <li v-for="entry in data.history" :key="entry.id" class="p-3 bg-white rounded-lg">
              <p class="text-xs text-slate-500">
                {{ when(entry.changedAt) }} · {{ entry.adminEmail ?? 'an admin' }} ·
                {{
                  entry.kind === 'cancelled'
                    ? 'cancelled'
                    : `from ${when(entry.effectiveFrom ?? '')}`
                }}
              </p>
              <p v-for="change in entry.changes" :key="`${change.toolId}-${change.depth}`">
                {{ labelOf(change.toolId) }}{{ change.depth ? ` · ${change.depth}` : '' }}:
                {{ change.previousCost }} → {{ change.newCost }}
              </p>
            </li>
          </ul>
        </section>
      </template>
    </div>
  </div>
</template>

<script setup lang="ts">
// The AI requests admin page (openspec ai-usage-tracking, design §5, §7, §9): every AI request and
// charged action from the one tool list, with its cost, income and margins, and its editable
// credit price. Admin pages are English only (CODE_STANDARDS §6). The endpoints check the admin
// claim themselves.
import { definePageMeta } from '#imports';
import { marginMinor } from '~~/shared/utils/aiUsage';
import type { AdminAiUsageResponse, AdminAiUsageRow } from '~~/shared/utils/aiUsage';
import { TOOL_CREDIT_COSTS } from '~~/shared/utils/credits';
import type { CreditCosts, CreditToolId } from '~~/shared/utils/credits';
import { AI_DEPTHS } from '~~/shared/utils/cvRead';
import { formatCurrency } from '~~/shared/utils/exchangeRate';
import type { Currency } from '~~/shared/utils/exchangeRate';
import { formatShortDate } from '~/helpers/utility';

definePageMeta({ middleware: 'admin' });
useSeoMeta({ title: 'AI requests | Admin', robots: 'noindex, nofollow' });

const adminFetch = useAdminFetch();

const data = ref<AdminAiUsageResponse | null>(null);
const loadError = ref('');
const drafts = ref<Record<string, number | ''>>({});
const saving = ref(false);
const saveError = ref('');
const saved = ref('');

const rowKey = (row: Pick<AdminAiUsageRow, 'toolId' | 'depth'>): string =>
  `${row.toolId}-${row.depth ?? 'flat'}`;
const labelOf = (toolId: CreditToolId): string =>
  TOOL_CREDIT_COSTS.find((tool) => tool.id === toolId)?.label ?? toolId;
// a bare date (the pricing check) is a UTC day, so it reads the same in any time zone
const day = (iso: string): string => formatShortDate(iso, 'en-GB', { timeZone: 'UTC' });
const when = (iso: string): string =>
  iso
    ? new Date(iso).toLocaleString('en-GB', {
        timeZone: 'Europe/London',
        dateStyle: 'medium',
        timeStyle: 'short'
      })
    : '';
const pence = (minor: number, currency: Currency): string =>
  currency === 'GBP' ? `${minor.toFixed(1)}p` : `${minor.toFixed(1)}¢`;
const dollars = (usd: number | null): string => (usd === null ? '–' : `$${usd.toFixed(4)}`);
const earned = (minor: number | null, currency: Currency): string =>
  minor === null ? '–' : formatCurrency(minor / 100, currency, 2);

const monthTotal = computed(() =>
  (data.value?.rows ?? []).reduce((sum, row) => sum + row.month.count, 0)
);
const allTimeTotal = computed(() =>
  (data.value?.rows ?? []).reduce((sum, row) => sum + row.total.count, 0)
);

// a use's margin at the cheapest and the dearest credit, from its average known cost; none
// for a free action, or when the cost or the rate isn't known
const margins = (
  row: AdminAiUsageRow,
  currency: Currency
): { cheapest: string; dearest: string } | null => {
  const prices = data.value?.unitPrices[currency];
  if (!prices || !row.priced) {
    return null;
  }
  const at = (perCredit: number): string | null => {
    const margin = marginMinor(
      row.currentCost,
      perCredit,
      row.usesAi ? row.total.avgCostUsd : 0,
      currency,
      data.value?.usdPerGbp ?? null
    );
    return margin === null ? null : formatCurrency(margin / 100, currency, 2);
  };
  const cheapest = at(prices.cheapestMinor);
  const dearest = at(prices.dearestMinor);
  return cheapest && dearest ? { cheapest, dearest } : null;
};

/** What each priced row will charge once saved: its pending price, else the current one. */
const resetDrafts = (): void => {
  drafts.value = Object.fromEntries(
    (data.value?.rows ?? [])
      .filter((row) => row.priced)
      .map((row) => [rowKey(row), row.pending?.cost ?? row.currentCost])
  );
};

const load = async (): Promise<void> => {
  loadError.value = '';
  try {
    data.value = await adminFetch<AdminAiUsageResponse>('/api/admin/ai-usage');
    resetDrafts();
  } catch {
    loadError.value = 'The figures could not be loaded. Try again in a moment.';
  }
};

/** The tools whose drafts differ from what they'll charge, each as a whole price. */
const changedPrices = computed<Partial<Record<CreditToolId, CreditCosts>> | null>(() => {
  const rows = data.value?.rows ?? [];
  const prices: Partial<Record<CreditToolId, CreditCosts>> = {};
  for (const tool of TOOL_CREDIT_COSTS) {
    const toolRows = rows.filter((row) => row.toolId === tool.id && row.priced);
    if (!toolRows.length) {
      continue;
    }
    const changed = toolRows.some(
      (row) => drafts.value[rowKey(row)] !== (row.pending?.cost ?? row.currentCost)
    );
    if (!changed) {
      continue;
    }
    prices[tool.id] =
      typeof tool.costs === 'number'
        ? Number(drafts.value[rowKey({ toolId: tool.id, depth: null })])
        : (Object.fromEntries(
            AI_DEPTHS.map((depth) => [
              depth,
              Number(drafts.value[rowKey({ toolId: tool.id, depth })])
            ])
          ) as CreditCosts);
  }
  return Object.keys(prices).length ? prices : null;
});
const changes = computed(() => changedPrices.value !== null);

const messageOf = (error: unknown): string => {
  const status = (error as { data?: { statusCode?: unknown; statusMessage?: unknown } })?.data;
  return status?.statusCode === 400 && typeof status.statusMessage === 'string'
    ? status.statusMessage
    : 'The prices could not be saved. Nothing changed; try again.';
};

const send = async (body: object, done: (from: string | null) => string): Promise<void> => {
  saving.value = true;
  saveError.value = '';
  saved.value = '';
  try {
    const result = await adminFetch<{ effectiveFrom: string | null }>(
      '/api/admin/ai-usage/prices',
      { method: 'PATCH', body }
    );
    saved.value = done(result.effectiveFrom);
    await load();
  } catch (error) {
    saveError.value = messageOf(error);
  } finally {
    saving.value = false;
  }
};

const save = (): Promise<void> =>
  send({ prices: changedPrices.value ?? {} }, (from) =>
    from ? `Saved. The new prices start ${when(from)}.` : 'Saved. No new price is waiting to start.'
  );

const cancel = (toolId: CreditToolId): Promise<void> =>
  send({ cancel: [toolId] }, () => `Cancelled the new ${labelOf(toolId)} price.`);

onMounted(load);
</script>
