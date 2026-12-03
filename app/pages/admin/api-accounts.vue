<template>
  <div class="min-h-screen bg-slate-50 p-4 pt-24 pb-32">
    <SectionSharedBackdrop bg-from="from-secondary-900/50" />

    <div class="px-6 md:px-8 max-w-7xl mx-auto w-full relative">
      <header class="mb-8">
        <h1 class="text-2xl font-black text-slate-900">{{ $t('admin.api-accounts.title') }}</h1>
        <p class="text-slate-500 mt-1">{{ $t('admin.api-accounts.subtitle') }}</p>
      </header>

      <!-- Month -->
      <div
        class="flex flex-wrap items-center justify-between gap-3 mb-6 bg-white rounded-xl shadow-sm px-5 py-3">
        <span class="text-base font-black text-slate-900 tracking-wide" data-testid="report-month">
          {{ report ? monthLabel(report.month) : '' }}
        </span>
        <div class="flex gap-2" role="group" :aria-label="$t('admin.api-accounts.month')">
          <button
            v-for="option in MONTH_OPTIONS"
            :key="option"
            class="px-3 py-1.5 text-sm font-semibold rounded-lg transition-colors"
            :class="
              which === option
                ? 'bg-slate-900 text-white'
                : 'text-slate-600 hover:text-slate-900 hover:bg-slate-100'
            "
            type="button"
            :aria-pressed="which === option"
            @click="which = option">
            {{ $t(`admin.api-accounts.${option}-month`) }}
          </button>
        </div>
      </div>

      <p v-if="loadError" role="alert" class="mb-4 text-sm font-semibold text-red-600">
        {{ loadError }}
      </p>
      <p v-if="report && !report.complete" class="mb-4 text-sm text-amber-700">
        {{ $t('admin.api-accounts.incomplete') }}
      </p>

      <!-- Totals by plan -->
      <div v-if="report?.totals.length" class="grid gap-3 mb-6 sm:grid-cols-2 lg:grid-cols-4">
        <div
          v-for="total in report.totals"
          :key="total.plan"
          class="p-4 bg-white rounded-xl shadow-sm"
          :data-testid="`total-${total.plan}`">
          <p class="text-xs font-black tracking-widest uppercase text-slate-500">
            {{ total.plan }}
          </p>
          <p class="mt-1 text-lg font-black text-slate-900">
            {{ $t('admin.api-accounts.total-accounts', { count: total.accounts }, total.accounts) }}
          </p>
          <p class="text-xs text-slate-500">
            {{ $t('admin.api-accounts.total-requests', { count: format(total.used) }, total.used) }}
            <template v-if="total.overage > 0">
              · {{ $t('admin.api-accounts.total-overage', { count: format(total.overage) }) }}
            </template>
          </p>
        </div>
      </div>

      <AmITable
        :columns="columns"
        :data="rows"
        min-width="min-w-[1100px]"
        :empty-message="
          pending ? $t('admin.api-accounts.loading') : $t('admin.api-accounts.empty')
        ">
        <template #account="{ row }">
          <div class="flex flex-col">
            <span class="text-sm font-bold text-slate-900">
              {{ asRow(row).email ?? $t('admin.api-accounts.no-email') }}
            </span>
            <span class="text-[11px] text-slate-400">{{ asRow(row).uid }}</span>
            <span class="text-[11px] text-slate-500">
              {{ $t('admin.api-accounts.signed-up', { date: formatDate(asRow(row).createdAt) }) }}
            </span>
          </div>
        </template>
        <template #plan="{ row }">
          <div class="flex flex-col">
            <span class="text-sm font-semibold text-slate-800">{{ asRow(row).plan }}</span>
            <span class="text-[11px] text-slate-500">{{ asRow(row).status ?? '–' }}</span>
          </div>
        </template>
        <template #usage="{ row }">
          <span
            class="text-sm font-semibold text-slate-800"
            :data-testid="`usage-${asRow(row).uid}`">
            {{
              asRow(row).allowance === null
                ? $t('admin.api-accounts.used-unlimited', { used: format(asRow(row).used) })
                : $t('admin.api-accounts.used-of', {
                    used: format(asRow(row).used),
                    allowance: format(asRow(row).allowance ?? 0)
                  })
            }}
          </span>
        </template>
        <template #overage="{ row }">
          <div v-if="asRow(row).overage !== null" class="flex flex-col">
            <span class="text-sm font-semibold text-slate-800">
              {{ format(asRow(row).overage ?? 0) }}
            </span>
            <span class="text-[11px] text-slate-500">
              {{
                $t('admin.api-accounts.reported', {
                  count: format(asRow(row).reportedOverage ?? 0)
                })
              }}
            </span>
          </div>
          <span v-else class="text-sm text-slate-400">–</span>
        </template>
        <template #keys="{ row }">
          <div class="flex flex-col">
            <span class="text-sm font-semibold text-slate-800">{{ asRow(row).activeKeys }}</span>
            <span class="text-[11px] text-slate-500">
              {{
                asRow(row).lastUsedAt
                  ? $t('admin.api-accounts.last-used', { date: formatDate(asRow(row).lastUsedAt) })
                  : $t('admin.api-accounts.never-used')
              }}
            </span>
          </div>
        </template>
        <template #bonus="{ row }">
          <div class="flex flex-col gap-2">
            <span
              class="text-sm font-semibold text-slate-800"
              :data-testid="`bonus-${asRow(row).uid}`">
              {{ asRow(row).family === 'enterprise' ? '–' : format(asRow(row).bonus) }}
            </span>
            <template
              v-if="
                loadedWhich === 'current' &&
                asRow(row).family !== 'enterprise' &&
                controls[asRow(row).uid]
              ">
              <form class="flex items-center gap-1.5" @submit.prevent="adjust(asRow(row).uid)">
                <select
                  v-model="controls[asRow(row).uid]!.sign"
                  class="px-2 py-1 text-sm border rounded-lg border-slate-300"
                  :aria-label="$t('admin.api-accounts.bonus-direction')">
                  <option value="add">+</option>
                  <option value="remove">−</option>
                </select>
                <input
                  v-model.number="controls[asRow(row).uid]!.amount"
                  type="number"
                  min="1"
                  :max="MAX_CHANGE"
                  step="1"
                  required
                  class="w-24 px-2 py-1 text-sm border rounded-lg border-slate-300"
                  :aria-label="$t('admin.api-accounts.bonus-amount')" />
                <button
                  type="submit"
                  class="px-2.5 py-1 text-xs font-bold text-white rounded-lg bg-slate-900 disabled:opacity-40"
                  :disabled="controls[asRow(row).uid]!.busy">
                  {{ $t('admin.api-accounts.apply') }}
                </button>
              </form>
              <span
                v-if="controls[asRow(row).uid]!.error"
                role="alert"
                class="text-[11px] font-semibold text-red-600">
                {{ controls[asRow(row).uid]!.error }}
              </span>
            </template>
          </div>
        </template>
      </AmITable>
    </div>
  </div>
</template>

<script setup lang="ts">
// The admin report of BenchmarkMyRole API accounts, and bonus calls (openspec admin-api-accounts).
import { definePageMeta } from '#imports';

type Family = 'free' | 'hobby' | 'team' | 'enterprise';
type Row = {
  uid: string;
  email: string | null;
  createdAt: string | null;
  plan: string;
  family: Family;
  status: string | null;
  used: number;
  paidFor: number | null;
  bonus: number;
  allowance: number | null;
  overage: number | null;
  reportedOverage: number | null;
  activeKeys: number;
  lastUsedAt: string | null;
};
type Report = {
  month: string;
  complete: boolean;
  totals: { plan: string; accounts: number; used: number; overage: number }[];
  accounts: Row[];
};
type Which = 'current' | 'previous';
type Control = { sign: 'add' | 'remove'; amount: number | null; busy: boolean; error: string };

definePageMeta({ middleware: 'admin' });

const MONTH_OPTIONS: readonly Which[] = ['current', 'previous'];
const MAX_CHANGE = 100_000;

const { t } = useI18n();
const adminFetch = useAdminFetch();

const columns = [
  { key: 'account', label: t('admin.api-accounts.col-account') },
  { key: 'plan', label: t('admin.api-accounts.col-plan') },
  { key: 'usage', label: t('admin.api-accounts.col-usage') },
  { key: 'bonus', label: t('admin.api-accounts.col-bonus'), class: 'w-64' },
  { key: 'overage', label: t('admin.api-accounts.col-overage') },
  { key: 'keys', label: t('admin.api-accounts.col-keys') }
];

const which = ref<Which>('current');
const report = ref<Report | null>(null);
const pending = ref(false);
const loadError = ref('');
// the month the report on screen is for, which lags `which` while a switch is loading
const loadedWhich = ref<Which | null>(null);
let loadSeq = 0;
const controls = reactive<Record<string, Control>>({});

const rows = computed(() => (report.value?.accounts ?? []) as unknown as Record<string, unknown>[]);
const asRow = (row: Record<string, unknown>): Row => row as unknown as Row;

// One control per account, made when its row arrives rather than while the table renders
const ensureControls = (accounts: Row[]): void => {
  for (const { uid } of accounts) {
    controls[uid] ??= { sign: 'add', amount: null, busy: false, error: '' };
  }
};

const format = (value: number): string => value.toLocaleString('en-GB');
const formatDate = (iso: string | null): string =>
  iso ? new Date(iso).toLocaleDateString('en-GB', { timeZone: 'UTC' }) : '–';
const monthLabel = (month: string): string =>
  new Date(`${month}-01T00:00:00Z`).toLocaleString('en-GB', {
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC'
  });

const errorMessage = (error: unknown): string => {
  const data = (error as { data?: { statusMessage?: unknown } })?.data;
  return typeof data?.statusMessage === 'string'
    ? data.statusMessage
    : t('admin.api-accounts.failed');
};

// Only the latest request's answer is shown: a slower, older one (a quick month switch and back)
// is dropped rather than overwriting the newer month's figures
const load = async (): Promise<void> => {
  const seq = ++loadSeq;
  const target = which.value;
  pending.value = true;
  loadError.value = '';
  try {
    const data = await adminFetch<Report>('/api/admin/api-accounts', { query: { month: target } });
    if (seq !== loadSeq) {
      return;
    }
    ensureControls(data.accounts);
    report.value = data;
    loadedWhich.value = target;
  } catch (error) {
    if (seq !== loadSeq) {
      return;
    }
    report.value = null;
    loadedWhich.value = null;
    loadError.value = errorMessage(error);
  } finally {
    if (seq === loadSeq) {
      pending.value = false;
    }
  }
};

const adjust = async (uid: string): Promise<void> => {
  const state = controls[uid];
  if (!state || state.busy) {
    return;
  }
  const amount = Number(state.amount);
  state.error = '';
  if (!Number.isInteger(amount) || amount < 1 || amount > MAX_CHANGE) {
    state.error = t('admin.api-accounts.invalid-amount', { max: format(MAX_CHANGE) });
    return;
  }
  state.busy = true;
  try {
    await adminFetch<{ month: string; bonus: number }>(
      `/api/admin/api-accounts/${encodeURIComponent(uid)}/bonus`,
      { method: 'POST', body: { change: state.sign === 'add' ? amount : -amount } }
    );
    state.amount = null;
    // re-read, so the row's allowance and overage and the plan totals all reflect it
    await load();
  } catch (error) {
    state.error = errorMessage(error);
  } finally {
    state.busy = false;
  }
};

watch(which, load);
onMounted(load);
</script>
