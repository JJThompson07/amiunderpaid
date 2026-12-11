// Nightly pre-warm of UK live searches (openspec reed-percentiles-and-geo-cascade, design D5).
// Ranks the last 30 days of UK searches by how often each one was made, then refreshes the ones
// whose cached entry is missing or expires within 24 hours, most-searched first, through the same
// path a page uses (refreshLiveEntry: Reed budget, single-flight, both caches). It stops at the
// call budget, when the Reed budget refuses, or after 240s, inside the 300s function limit.
//
// Reads ~30 days of search_history each night (128 docs in the last 30 days on 2026-11-30). If
// that grows past ~50k a month, switch to a daily rollup doc.
import type { Firestore } from 'firebase-admin/firestore';
import { useAdminFirestore } from './firebase';
import {
  liveCacheKey,
  LiveQuotaExhaustedError,
  parseLiveSearch,
  readLiveCacheEntry,
  REED_CALLS_PER_SEARCH,
  refreshLiveEntry
} from './liveSearch';
import type { LiveSearch } from './liveSearch';
import { redactCredentials } from '~~/shared/utils/sanitize';

const DAY_MS = 24 * 60 * 60 * 1000;
export const DEMAND_WINDOW_DAYS = 30;
export const PREWARM_TIME_LIMIT_MS = 240_000;
// A few searches at a time: Reed takes 1–6s a search, so one at a time can't use the budget in 240s
const CONCURRENCY = 4;
const MAX_LISTED_FAILURES = 10;

export type DemandEntry = { search: LiveSearch; searches: number };

export type PrewarmStop = 'done' | 'budget' | 'quota' | 'time';

export type PrewarmSummary = {
  ranked: number;
  refreshed: number;
  skippedFresh: number;
  failed: number;
  callsSpent: number;
  stopped: PrewarmStop;
  /** Up to 10 failure messages, credentials redacted. */
  failures: string[];
};

type HistoryDoc = {
  title?: unknown;
  location?: unknown;
  schedule?: unknown;
  contract?: unknown;
  category?: unknown;
  country?: unknown;
};

/**
 * UK searches from the last `days` days as live searches, most-searched first. Only the fields it
 * uses are read. Country is filtered in memory, so the query needs no composite index.
 */
export const rankDemand = async (
  db: Firestore,
  days: number = DEMAND_WINDOW_DAYS,
  now: number = Date.now()
): Promise<DemandEntry[]> => {
  const snap = await db
    .collection('search_history')
    .where('timestamp', '>=', new Date(now - days * DAY_MS))
    .select('title', 'location', 'schedule', 'contract', 'category', 'country', 'timestamp')
    .get();

  const counts = new Map<string, DemandEntry>();
  for (const doc of snap.docs) {
    const data = doc.data() as HistoryDoc;
    if (String(data.country ?? '').toUpperCase() !== 'UK') {
      continue;
    }
    // A null schedule/contract is what a page sends as the default full-time/permanent
    const search = parseLiveSearch({
      title: data.title,
      location: data.location,
      country: 'gb',
      jobType: data.schedule,
      contractType: data.contract,
      category: data.category
    });
    if (!search.title) {
      continue;
    }
    // Searches that share a cache document are one demand entry ("London" and "london")
    const key = liveCacheKey(search);
    const entry = counts.get(key) ?? { search, searches: 0 };
    entry.searches++;
    counts.set(key, entry);
  }
  return [...counts.values()].sort((a, b) => b.searches - a.searches);
};

export type PrewarmOptions = {
  db?: Firestore;
  now?: number;
  /** The wall clock, for the time limit (tests replace it). */
  clock?: () => number;
  timeLimitMs?: number;
};

/** Refreshes ranked UK searches until the budget, the Reed quota or the time limit stops it. */
export const prewarm = async (
  budget: number,
  options: PrewarmOptions = {}
): Promise<PrewarmSummary> => {
  const db = options.db ?? useAdminFirestore();
  const clock = options.clock ?? Date.now;
  const now = options.now ?? clock();
  const timeLimit = options.timeLimitMs ?? PREWARM_TIME_LIMIT_MS;
  const started = clock();

  const ranked = await rankDemand(db, DEMAND_WINDOW_DAYS, now);
  const summary: PrewarmSummary = {
    ranked: ranked.length,
    refreshed: 0,
    skippedFresh: 0,
    failed: 0,
    callsSpent: 0,
    stopped: 'done',
    failures: []
  };
  let next = 0;
  let stop: PrewarmStop | null = null;

  // Checked again after every await: another worker may have stopped the run meanwhile, and the
  // first reason to stop it is the one reported
  const halted = (): boolean => {
    if (!stop && clock() - started >= timeLimit) {
      stop = 'time';
    }
    return stop !== null;
  };

  const worker = async (): Promise<void> => {
    while (!halted() && next < ranked.length) {
      const { search } = ranked[next++]!;
      // Fresh for at least another day: tonight's refresh would only spend calls
      if (await readLiveCacheEntry(db, search, { now: now + DAY_MS })) {
        summary.skippedFresh++;
        continue;
      }
      if (halted()) {
        return;
      }
      if (summary.callsSpent + REED_CALLS_PER_SEARCH > budget) {
        stop ??= 'budget';
        return;
      }
      summary.callsSpent += REED_CALLS_PER_SEARCH;
      try {
        await refreshLiveEntry(db, search);
        summary.refreshed++;
      } catch (error) {
        if (error instanceof LiveQuotaExhaustedError) {
          // refused before Reed was called, so nothing was spent
          summary.callsSpent -= REED_CALLS_PER_SEARCH;
          stop ??= 'quota';
          return;
        }
        // A failed refresh leaves the old entry alone, so tomorrow retries it
        summary.failed++;
        if (summary.failures.length < MAX_LISTED_FAILURES) {
          summary.failures.push(
            `${search.title} / ${search.location || 'UK'}: ${redactCredentials(
              error instanceof Error ? error.message : String(error)
            )}`
          );
        }
      }
    }
  };

  await Promise.all(Array.from({ length: CONCURRENCY }, worker));
  summary.stopped = stop ?? 'done';
  return summary;
};
