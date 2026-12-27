import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { SocSkillEntry, SocSkillsDoc } from '../../../shared/utils/skills';

// Docs by "collection/id", read one at a time like Firestore's doc().get()
let docs: Record<string, SocSkillsDoc> = {};
let failWith: unknown = null;
const get = vi.fn(async (path: string): Promise<unknown> => {
  if (failWith) {
    throw failWith;
  }
  return { exists: path in docs, data: () => docs[path] };
});
// whole-collection reads for the CV score's catalogue: docs filtered by one field's value
const query = vi.fn(async (name: string, field: string, value: unknown): Promise<unknown> => {
  if (failWith) {
    throw failWith;
  }
  return {
    docs: Object.entries(docs)
      .filter(
        ([path, doc]) => path.startsWith(`${name}/`) && doc[field as keyof SocSkillsDoc] === value
      )
      .map(([, doc]) => ({ data: () => doc }))
  };
});
vi.mock('../firebase', () => ({
  useAdminFirestore: (): unknown => ({
    collection: (name: string) => ({
      doc: (id: string) => ({ get: () => get(`${name}/${id}`) }),
      where: (field: string, _op: string, value: unknown) => ({
        get: () => query(name, field, value)
      })
    })
  })
}));

const {
  DEFAULT_MEDIAN_CORE_SKILLS,
  SKILLS_CACHE_MAX_ENTRIES,
  SKILLS_CACHE_TTL_MS,
  clearScoringCatalogCache,
  clearSkillsCache,
  getTransferFactorForSocs,
  getUkSocScoringContext,
  getUkSocSkills,
  skillsCacheSize
} = await import('../skills');

const entry = (skillId: string, weight: number): SocSkillEntry => ({
  skillId,
  label: skillId,
  weight,
  essentialShare: weight === 1 ? 1 : 0,
  importance: weight === 1 ? 'essential' : 'desirable'
});

const unit = (soc: string, skills: SocSkillEntry[]): SocSkillsDoc => ({
  country: 'uk',
  escoVersion: 'v1.2.1',
  soc,
  title: `Unit ${soc}`,
  major: Number(soc[0]),
  skillLevel: 4,
  method: 'title',
  matchedShare: 1,
  coreSkillCount: skills.length,
  occupations: [],
  skills,
  importedAt: '2026-12-18T12:00:00.000Z'
});

describe('getUkSocSkills', () => {
  beforeEach(() => {
    docs = {
      'uk_soc_skills/uk-2134-esco-v1.2.1': unit('2134', [entry('code', 1), entry('test', 0.5)]),
      'uk_soc_skills/uk-2136-esco-v1.2.1': unit('2136', [entry('code', 1), entry('sql', 1)]),
      'uk_soc_skills/uk-5443-esco-v1.2.1': unit('5443', []),
      'uk_soc_skills/uk-2134-esco-v1.2.2': unit('2134', [entry('rust', 1)])
    };
    failWith = null;
    clearSkillsCache();
    get.mockClear();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("reads a unit's skills by its versioned doc id", async () => {
    await expect(getUkSocSkills('2134')).resolves.toMatchObject({ soc: '2134' });
    expect(get).toHaveBeenCalledWith('uk_soc_skills/uk-2134-esco-v1.2.1');
    await expect(getUkSocSkills('2134', { version: 'v1.2.2' })).resolves.toMatchObject({
      skills: [{ skillId: 'rust' }]
    });
  });

  it('answers null for a code that isn’t a unit group, without reading Firestore', async () => {
    await expect(getUkSocSkills('invalid')).resolves.toBeNull();
    await expect(getUkSocSkills('213')).resolves.toBeNull();
    expect(get).not.toHaveBeenCalled();
  });

  it('answers null for a unit with no doc, and caches that too', async () => {
    await expect(getUkSocSkills('9999')).resolves.toBeNull();
    await expect(getUkSocSkills('9999')).resolves.toBeNull();
    expect(get).toHaveBeenCalledTimes(1);
  });

  it('serves repeats from the cache until it expires', async () => {
    vi.useFakeTimers();
    await getUkSocSkills('2134');
    await getUkSocSkills('2134');
    expect(get).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(SKILLS_CACHE_TTL_MS + 1);
    await getUkSocSkills('2134');
    expect(get).toHaveBeenCalledTimes(2);
    expect(skillsCacheSize()).toBe(1);
  });

  it('drops expired entries and keeps the cache under its cap', async () => {
    vi.useFakeTimers();
    await getUkSocSkills('9998');
    vi.advanceTimersByTime(SKILLS_CACHE_TTL_MS + 1);
    for (let i = 0; i < SKILLS_CACHE_MAX_ENTRIES + 5; i += 1) {
      await getUkSocSkills(String(1000 + i));
    }
    expect(skillsCacheSize()).toBe(SKILLS_CACHE_MAX_ENTRIES);
  });

  it('throws a Firestore failure and doesn’t cache it', async () => {
    failWith = new Error('unavailable');
    await expect(getUkSocSkills('2134')).rejects.toThrow('unavailable');
    expect(skillsCacheSize()).toBe(0);
    failWith = null;
    await expect(getUkSocSkills('2134')).resolves.toMatchObject({ soc: '2134' });
  });
});

describe('getTransferFactorForSocs', () => {
  beforeEach(() => {
    docs = {
      'uk_soc_skills/uk-2134-esco-v1.2.1': unit('2134', [entry('code', 1), entry('test', 0.5)]),
      'uk_soc_skills/uk-2136-esco-v1.2.1': unit('2136', [entry('code', 1), entry('sql', 1)]),
      'uk_soc_skills/uk-5443-esco-v1.2.1': unit('5443', []),
      'uk_soc_skills/uk-2137-esco-v1.2.1': unit('2137', [
        entry('code', 0.5),
        entry('x', 1),
        entry('y', 1),
        entry('z', 1)
      ])
    };
    failWith = null;
    clearSkillsCache();
    get.mockClear();
  });

  it('is 0.5 for the same US job and 0.1 across US jobs until 10c (openspec us-accounts-profile)', async () => {
    await expect(getTransferFactorForSocs('15-1252', '15-1252')).resolves.toBe(0.5);
    expect(get).not.toHaveBeenCalled();
    await expect(getTransferFactorForSocs('15-1252', '15-1253')).resolves.toBe(0.1);
    await expect(getTransferFactorForSocs('15-1252', '2134')).resolves.toBe(0.1);
  });

  it('is 0.5 for the same unit, without reading Firestore', async () => {
    await expect(getTransferFactorForSocs('2134', '2134')).resolves.toBe(0.5);
    expect(get).not.toHaveBeenCalled();
  });

  it("comes from two units' skills overlap", async () => {
    // shared min(1, 1) = 1; union 1 + 0.5 + 1 = 2.5; overlap 0.4 is past the 0.3 cut-off
    await expect(getTransferFactorForSocs('2134', '2136')).resolves.toBe(0.5);
    // shared 0.5; union 1 + 0.5 + 1 + 1 + 1 = 4.5; overlap 0.11 → 0.1 + 0.4 × 0.11 / 0.3
    await expect(getTransferFactorForSocs('2134', '2137')).resolves.toBe(0.25);
  });

  it('is 0.1 when either unit is missing, empty or not a unit code', async () => {
    await expect(getTransferFactorForSocs('2134', '9999')).resolves.toBe(0.1);
    await expect(getTransferFactorForSocs('5443', '2134')).resolves.toBe(0.1);
    await expect(getTransferFactorForSocs('invalid', 'invalid')).resolves.toBe(0.1);
  });
});

describe('getUkSocScoringContext', () => {
  const essentials = (prefix: string, count: number): SocSkillEntry[] =>
    Array.from({ length: count }, (_, index) => entry(`${prefix}${index}`, 1));
  // 2425 and 2426 share most skills; 9999 shares none; 1111 has too few essentials to be usable
  const base = (): Record<string, SocSkillsDoc> => ({
    'uk_soc_skills/uk-2425-esco-v1.2.1': unit('2425', [
      ...essentials('a', 6),
      entry('d1', 0.5),
      // a weight of 0.5 with essentialShare 0.6 is still essential: never read from weight
      { ...entry('e7', 0.5), essentialShare: 0.6, importance: 'essential' }
    ]),
    'uk_soc_skills/uk-2426-esco-v1.2.1': unit('2426', [
      ...essentials('a', 5),
      entry('n1', 1),
      entry('n2', 0.5)
    ]),
    'uk_soc_skills/uk-9999-esco-v1.2.1': unit('9999', essentials('z', 9)),
    'uk_soc_skills/uk-1111-esco-v1.2.1': unit('1111', essentials('q', 2)),
    'uk_soc_skills/uk-2425-esco-v1.2.2': {
      ...unit('2425', essentials('new', 20)),
      escoVersion: 'v1.2.2'
    }
  });

  beforeEach(() => {
    docs = base();
    failWith = null;
    clearScoringCatalogCache();
    query.mockClear();
  });

  it('counts essential skills by importance and gives close neighbours their own skills', async () => {
    const context = await getUkSocScoringContext('2425');
    expect(context.hasUsableList).toBe(true);
    expect(context.coreSkillCount).toBe(7);
    expect([...context.essentialSkills.keys()]).toEqual(['a0', 'a1', 'a2', 'a3', 'a4', 'a5', 'e7']);
    expect([...context.desirableSkills.keys()]).toEqual(['d1']);
    expect([...context.neighbourSkills.keys()]).toEqual(['n1', 'n2']);
    // usable units: 2425 (7), 2426 (6), 9999 (9): the median is 7
    expect(context.medianCoreSkillCount).toBe(7);
  });

  it('has no usable list for a unit with fewer than 5 essential skills, or no unit', async () => {
    await expect(getUkSocScoringContext('1111')).resolves.toMatchObject({
      hasUsableList: false,
      coreSkillCount: 2
    });
    for (const soc of [null, '8888']) {
      await expect(getUkSocScoringContext(soc)).resolves.toMatchObject({
        hasUsableList: false,
        coreSkillCount: 0,
        medianCoreSkillCount: 7
      });
    }
  });

  it('reads the catalogue once for 6 hours, per ESCO version', async () => {
    const now = Date.UTC(2026, 11, 21);
    await getUkSocScoringContext('2425', { now });
    await getUkSocScoringContext('9999', { now: now + SKILLS_CACHE_TTL_MS - 1 });
    expect(query).toHaveBeenCalledTimes(1);
    expect(query).toHaveBeenCalledWith('uk_soc_skills', 'escoVersion', 'v1.2.1');
    await getUkSocScoringContext('2425', { now: now + SKILLS_CACHE_TTL_MS });
    expect(query).toHaveBeenCalledTimes(2);
    await expect(getUkSocScoringContext('2425', { version: 'v1.2.2', now })).resolves.toMatchObject(
      { coreSkillCount: 20, medianCoreSkillCount: 20 }
    );
  });

  it('shares one read between scores that arrive together on a cold instance', async () => {
    const contexts = await Promise.all([
      getUkSocScoringContext('2425'),
      getUkSocScoringContext('9999'),
      getUkSocScoringContext('2425')
    ]);
    expect(query).toHaveBeenCalledTimes(1);
    expect(contexts.map((context) => context.coreSkillCount)).toEqual([7, 9, 7]);
  });

  it('takes the middle of an even count and a fallback for an empty catalogue', async () => {
    delete docs['uk_soc_skills/uk-9999-esco-v1.2.1'];
    // 7 and 6
    await expect(getUkSocScoringContext('2425')).resolves.toMatchObject({
      medianCoreSkillCount: 7
    });
    clearScoringCatalogCache();
    docs = {};
    await expect(getUkSocScoringContext('2425')).resolves.toMatchObject({
      medianCoreSkillCount: DEFAULT_MEDIAN_CORE_SKILLS
    });
  });

  it('skips a damaged doc', async () => {
    docs['uk_soc_skills/uk-bad'] = { ...unit('bad', []), skills: 'x' as never };
    docs['uk_soc_skills/uk-7777-esco-v1.2.1'] = { ...unit('7777', []), skills: 'x' as never };
    await expect(getUkSocScoringContext('7777')).resolves.toMatchObject({ coreSkillCount: 0 });
  });

  it('throws on a Firestore failure and caches nothing', async () => {
    failWith = new Error('unavailable');
    await expect(getUkSocScoringContext('2425')).rejects.toThrow('unavailable');
    failWith = null;
    await expect(getUkSocScoringContext('2425')).resolves.toMatchObject({ coreSkillCount: 7 });
    expect(query).toHaveBeenCalledTimes(2);
  });
});
