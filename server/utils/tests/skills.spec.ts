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
vi.mock('../firebase', () => ({
  useAdminFirestore: (): unknown => ({
    collection: (name: string) => ({
      doc: (id: string) => ({ get: () => get(`${name}/${id}`) })
    })
  })
}));

const {
  SKILLS_CACHE_MAX_ENTRIES,
  SKILLS_CACHE_TTL_MS,
  clearSkillsCache,
  getTransferFactorForSocs,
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
