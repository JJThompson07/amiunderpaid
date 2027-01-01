// The model is a fake throughout: these tests never call Anthropic or write to Firestore.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { APIConnectionTimeoutError, APIError } from '@anthropic-ai/sdk';
import type { Firestore } from 'firebase-admin/firestore';

const { fallbackDb } = vi.hoisted(() => ({ fallbackDb: { current: null as unknown } }));
vi.mock('../firebase', () => ({ useAdminFirestore: (): unknown => fallbackDb.current }));

const {
  AI_USAGE_RECORDS_COLLECTION,
  AI_USAGE_SUMMARIES_COLLECTION,
  callTrackedAi,
  NO_CHARGE,
  recordActionUsage,
  recordToolUsageQuietly,
  USAGE_WRITE_CAP_MS
} = await import('../aiUsage');

type Write = { collection: string; id: string; data: Record<string, unknown>; merge: boolean };
type Ref = { collection: string; id: string };
type FakeBatch = {
  set: (ref: Ref, data: Record<string, unknown>, options?: { merge?: boolean }) => void;
  commit: () => Promise<void>;
};

/** A Firestore with only `batch()`, keeping what each committed batch set. */
const fakeDb = (
  commit: () => Promise<void> = () => Promise.resolve()
): { db: Firestore; writes: Write[]; commits: number } => {
  const state = { writes: [] as Write[], commits: 0 };
  let auto = 0;
  const db = {
    collection: (collection: string): { doc: (id?: string) => Ref } => ({
      doc: (id?: string): Ref => ({ collection, id: id ?? `auto_${++auto}` })
    }),
    batch: (): FakeBatch => {
      const pending: Write[] = [];
      return {
        set: (ref, data, options): void => {
          pending.push({ ...ref, data, merge: options?.merge === true });
        },
        commit: async (): Promise<void> => {
          await commit();
          state.commits += 1;
          state.writes.push(...pending);
        }
      };
    }
  };
  return {
    db: db as unknown as Firestore,
    get writes(): Write[] {
      return state.writes;
    },
    get commits(): number {
      return state.commits;
    }
  };
};

const NOW = new Date('2026-12-31T15:42:11.123Z');
const params = {
  model: 'claude-sonnet-5-5',
  max_tokens: 100,
  messages: [{ role: 'user' as const, content: 'the anonymised text' }]
};
const message = {
  stop_reason: 'end_turn',
  content: [{ type: 'text', text: '{}' }],
  usage: { input_tokens: 1000, output_tokens: 500, cache_read_input_tokens: 10000 }
};
const charged = {
  creditsCharged: 2,
  creditsFromFree: 1,
  creditsBought: 1,
  incomeMinor: { GBP: 10, USD: 0 }
};
const opaque = (error: unknown): Error =>
  Object.assign(new Error('opaque'), { cause: error, statusCode: 503 });

type Create = (body: unknown) => Promise<unknown>;
const call = (create: Create): Parameters<typeof callTrackedAi>[0] => ({
  toolId: 'cv_reread' as const,
  depth: 'base' as const,
  country: 'uk' as const,
  client: { messages: { create } } as never,
  params,
  mapProviderError: opaque
});

const recordOf = (writes: Write[]): Record<string, unknown> =>
  writes.find((write) => write.collection === AI_USAGE_RECORDS_COLLECTION)!.data;

let logError: ReturnType<typeof vi.spyOn>;

beforeEach(() => {
  fallbackDb.current = null;
  logError = vi.spyOn(console, 'error').mockImplementation(() => undefined);
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('callTrackedAi', () => {
  it('records a use that worked: tokens, cost, charge, month, and nothing about the person', async () => {
    const store = fakeDb();
    const create = vi.fn().mockResolvedValue(message);
    const value = await callTrackedAi(
      call(create),
      async () => ({ value: 'the read', charge: charged }),
      { db: store.db, now: NOW }
    );
    expect(value).toBe('the read');
    expect(create).toHaveBeenCalledWith(params);
    const record = recordOf(store.writes);
    expect(record).toMatchObject({
      toolId: 'cv_reread',
      usesAi: true,
      model: 'claude-sonnet-5-5',
      depth: 'base',
      inputTokens: 1000,
      outputTokens: 500,
      cacheWriteTokens: 0,
      cacheReadTokens: 10000,
      costUsd: 0.008,
      pricingCheckedAt: '2026-12-31',
      outcome: 'worked',
      ...charged,
      country: 'uk',
      month: '2026-12'
    });
    // no way back to a person: no user, no target, no finer time
    expect(Object.keys(record).sort()).toEqual(
      [
        'toolId',
        'usesAi',
        'model',
        'depth',
        'inputTokens',
        'outputTokens',
        'cacheWriteTokens',
        'cacheReadTokens',
        'costUsd',
        'pricingCheckedAt',
        'durationMs',
        'outcome',
        'creditsCharged',
        'creditsFromFree',
        'creditsBought',
        'incomeMinor',
        'country',
        'month'
      ].sort()
    );
    expect(JSON.stringify(record)).not.toContain('anonymised text');
    // the record and this month's and all time's totals, in one batch
    expect(store.commits).toBe(1);
    expect(
      store.writes
        .filter((write) => write.collection === AI_USAGE_SUMMARIES_COLLECTION)
        .map((write) => [write.id, write.merge])
    ).toEqual([
      ['cv_reread__base__2026-12', true],
      ['cv_reread__base__total', true]
    ]);
    const summary = store.writes.find((write) => write.id === 'cv_reread__base__total')!.data;
    expect(summary).toMatchObject({ toolId: 'cv_reread', depth: 'base', period: 'total' });
    expect(Object.keys(summary)).toEqual(
      expect.arrayContaining(['count', 'costCount', 'costSumUsd', 'costBuckets', 'incomeMinorSum'])
    );
  });

  it('files a path plan under its length band with its moves, still with nothing about the person', async () => {
    const store = fakeDb();
    await callTrackedAi(
      {
        ...call(vi.fn().mockResolvedValue(message)),
        toolId: 'define_your_path_dive',
        depth: 'deeper',
        moves: 5,
        lengthBand: 'extend'
      },
      async () => ({ value: 'the plan', charge: charged }),
      { db: store.db, now: NOW }
    );
    expect(recordOf(store.writes)).toMatchObject({
      toolId: 'define_your_path_dive',
      depth: 'deeper',
      moves: 5,
      lengthBand: 'extend'
    });
    expect(
      store.writes
        .filter((write) => write.collection === AI_USAGE_SUMMARIES_COLLECTION)
        .map((write) => write.id)
    ).toEqual(['define_your_path_dive__extend__2026-12', 'define_your_path_dive__extend__total']);
    expect(
      store.writes.find((write) => write.id === 'define_your_path_dive__extend__total')!.data
    ).toMatchObject({ lengthBand: 'extend', depth: 'deeper' });
  });

  it('records a timeout with an unknown cost and no charge, then throws the caller’s error', async () => {
    const store = fakeDb();
    const timeout = new APIConnectionTimeoutError();
    await expect(
      callTrackedAi(
        call(vi.fn().mockRejectedValue(timeout)),
        async () => ({ value: 1, charge: charged }),
        {
          db: store.db,
          now: NOW
        }
      )
    ).rejects.toMatchObject({ message: 'opaque', cause: timeout });
    expect(recordOf(store.writes)).toMatchObject({
      outcome: 'timed_out',
      inputTokens: null,
      costUsd: null,
      pricingCheckedAt: null,
      ...NO_CHARGE
    });
    // an unknown cost stays out of the averages
    const summary = store.writes.find((write) => write.id === 'cv_reread__base__total')!.data;
    expect(summary).not.toHaveProperty('costCount');
    expect(summary).not.toHaveProperty('costBuckets');
  });

  it('records a provider failure as failed', async () => {
    const store = fakeDb();
    const failure = APIError.generate(529, undefined, 'overloaded', new Headers());
    await expect(
      callTrackedAi(
        call(vi.fn().mockRejectedValue(failure)),
        async () => ({ value: 1, charge: NO_CHARGE }),
        {
          db: store.db
        }
      )
    ).rejects.toMatchObject({ message: 'opaque' });
    expect(recordOf(store.writes)).toMatchObject({ outcome: 'failed', costUsd: null });
  });

  it('keeps the billed tokens when the answer is refused or the charge fails, charging nothing', async () => {
    const store = fakeDb();
    const refused = new Error('answer does not match the schema');
    await expect(
      callTrackedAi(call(vi.fn().mockResolvedValue(message)), () => Promise.reject(refused), {
        db: store.db
      })
    ).rejects.toBe(refused);
    expect(recordOf(store.writes)).toMatchObject({
      outcome: 'failed',
      inputTokens: 1000,
      costUsd: 0.008,
      creditsCharged: 0
    });
  });

  it('records an unknown model with its tokens and no cost', async () => {
    const store = fakeDb();
    await callTrackedAi(
      {
        ...call(vi.fn().mockResolvedValue(message)),
        params: { ...params, model: 'claude-unknown-9' }
      },
      async () => ({ value: 1, charge: NO_CHARGE }),
      { db: store.db }
    );
    expect(recordOf(store.writes)).toMatchObject({
      model: 'claude-unknown-9',
      inputTokens: 1000,
      costUsd: null,
      pricingCheckedAt: null
    });
  });

  it('still answers when the usage write fails, logging it without the error’s secrets', async () => {
    const store = fakeDb(() => Promise.reject(new Error('write refused ?key=sk-secret')));
    await expect(
      callTrackedAi(
        call(vi.fn().mockResolvedValue(message)),
        async () => ({ value: 'ok', charge: NO_CHARGE }),
        {
          db: store.db
        }
      )
    ).resolves.toBe('ok');
    expect(logError).toHaveBeenCalledWith(
      'AI usage record failed:',
      expect.not.stringContaining('sk-secret')
    );
  });
});

describe('recordToolUsageQuietly', () => {
  const use = {
    toolId: 'cv_score' as const,
    usesAi: true,
    model: 'claude-sonnet-5-5',
    depth: 'base' as const,
    inputTokens: 1,
    outputTokens: 1,
    cacheWriteTokens: 0,
    cacheReadTokens: 0,
    costUsd: 0.001,
    pricingCheckedAt: '2026-12-31',
    durationMs: 5,
    outcome: 'worked' as const,
    ...NO_CHARGE,
    country: 'usa' as const
  };

  it('writes nothing under e2e, whose server holds the production credentials', async () => {
    vi.stubEnv('E2E', 'true');
    const store = fakeDb();
    await recordToolUsageQuietly(use, { db: store.db });
    expect(store.commits).toBe(0);
  });

  it('goes on without a write slower than the cap', async () => {
    vi.useFakeTimers();
    const store = fakeDb(() => new Promise(() => undefined));
    const done = recordToolUsageQuietly(use, { db: store.db });
    await vi.advanceTimersByTimeAsync(USAGE_WRITE_CAP_MS);
    await expect(done).resolves.toBeUndefined();
  });

  it('logs and drops a failure to reach Firestore at all', async () => {
    fallbackDb.current = {
      batch: (): never => {
        throw new Error('no credentials');
      }
    };
    await expect(recordToolUsageQuietly(use)).resolves.toBeUndefined();
    expect(logError).toHaveBeenCalledWith('AI usage record failed:', 'no credentials');
    logError.mockClear();
    fallbackDb.current = {
      batch: (): never => {
        throw 'not an error';
      }
    };
    await recordToolUsageQuietly(use);
    expect(logError).toHaveBeenCalledWith('AI usage record failed:', 'not an error');
  });
});

describe('recordActionUsage', () => {
  it('records a charged action with no AI: no model, no tokens, no AI cost', async () => {
    const store = fakeDb();
    await recordActionUsage(
      {
        toolId: 'define_your_path',
        country: 'uk',
        charge: { ...NO_CHARGE, creditsCharged: 1, creditsBought: 1 }
      },
      { db: store.db, now: NOW }
    );
    expect(recordOf(store.writes)).toMatchObject({
      toolId: 'define_your_path',
      usesAi: false,
      model: null,
      depth: null,
      inputTokens: null,
      costUsd: null,
      outcome: 'worked',
      creditsCharged: 1,
      durationMs: 0,
      month: '2026-12'
    });
    expect(store.writes.map((write) => write.id)).toContain('define_your_path__flat__total');
  });
});
