<template>
  <div class="max-w-6xl p-6 mx-auto space-y-8">
    <div>
      <h1 class="text-3xl font-bold text-slate-900">Admin Actions</h1>
      <p class="text-slate-600 mt-1">
        Run manual, long-running, or periodic server tasks and watch their progress live.
      </p>
    </div>

    <div class="grid gap-6 md:grid-cols-2">
      <div class="p-6 bg-white border rounded-xl border-slate-200 shadow-sm space-y-4">
        <div class="flex items-center gap-2">
          <DatabaseZap class="w-5 h-5 text-indigo-600" />
          <h2 class="text-xl font-bold text-slate-900">Cache Cleanup</h2>
        </div>
        <p class="text-sm text-slate-600">
          Instantly purge expired market-data cache entries: job listing and salary distribution
          responses past their TTL, plus legacy entries predating the expiry field.
        </p>

        <AmIButton
          block
          :disabled="runningActions['clean-cache']"
          class="flex items-center gap-2 bg-indigo-600 hover:bg-indigo-700 text-white"
          @click="runCacheCleanup">
          <span class="flex gap-2 items-center">
            <RefreshCcw v-if="runningActions['clean-cache']" class="w-4 h-4 animate-spin" />
            <Trash2 v-else class="w-4 h-4" />
            {{ runningActions['clean-cache'] ? 'Cleaning Cache...' : 'Run Cache Cleanup' }}
          </span>
        </AmIButton>
      </div>

      <div class="p-6 bg-white border rounded-xl border-slate-200 shadow-sm space-y-4">
        <div class="flex items-center gap-2">
          <TrendingUp class="w-5 h-5 text-emerald-600" />
          <h2 class="text-xl font-bold text-slate-900">Sync Industry Trends (Cron)</h2>
        </div>
        <p class="text-sm text-slate-600">
          Pulls monthly average earnings by industry from the ONS (UK, Average Weekly Earnings by
          industry, not seasonally adjusted) and the BLS (US, Current Employment Statistics). The
          daily cron only writes when a new month is out; this button always rewrites. A source that
          fails keeps its last good data.
        </p>

        <table class="w-full text-sm text-left">
          <thead class="text-2xs uppercase tracking-wider text-slate-400">
            <tr>
              <th class="py-1 pr-4">Source</th>
              <th class="py-1 pr-4">Latest month</th>
              <th class="py-1 pr-4">Last successful sync</th>
              <th class="py-1">Last error</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="row in trendsStatus" :key="row.country" class="border-t border-slate-100">
              <td class="py-2 pr-4 font-bold text-slate-700">{{ TRENDS_LABELS[row.country] }}</td>
              <td class="py-2 pr-4 text-slate-600">{{ row.latestMonth ?? '—' }}</td>
              <td class="py-2 pr-4 text-slate-600">{{ formatDate(row.lastSyncedAt) }}</td>
              <td class="py-2" :class="row.lastError ? 'text-red-600' : 'text-slate-400'">
                {{ row.lastError ? `${row.lastError} (${formatDate(row.lastCheckedAt)})` : 'None' }}
              </td>
            </tr>
          </tbody>
        </table>

        <AmIButton
          block
          :disabled="runningActions['sync-trends']"
          class="flex items-center gap-2 bg-emerald-600 hover:bg-emerald-700 text-white"
          @click="runSyncTrends">
          <span class="flex gap-2 items-center">
            <RefreshCcw v-if="runningActions['sync-trends']" class="w-4 h-4 animate-spin" />
            <TrendingUp v-else class="w-4 h-4" />
            {{ runningActions['sync-trends'] ? 'Syncing...' : 'Run Trends Sync' }}
          </span>
        </AmIButton>
      </div>

      <div
        class="p-6 bg-white border rounded-xl border-slate-200 shadow-sm space-y-4 md:col-span-2">
        <div class="flex items-center gap-2">
          <Landmark class="w-5 h-5 text-sky-600" />
          <h2 class="text-xl font-bold text-slate-900">Sync UK and US Economics (Cron)</h2>
        </div>
        <p class="text-sm text-slate-600">
          Refreshes CPIH inflation, ONS private rents and Land Registry house prices for the UK, and
          Census rents and home values and BLS prices by Census division for the US, as the monthly
          cron does on the 20th. A source that fails keeps its last good data.
        </p>

        <table class="w-full text-sm text-left">
          <thead class="text-2xs uppercase tracking-wider text-slate-400">
            <tr>
              <th class="py-1 pr-4">Source</th>
              <th class="py-1 pr-4">Data month</th>
              <th class="py-1 pr-4">Last successful sync</th>
              <th class="py-1">Last error</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="row in economicsStatus" :key="row.source" class="border-t border-slate-100">
              <td class="py-2 pr-4 font-bold text-slate-700">{{ ECONOMICS_LABELS[row.source] }}</td>
              <td class="py-2 pr-4 text-slate-600">{{ row.month ?? '—' }}</td>
              <td class="py-2 pr-4 text-slate-600">{{ formatDate(row.updatedAt) }}</td>
              <td class="py-2" :class="row.lastError ? 'text-red-600' : 'text-slate-400'">
                {{ row.lastError ? `${row.lastError} (${formatDate(row.lastErrorAt)})` : 'None' }}
              </td>
            </tr>
          </tbody>
        </table>

        <AmIButton
          block
          :disabled="runningActions['sync-economics']"
          class="flex items-center gap-2 bg-sky-600 hover:bg-sky-700 text-white"
          @click="runSyncEconomics">
          <span class="flex gap-2 items-center">
            <RefreshCcw v-if="runningActions['sync-economics']" class="w-4 h-4 animate-spin" />
            <Landmark v-else class="w-4 h-4" />
            {{ runningActions['sync-economics'] ? 'Syncing...' : 'Run economics sync now' }}
          </span>
        </AmIButton>
      </div>
    </div>

    <div class="p-6 bg-white border rounded-xl border-slate-200 shadow-sm space-y-4">
      <div class="flex items-center gap-2">
        <Terminal class="w-5 h-5 text-slate-600" />
        <h2 class="text-xl font-bold text-slate-900">Action Log</h2>
      </div>

      <div
        ref="terminalRef"
        class="p-4 overflow-y-auto text-sm bg-slate-900 rounded-xl h-64 font-mono">
        <p v-if="logs.length === 0" class="text-slate-500">No actions run yet.</p>
        <p v-for="log in logs" :key="log.id" :class="logColorClass(log.type)">
          [{{ log.timestamp }}] {{ log.text }}
        </p>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { DatabaseZap, Landmark, RefreshCcw, Terminal, Trash2, TrendingUp } from 'lucide-vue-next';
import type { EconomicsSourceStatus } from '../../../server/api/admin/economics-status.get';
import type { EconomicsSyncSummary } from '../../../server/utils/economicsSync';
import type { TrendsSourceStatus } from '../../../server/api/admin/sync-trends-status.get';
import type { IndustryTrendsSyncSummary } from '../../../server/utils/industryTrendsSync';

// Protect this route with your admin middleware
definePageMeta({
  middleware: 'admin'
});

type LogMessage = {
  id: string;
  timestamp: string;
  text: string;
  type: 'info' | 'success' | 'error';
};

const adminFetch = useAdminFetch();

const logs = ref<LogMessage[]>([]);
const terminalRef = ref<HTMLElement | null>(null);
// Keyed by action, rather than one shared boolean, so the two Action Cards
// disable independently -- running Cache Cleanup shouldn't block Sync
// Industry Trends from also being started.
const runningActions = reactive<Record<string, boolean>>({});

const addLog = async (text: string, type: LogMessage['type']): Promise<void> => {
  logs.value.push({
    id: crypto.randomUUID(),
    timestamp: new Date().toLocaleTimeString(),
    text,
    type
  });
  await nextTick();
  if (terminalRef.value) {
    terminalRef.value.scrollTop = terminalRef.value.scrollHeight;
  }
};

const logColorClass = (type: LogMessage['type']): string => {
  if (type === 'success') {
    return 'text-emerald-400';
  }
  if (type === 'error') {
    return 'text-red-400';
  }
  return 'text-slate-300';
};

// Every action follows the same protocol -- starting log, await, then a
// success or error log -- so this is the one place that owns it instead of
// duplicating try/catch/log boilerplate in each action handler below.
const executeAction = async (
  key: string,
  label: string,
  apiCall: () => Promise<string>
): Promise<void> => {
  if (runningActions[key]) {
    return;
  }
  runningActions[key] = true;
  await addLog(`Starting ${label}...`, 'info');

  try {
    const successMessage = await apiCall();
    await addLog(successMessage, 'success');
  } catch (error) {
    await addLog(error instanceof Error ? error.message : `Failed to run ${label}.`, 'error');
  } finally {
    runningActions[key] = false;
  }
};

const runCacheCleanup = (): Promise<void> => {
  if (
    !confirm(
      'Are you sure you want to run the cache cleanup? This will delete all expired entries.'
    )
  ) {
    return Promise.resolve();
  }

  return executeAction('clean-cache', 'Cache Cleanup', async () => {
    const res = await adminFetch<{ stats: { deletedJobs: number; deletedDistributions: number } }>(
      '/api/admin/clean-cache',
      { method: 'POST' }
    );
    return `Success: Deleted ${res.stats.deletedJobs} jobs & ${res.stats.deletedDistributions} distributions.`;
  });
};

const TRENDS_LABELS: Record<TrendsSourceStatus['country'], string> = {
  gb: 'UK (ONS AWE)',
  us: 'US (BLS CES)'
};
const trendsStatus = ref<TrendsSourceStatus[]>([]);

const loadTrendsStatus = async (): Promise<void> => {
  try {
    trendsStatus.value = await adminFetch<TrendsSourceStatus[]>('/api/admin/sync-trends-status');
  } catch (error) {
    await addLog(
      `Could not load industry trends sync status: ${error instanceof Error ? error.message : 'unknown error'}`,
      'error'
    );
  }
};

const runSyncTrends = (): Promise<void> =>
  executeAction('sync-trends', 'Sync Industry Trends', async () => {
    const res = await adminFetch<IndustryTrendsSyncSummary>('/api/admin/sync-trends', {
      method: 'POST',
      body: { force: true }
    });
    await loadTrendsStatus();
    const outcomes = res.results
      .map((result) =>
        result.status === 'ok'
          ? `${TRENDS_LABELS[result.country]} ✓ ${result.latestMonth} (${result.industryCount} industries)`
          : `${TRENDS_LABELS[result.country]} ✗ ${result.error}`
      )
      .join('; ');
    if (res.failed > 0) {
      throw new Error(`Industry trends sync: ${res.failed} failed. ${outcomes}`);
    }
    return `Success: ${outcomes}.`;
  });

const ECONOMICS_LABELS: Record<EconomicsSourceStatus['source'], string> = {
  cpih: 'CPIH inflation',
  rents: 'Private rents',
  'house-prices': 'House prices (UK HPI)',
  'us-housing': 'US rent and home values (Census ACS)',
  'us-cpi': 'US inflation (BLS CPI divisions)'
};
const economicsStatus = ref<EconomicsSourceStatus[]>([]);

const formatDate = (iso: string | null): string =>
  iso ? new Date(iso).toLocaleString('en-GB') : 'Never';

const loadEconomicsStatus = async (): Promise<void> => {
  try {
    economicsStatus.value = await adminFetch<EconomicsSourceStatus[]>(
      '/api/admin/economics-status'
    );
  } catch (error) {
    await addLog(
      `Could not load economics sync status: ${error instanceof Error ? error.message : 'unknown error'}`,
      'error'
    );
  }
};

const runSyncEconomics = (): Promise<void> =>
  executeAction('sync-economics', 'Economics Sync', async () => {
    const res = await adminFetch<EconomicsSyncSummary>('/api/admin/sync-economics', {
      method: 'POST'
    });
    await loadEconomicsStatus();
    const outcomes = res.results
      .map((result) =>
        result.status === 'ok'
          ? `${ECONOMICS_LABELS[result.source]} ✓ ${result.month}`
          : `${ECONOMICS_LABELS[result.source]} ✗ ${result.error}`
      )
      .join('; ');
    if (res.failed > 0) {
      throw new Error(`Economics sync: ${res.failed} failed. ${outcomes}`);
    }
    return `Success: ${outcomes}.`;
  });

onMounted(() => Promise.all([loadEconomicsStatus(), loadTrendsStatus()]));
</script>
