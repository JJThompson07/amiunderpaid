// cspell:ignore Thamesford
import { createHash } from 'node:crypto';
import type { Firestore } from 'firebase-admin/firestore';
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../firebase', () => ({ useAdminFirestore: vi.fn() }));

const {
  CV_SKILL_MATCH_CACHE_COLLECTION,
  SKILL_MATCH_MEMORY_MAX,
  clearSkillMatchMemory,
  readSkillMatches,
  skillMatchCacheId,
  skillMatchJobScope,
  writeSkillMatches
} = await import('../scoreCache');

type Data = Record<string, unknown>;

const fakeDb = (
  initial: Record<string, Data> = {},
  { failRead = false, failWrite = false } = {}
): { db: Firestore; docs: Map<string, Data>; getAll: ReturnType<typeof vi.fn> } => {
  const docs = new Map(Object.entries(initial));
  const getAll = vi.fn(async (...refs: { path: string }[]) => {
    if (failRead) {
      throw new Error('unavailable');
    }
    return refs.map((ref) => ({
      exists: docs.has(ref.path),
      data: (): Data | undefined => docs.get(ref.path)
    }));
  });
  const db = {
    collection: (name: string) => ({
      doc: (id: string): { path: string } => ({ path: `${name}/${id}` })
    }),
    getAll,
    batch: () => {
      const writes: [string, Data][] = [];
      return {
        set: (ref: { path: string }, data: Data): number => writes.push([ref.path, data]),
        commit: async (): Promise<void> => {
          if (failWrite) {
            throw new Error('denied');
          }
          // a batch that writes one document twice is refused whole
          if (new Set(writes.map(([path]) => path)).size !== writes.length) {
            throw new Error('duplicate write');
          }
          writes.forEach(([path, data]) => docs.set(path, data));
        }
      };
    }
  } as unknown as Firestore;
  return { db, docs, getAll };
};

const path = (scope: string, skill: string): string =>
  `${CV_SKILL_MATCH_CACHE_COLLECTION}/${skillMatchCacheId('v1.2.1', scope, skill)}`;

let warn: ReturnType<typeof vi.spyOn>;

beforeEach(() => {
  clearSkillMatchMemory();
  warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
});

describe('skill match keys', () => {
  it('scopes a mapping to the unit, a unit with no list, or the job title', () => {
    expect(skillMatchJobScope('2425', true, 'Data analyst')).toBe('soc:2425');
    expect(skillMatchJobScope('1111', false, 'Data analyst')).toBe('soc-nolist:1111');
    expect(skillMatchJobScope(null, false, '  Data   Analyst ')).toBe('title:data analyst');
  });

  it('hashes version, scope and the normalised skill', () => {
    const expected = createHash('sha256').update('v1.2.1|soc:2425|excel').digest('hex');
    expect(skillMatchCacheId('v1.2.1', 'soc:2425', ' EXCEL ')).toBe(expected);
    expect(skillMatchCacheId('v1.2.2', 'soc:2425', 'excel')).not.toBe(expected);
  });
});

describe('writeSkillMatches', () => {
  it('stores only the hash id and the four fields: no skill, job title or scope', async () => {
    const { db, docs } = fakeDb();
    const scope = skillMatchJobScope(null, false, 'Thamesford data wrangler');
    await writeSkillMatches(
      [{ skill: 'Excel wizardry', matchedSkillId: 'esco-1', relatedToJob: true }],
      scope,
      { db, now: Date.UTC(2026, 11, 21) }
    );
    expect([...docs.keys()]).toEqual([path(scope, 'excel wizardry')]);
    const stored = docs.get(path(scope, 'excel wizardry'))!;
    expect(stored).toEqual({
      escoVersion: 'v1.2.1',
      matchedSkillId: 'esco-1',
      relatedToJob: true,
      updatedAt: '2026-12-21T00:00:00.000Z'
    });
    const text = JSON.stringify([...docs.entries()]).toLowerCase();
    for (const secret of ['excel', 'wizardry', 'thamesford', 'wrangler', 'title:']) {
      expect(text).not.toContain(secret);
    }
  });

  it('writes a skill once when another differs only in spacing', async () => {
    const { db, docs } = fakeDb();
    await writeSkillMatches(
      [
        { skill: 'Power BI', matchedSkillId: 'esco-pbi', relatedToJob: true },
        { skill: 'Power  BI', matchedSkillId: null, relatedToJob: false },
        { skill: 'SQL', matchedSkillId: 'esco-sql', relatedToJob: true }
      ],
      'soc:2425',
      { db }
    );
    expect(warn).not.toHaveBeenCalled();
    expect(docs.size).toBe(2);
    expect(docs.get(path('soc:2425', 'power bi'))).toMatchObject({ matchedSkillId: 'esco-pbi' });
  });

  it('does nothing for no matches and logs a failed write without throwing', async () => {
    const { db, docs } = fakeDb({}, { failWrite: true });
    await writeSkillMatches([], 'soc:2425', { db });
    await writeSkillMatches(
      [{ skill: 'SQL', matchedSkillId: null, relatedToJob: false }],
      'soc:2425',
      { db }
    );
    expect(docs.size).toBe(0);
    expect(warn).toHaveBeenCalledWith('Skill match cache write failed:', 'denied');
  });
});

describe('readSkillMatches', () => {
  it('reads every skill in one call and keeps only valid entries', async () => {
    const { db, getAll } = fakeDb({
      [path('soc:2425', 'excel')]: { matchedSkillId: 'esco-1', relatedToJob: true },
      [path('soc:2425', 'sql')]: { matchedSkillId: 7, relatedToJob: true }
    });
    const found = await readSkillMatches(['Excel', 'excel', 'SQL', 'Python'], 'soc:2425', { db });
    expect(getAll).toHaveBeenCalledTimes(1);
    expect(getAll.mock.calls[0]).toHaveLength(3);
    expect([...found]).toEqual([['excel', { matchedSkillId: 'esco-1', relatedToJob: true }]]);
  });

  it('answers from memory without reading again', async () => {
    const { db, getAll } = fakeDb();
    await writeSkillMatches(
      [{ skill: 'Excel', matchedSkillId: 'esco-1', relatedToJob: true }],
      'soc:2425',
      { db }
    );
    const found = await readSkillMatches(['excel'], 'soc:2425', { db });
    expect(found.get('excel')).toEqual({ matchedSkillId: 'esco-1', relatedToJob: true });
    expect(getAll).not.toHaveBeenCalled();
  });

  it('treats a failed read as no entries', async () => {
    const { db } = fakeDb({}, { failRead: true });
    await expect(readSkillMatches(['Excel'], 'soc:2425', { db })).resolves.toEqual(new Map());
    expect(warn).toHaveBeenCalledWith('Skill match cache read failed:', 'unavailable');
  });

  it('keeps memory bounded, dropping the oldest entry first', async () => {
    const { db } = fakeDb();
    const matches = Array.from({ length: SKILL_MATCH_MEMORY_MAX + 1 }, (_, index) => ({
      skill: `skill ${index}`,
      matchedSkillId: null,
      relatedToJob: false
    }));
    await writeSkillMatches(matches, 'soc:2425', { db });
    const { db: empty, getAll } = fakeDb();
    await readSkillMatches(['skill 0', `skill ${SKILL_MATCH_MEMORY_MAX}`], 'soc:2425', {
      db: empty
    });
    expect(getAll.mock.calls[0]).toHaveLength(1);
  });

  it('ignores a doc that is not a mapping', async () => {
    const { db } = fakeDb({ [path('soc:2425', 'excel')]: { relatedToJob: 'yes' } });
    expect((await readSkillMatches(['excel'], 'soc:2425', { db })).size).toBe(0);
    const { db: nulls } = fakeDb({ [path('soc:2425', 'excel')]: null as unknown as Data });
    expect((await readSkillMatches(['excel'], 'soc:2425', { db: nulls })).size).toBe(0);
  });
});
