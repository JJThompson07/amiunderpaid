import { beforeEach, describe, expect, it } from 'vitest';
import type { Firestore } from 'firebase-admin/firestore';
import {
  ADZUNA_COLLECTIONS,
  copyJobsCache,
  dryRun,
  execute,
  trendsComplete
} from '../purge-adzuna-data';

// ---------- an in-memory Firestore with just what the script calls ----------
type Data = Record<string, unknown>;
let store: Map<string, Map<string, Data>>;
let commits = 0;
let failCommitAt = -1;

const coll = (name: string): Map<string, Data> => {
  if (!store.has(name)) {
    store.set(name, new Map());
  }
  return store.get(name)!;
};

const snapshot = (name: string, entries: [string, Data][]): unknown => ({
  size: entries.length,
  empty: entries.length === 0,
  docs: entries.map(([id, data]) => ({ id, data: (): Data => data, ref: { name, id } }))
});

const query = (name: string, filter?: (data: Data) => boolean, limit?: number): unknown => ({
  get: async (): Promise<unknown> =>
    snapshot(name, [...coll(name)].filter(([, d]) => !filter || filter(d)).slice(0, limit)),
  count: () => ({
    get: async (): Promise<unknown> => ({
      data: (): { count: number } => ({ count: coll(name).size })
    })
  })
});

const db = {
  collection: (name: string): unknown => ({
    ...(query(name) as object),
    select: (): unknown => query(name),
    where: (field: string, _op: string, value: unknown): unknown =>
      query(name, (d) => d[field] === value),
    limit: (n: number): unknown => query(name, undefined, n),
    doc: (id: string): unknown => ({
      name,
      id,
      get: async (): Promise<unknown> => ({ data: (): Data | undefined => coll(name).get(id) })
    })
  }),
  batch: () => {
    const ops: (() => void)[] = [];
    return {
      set: (ref: { name: string; id: string }, data: Data): void => {
        ops.push(() => coll(ref.name).set(ref.id, data));
      },
      delete: (ref: { name: string; id: string }): void => {
        ops.push(() => coll(ref.name).delete(ref.id));
      },
      commit: async (): Promise<void> => {
        if (commits++ === failCommitAt) {
          throw new Error('deadline exceeded');
        }
        ops.forEach((op) => op());
      }
    };
  }
} as unknown as Firestore;

const NOW = Date.UTC(2026, 10, 30);
const DAY = 24 * 60 * 60 * 1000;
const ts = (ms: number): { toMillis: () => number } => ({ toMillis: () => ms });

const cacheDoc = (
  provider: string,
  country: string,
  expiresIn: number,
  extra: Data = {}
): Data => ({
  data: { provider, mean: 50000, count: 3, results: [] },
  expiresAt: ts(NOW + expiresIn),
  searchParams: { country, title: 'software engineer' },
  ...extra
});

const seedTrends = (gb: number, us: number): void => {
  for (let i = 0; i < gb; i++) {
    coll('industry_trends').set(`gb_${i}`, { country: 'gb' });
  }
  for (let i = 0; i < us; i++) {
    coll('industry_trends').set(`us_${i}`, { country: 'us' });
  }
};

// Every non-empty collection and its doc ids (reads in the fake create empty collections)
const contents = (): [string, string[]][] =>
  [...store].filter(([, docs]) => docs.size > 0).map(([name, docs]) => [name, [...docs.keys()]]);

let lines: string[];
const log = (line: string): void => {
  lines.push(line);
};

describe('purge-adzuna-data', () => {
  beforeEach(() => {
    store = new Map();
    commits = 0;
    failCommitAt = -1;
    lines = [];
  });

  describe('copyJobsCache', () => {
    it('copies unexpired servable docs, clamps expiry and keeps admin-verified stubs', async () => {
      const source = coll('adzuna_jobs_cache');
      source.set('uk-reed', cacheDoc('reed', 'gb', 30 * DAY));
      source.set('us-jooble', cacheDoc('jooble', 'us', 2 * DAY));
      source.set('uk-jooble', cacheDoc('jooble', 'gb', 2 * DAY));
      source.set('expired', cacheDoc('reed', 'gb', -DAY));
      source.set('adzuna', cacheDoc('adzuna', 'us', DAY));
      source.set(
        'verified',
        cacheDoc('adzuna', 'gb', DAY, { gov_id_code: '2136', is_admin_verified: true })
      );
      source.set('already-there', cacheDoc('reed', 'gb', DAY));
      coll('market_jobs_cache').set('already-there', { fresh: true });

      const summary = await copyJobsCache(db, log, NOW);

      expect(summary).toEqual({ copied: 2, stubs: 1, skipped: 4 });
      const target = coll('market_jobs_cache');
      expect((target.get('uk-reed')!.expiresAt as Date).getTime()).toBe(NOW + 7 * DAY);
      expect((target.get('us-jooble')!.expiresAt as Date).getTime()).toBe(NOW + 2 * DAY);
      expect(target.get('verified')).toEqual({ gov_id_code: '2136', is_admin_verified: true });
      expect(target.get('already-there')).toEqual({ fresh: true });
      expect(target.has('uk-jooble') || target.has('expired') || target.has('adzuna')).toBe(false);
      expect(lines).toEqual(['market_jobs_cache: copied 2, admin-verified stubs 1, skipped 4']);
    });

    it('writes in batches of 500', async () => {
      for (let i = 0; i < 501; i++) {
        coll('adzuna_jobs_cache').set(`k${i}`, cacheDoc('reed', 'gb', DAY));
      }
      await copyJobsCache(db, log, NOW);
      expect(commits).toBe(2);
      expect(coll('market_jobs_cache').size).toBe(501);
    });

    it('never touches adzuna_distribution_cache', async () => {
      coll('adzuna_distribution_cache').set('k', cacheDoc('reed', 'gb', DAY));
      await copyJobsCache(db, log, NOW);
      expect(store.has('market_distribution_cache')).toBe(false);
    });
  });

  describe('dryRun', () => {
    it('reports counts, provider breakdowns and admin-verified matches without writing', async () => {
      coll('adzuna_categories').set('uk-it-jobs', {});
      coll('adzuna_jobs_cache').set('a', cacheDoc('reed', 'gb', DAY));
      coll('adzuna_jobs_cache').set('b', { searchParams: {} });
      coll('adzuna_jobs_cache').set(
        'v',
        cacheDoc('adzuna', 'us', DAY, { gov_id_code: '15-1252', is_admin_verified: true })
      );
      coll('usa_job_groups').set('15-1252', { titles: ['software engineer'] });
      coll('adzuna_distribution_cache').set('d', { data: { provider: 'jooble' } });
      seedTrends(19, 3);
      const before = contents();

      await dryRun(db, log);

      expect(lines).toEqual([
        'adzuna_categories: 1 docs',
        'adzuna_industry_trends: 0 docs',
        'adzuna_jobs_cache: 3 docs',
        '  by provider: {"reed":1,"missing":1,"adzuna":1}',
        '  admin-verified v → 15-1252 (in usa_job_groups: true)',
        'adzuna_distribution_cache: 1 docs',
        '  by provider: {"jooble":1}',
        'industry_trends gb: 19 docs',
        'industry_trends us: 3 docs'
      ]);
      expect(contents()).toEqual(before);
    });

    it('reports an admin-verified UK match missing from uk_job_groups', async () => {
      coll('adzuna_jobs_cache').set(
        'v',
        cacheDoc('adzuna', 'gb', DAY, { gov_id_code: '2136', is_admin_verified: true })
      );
      await dryRun(db, log);
      expect(lines).toContain('  admin-verified v → 2136 (in uk_job_groups: false)');
    });
  });

  describe('trendsComplete', () => {
    it.each([
      [19, 16, true],
      [19, 15, false],
      [18, 16, false]
    ])('with %i UK and %i US docs → %s', async (gb, us, expected) => {
      seedTrends(gb, us);
      expect(await trendsComplete(db, log)).toBe(expected);
    });
  });

  describe('execute', () => {
    const seedAdzuna = (perCollection: number): void => {
      for (const name of ADZUNA_COLLECTIONS) {
        for (let i = 0; i < perCollection; i++) {
          coll(name).set(`${name}-${i}`, cacheDoc('reed', 'gb', DAY));
        }
      }
    };

    it('refuses without deleting when the trends sync is incomplete', async () => {
      seedTrends(19, 0);
      seedAdzuna(2);

      expect(await execute(db, log, NOW)).toBe(false);
      expect(coll('adzuna_jobs_cache').size).toBe(2);
      expect(lines.at(-1)).toContain('Refusing to delete');
    });

    it('copies again, then empties all four collections', async () => {
      seedTrends(19, 16);
      seedAdzuna(3);

      expect(await execute(db, log, NOW)).toBe(true);
      for (const name of ADZUNA_COLLECTIONS) {
        expect(coll(name).size).toBe(0);
        expect(lines).toContain(`${name}: 0 docs`);
      }
      expect(coll('market_jobs_cache').size).toBe(3);
    });

    it('stops on a failed batch, prints what remains and resumes on a re-run', async () => {
      seedTrends(19, 16);
      seedAdzuna(2);
      // commit 0 is the copy; 1 deletes adzuna_categories; 2 fails on adzuna_industry_trends
      failCommitAt = 2;

      expect(await execute(db, log, NOW)).toBe(false);
      expect(lines).toContain('adzuna_industry_trends: delete failed (deadline exceeded).');
      expect(lines).toContain('  adzuna_categories: 0 docs remain');
      expect(lines).toContain('  adzuna_industry_trends: 2 docs remain');
      expect(lines.at(-1)).toBe('Re-run --execute to resume.');

      failCommitAt = -1;
      expect(await execute(db, log, NOW)).toBe(true);
      expect(ADZUNA_COLLECTIONS.map((name) => coll(name).size)).toEqual([0, 0, 0, 0]);
    });
  });
});
