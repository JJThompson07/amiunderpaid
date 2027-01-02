import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type {
  SocEssentialSkillsPartDoc,
  SocJobFamiliesDoc,
  SocSkillEntry,
  SocSkillsDoc,
  SocSkillsSummaryDoc
} from '../../../shared/utils/skills';

// Docs by "collection/id", read one at a time like Firestore's doc().get()
let docs: Record<
  string,
  SocSkillsDoc | SocSkillsSummaryDoc | SocEssentialSkillsPartDoc | SocJobFamiliesDoc
> = {};
let failWith: unknown = null;
const get = vi.fn(async (path: string): Promise<unknown> => {
  if (failWith) {
    throw failWith;
  }
  return { exists: path in docs, data: () => docs[path] };
});
// several named docs in one call, as Firestore's getAll(...refs)
const getAll = vi.fn(async (...refs: { path: string }[]): Promise<unknown[]> => {
  if (failWith) {
    throw failWith;
  }
  return refs.map(({ path }) => ({ exists: path in docs, data: () => docs[path] }));
});
// a whole-collection read is a failure in itself (CODE_STANDARDS §7): only named docs exist
vi.mock('../firebase', () => ({
  useAdminFirestore: (): unknown => ({
    collection: (name: string) => ({
      doc: (id: string) => ({ path: `${name}/${id}`, get: () => get(`${name}/${id}`) })
    }),
    getAll
  })
}));

let usAccountsEnabled = true;
vi.stubGlobal('useRuntimeConfig', () => ({
  public: { consumerAccountsEnabled: true, usAccountsEnabled }
}));

const { DEFAULT_MEDIAN_CORE_SKILLS } = await import('../../../shared/utils/skills');
const {
  SKILLS_CACHE_MAX_ENTRIES,
  SKILLS_CACHE_TTL_MS,
  clearSkillsCache,
  getSocLinks,
  getSocScoringContext,
  getSocSkills,
  getSocSkillsBatch,
  getCountryEssentialSkills,
  getCountryJobFamilies,
  getSocSkillsSummary,
  getTransferFactorForSocs,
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
  country: soc.includes('-') ? 'usa' : 'uk',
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

describe('getSocSkills', () => {
  beforeEach(() => {
    usAccountsEnabled = true;
    docs = {
      'usa_soc_skills/usa-15-1252-esco-v1.2.1': unit('15-1252', [entry('code', 1)]),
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
    await expect(getSocSkills('2134')).resolves.toMatchObject({ soc: '2134' });
    expect(get).toHaveBeenCalledWith('uk_soc_skills/uk-2134-esco-v1.2.1');
    await expect(getSocSkills('2134', { version: 'v1.2.2' })).resolves.toMatchObject({
      skills: [{ skillId: 'rust' }]
    });
  });

  it("reads a US job group's skills from the US collection", async () => {
    await expect(getSocSkills('15-1252')).resolves.toMatchObject({ soc: '15-1252' });
    expect(get).toHaveBeenCalledWith('usa_soc_skills/usa-15-1252-esco-v1.2.1');
  });

  it('answers null for a US code while US accounts are off, without reading Firestore', async () => {
    usAccountsEnabled = false;
    await expect(getSocSkills('15-1252')).resolves.toBeNull();
    expect(get).not.toHaveBeenCalled();
  });

  it('answers null for a code that isn’t a job group, without reading Firestore', async () => {
    await expect(getSocSkills('invalid')).resolves.toBeNull();
    await expect(getSocSkills('213')).resolves.toBeNull();
    await expect(getSocSkills('15-125')).resolves.toBeNull();
    expect(get).not.toHaveBeenCalled();
  });

  it('shares one read between lookups that arrive together', async () => {
    await Promise.all([getSocSkills('2134'), getSocSkills('2134')]);
    expect(get).toHaveBeenCalledTimes(1);
  });

  it('answers null for a unit with no doc, and caches that too', async () => {
    await expect(getSocSkills('9999')).resolves.toBeNull();
    await expect(getSocSkills('9999')).resolves.toBeNull();
    expect(get).toHaveBeenCalledTimes(1);
  });

  it('serves repeats from the cache until it expires', async () => {
    vi.useFakeTimers();
    await getSocSkills('2134');
    await getSocSkills('2134');
    expect(get).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(SKILLS_CACHE_TTL_MS + 1);
    await getSocSkills('2134');
    expect(get).toHaveBeenCalledTimes(2);
    expect(skillsCacheSize()).toBe(1);
  });

  it('drops expired entries and keeps the cache under its cap', async () => {
    vi.useFakeTimers();
    await getSocSkills('9998');
    vi.advanceTimersByTime(SKILLS_CACHE_TTL_MS + 1);
    for (let i = 0; i < SKILLS_CACHE_MAX_ENTRIES + 5; i += 1) {
      await getSocSkills(String(1000 + i));
    }
    expect(skillsCacheSize()).toBe(SKILLS_CACHE_MAX_ENTRIES);
  });

  it('throws a Firestore failure and doesn’t cache it', async () => {
    failWith = new Error('unavailable');
    await expect(getSocSkills('2134')).rejects.toThrow('unavailable');
    expect(skillsCacheSize()).toBe(0);
    failWith = null;
    await expect(getSocSkills('2134')).resolves.toMatchObject({ soc: '2134' });
  });
});

describe('getTransferFactorForSocs', () => {
  beforeEach(() => {
    usAccountsEnabled = true;
    docs = {
      'usa_soc_skills/usa-15-1252-esco-v1.2.1': unit('15-1252', [
        entry('code', 1),
        entry('sql', 1)
      ]),
      'usa_soc_skills/usa-15-1253-esco-v1.2.1': unit('15-1253', [
        entry('code', 1),
        entry('test', 0.5)
      ]),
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

  it('compares US jobs, and a UK job with a US one, by their ESCO skills', async () => {
    await expect(getTransferFactorForSocs('15-1252', '15-1252')).resolves.toBe(0.5);
    expect(get).not.toHaveBeenCalled();
    // shared code (1); union 1 + 1 + 0.5 = 2.5; overlap 0.4
    await expect(getTransferFactorForSocs('15-1252', '15-1253')).resolves.toBe(0.5);
    // 15-1252 and UK 2136 list the same two skills
    await expect(getTransferFactorForSocs('15-1252', '2136')).resolves.toBe(0.5);
  });

  it('is 0.1 between different US jobs while US accounts are off', async () => {
    usAccountsEnabled = false;
    await expect(getTransferFactorForSocs('15-1252', '15-1253')).resolves.toBe(0.1);
    await expect(getTransferFactorForSocs('15-1252', '2136')).resolves.toBe(0.1);
    expect(get).toHaveBeenCalledTimes(1);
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

describe('getSocScoringContext', () => {
  const essentials = (prefix: string, count: number): SocSkillEntry[] =>
    Array.from({ length: count }, (_, index) => entry(`${prefix}${index}`, 1));
  const summary = (country: 'uk' | 'usa', median: number): SocSkillsSummaryDoc => ({
    country,
    escoVersion: 'v1.2.1',
    medianCoreSkillCount: median,
    unitCount: 3,
    importedAt: '2026-12-28T12:00:00.000Z'
  });
  const base = (): typeof docs => ({
    'uk_soc_skills/uk-2425-esco-v1.2.1': {
      ...unit('2425', [
        ...essentials('a', 6),
        entry('d1', 0.5),
        // a weight of 0.5 with essentialShare 0.6 is still essential: never read from weight
        { ...entry('e7', 0.5), essentialShare: 0.6, importance: 'essential' }
      ]),
      neighbourSkills: [
        { skillId: 'n1', label: 'n1', weight: 1 },
        { skillId: 'n2', label: 'n2', weight: 0.5 }
      ]
    },
    'uk_soc_skills/uk-1111-esco-v1.2.1': unit('1111', essentials('q', 2)),
    'uk_soc_skills/uk-summary-esco-v1.2.1': summary('uk', 7),
    'usa_soc_skills/usa-15-1252-esco-v1.2.1': unit('15-1252', essentials('u', 20)),
    'usa_soc_skills/usa-summary-esco-v1.2.1': summary('usa', 20),
    'uk_soc_skills/uk-2425-esco-v1.2.2': unit('2425', essentials('new', 12)),
    'uk_soc_skills/uk-summary-esco-v1.2.2': { ...summary('uk', 12), escoVersion: 'v1.2.2' }
  });

  beforeEach(() => {
    usAccountsEnabled = true;
    docs = base();
    failWith = null;
    clearSkillsCache();
    get.mockClear();
  });

  it('reads the job and its summary only, and takes the neighbours stored on the job', async () => {
    const context = await getSocScoringContext('2425');
    expect(get.mock.calls.map(([path]) => path).sort()).toEqual([
      'uk_soc_skills/uk-2425-esco-v1.2.1',
      'uk_soc_skills/uk-summary-esco-v1.2.1'
    ]);
    expect(context.hasUsableList).toBe(true);
    expect(context.coreSkillCount).toBe(7);
    expect([...context.essentialSkills.keys()]).toEqual(['a0', 'a1', 'a2', 'a3', 'a4', 'a5', 'e7']);
    expect([...context.desirableSkills.keys()]).toEqual(['d1']);
    expect([...context.neighbourSkills]).toEqual([
      ['n1', 'n1'],
      ['n2', 'n2']
    ]);
    expect(context.medianCoreSkillCount).toBe(7);
  });

  it('scores a US job against the US data, and a US account with no job against the US median', async () => {
    await expect(getSocScoringContext('15-1252')).resolves.toMatchObject({
      hasUsableList: true,
      coreSkillCount: 20,
      medianCoreSkillCount: 20
    });
    await expect(getSocScoringContext(null, { country: 'usa' })).resolves.toMatchObject({
      hasUsableList: false,
      medianCoreSkillCount: 20
    });
    expect(get).toHaveBeenCalledTimes(2);
  });

  it('gives a US job the general rating and the UK median while US accounts are off', async () => {
    usAccountsEnabled = false;
    await expect(getSocScoringContext('15-1252')).resolves.toMatchObject({
      hasUsableList: false,
      coreSkillCount: 0,
      medianCoreSkillCount: 7
    });
    expect(get).toHaveBeenCalledWith('uk_soc_skills/uk-summary-esco-v1.2.1');
    expect(get).not.toHaveBeenCalledWith(expect.stringMatching(/^usa_soc_skills\//));
  });

  it('has no usable list for a job with fewer than 5 essential skills, or no job', async () => {
    await expect(getSocScoringContext('1111')).resolves.toMatchObject({
      hasUsableList: false,
      coreSkillCount: 2,
      neighbourSkills: new Map()
    });
    for (const soc of [null, '8888']) {
      await expect(getSocScoringContext(soc)).resolves.toMatchObject({
        hasUsableList: false,
        coreSkillCount: 0,
        medianCoreSkillCount: 7
      });
    }
  });

  it('caches both reads for 6 hours, per ESCO version', async () => {
    const now = Date.UTC(2026, 11, 28);
    await getSocScoringContext('2425', { now });
    await getSocScoringContext('2425', { now: now + SKILLS_CACHE_TTL_MS - 1 });
    expect(get).toHaveBeenCalledTimes(2);
    await getSocScoringContext('2425', { now: now + SKILLS_CACHE_TTL_MS });
    expect(get).toHaveBeenCalledTimes(4);
    await expect(getSocScoringContext('2425', { version: 'v1.2.2', now })).resolves.toMatchObject({
      coreSkillCount: 12,
      medianCoreSkillCount: 12
    });
  });

  it('uses the default median before a country has a summary doc', async () => {
    delete docs['uk_soc_skills/uk-summary-esco-v1.2.1'];
    await expect(getSocScoringContext('2425')).resolves.toMatchObject({
      medianCoreSkillCount: DEFAULT_MEDIAN_CORE_SKILLS
    });
    await expect(getSocSkillsSummary('uk')).resolves.toBeNull();
  });

  it('treats a damaged doc as no job', async () => {
    docs['uk_soc_skills/uk-7777-esco-v1.2.1'] = { ...unit('7777', []), skills: 'x' as never };
    await expect(getSocScoringContext('7777')).resolves.toMatchObject({ coreSkillCount: 0 });
  });

  it('throws on a Firestore failure and caches nothing', async () => {
    failWith = new Error('unavailable');
    await expect(getSocScoringContext('2425')).rejects.toThrow('unavailable');
    expect(skillsCacheSize()).toBe(0);
    failWith = null;
    await expect(getSocScoringContext('2425')).resolves.toMatchObject({ coreSkillCount: 7 });
  });
});

describe('getSocLinks', () => {
  const link = {
    soc: '2133',
    title: 'IT business analysts',
    overlap: 0.32,
    nationalPay: 56000,
    payChange: 4000,
    payChangePct: 0.0769,
    skillLevel: 4
  };

  beforeEach(() => {
    usAccountsEnabled = true;
    docs = {
      'uk_soc_skills/uk-2134-esco-v1.2.1': {
        ...unit('2134', [entry('code', 1)]),
        nationalPay: 52000,
        payYear: 2025,
        links: [link],
        titleGroups: [{ titles: ['Business analyst'], essentialSkillIds: ['code'] }]
      },
      'usa_soc_skills/usa-15-1250-esco-v1.2.1': {
        ...unit('15-1250', [entry('code', 1)]),
        nationalPay: 120000,
        payYear: 2025,
        isUmbrella: true,
        links: []
      },
      // imported before 6a: no links or pay yet
      'uk_soc_skills/uk-5443-esco-v1.2.1': unit('5443', [])
    };
    failWith = null;
    clearSkillsCache();
    get.mockClear();
  });

  it('answers a job’s pay and links from its skills doc', async () => {
    await expect(getSocLinks('2134')).resolves.toEqual({
      soc: '2134',
      country: 'uk',
      title: 'Unit 2134',
      nationalPay: 52000,
      payYear: 2025,
      skillLevel: 4,
      isUmbrella: false,
      links: [link],
      titleGroups: [{ titles: ['Business analyst'], essentialSkillIds: ['code'] }]
    });
    await expect(getSocLinks('15-1250')).resolves.toMatchObject({
      country: 'usa',
      isUmbrella: true,
      links: []
    });
  });

  it('reads a doc from before 6a as no links, no pay and no titles', async () => {
    await expect(getSocLinks('5443')).resolves.toMatchObject({
      nationalPay: null,
      payYear: null,
      isUmbrella: false,
      links: [],
      titleGroups: []
    });
  });

  it('answers null for a missing job, a code that isn’t one, or a US code while US accounts are off', async () => {
    await expect(getSocLinks('9999')).resolves.toBeNull();
    get.mockClear();
    await expect(getSocLinks('invalid')).resolves.toBeNull();
    usAccountsEnabled = false;
    await expect(getSocLinks('15-1250')).resolves.toBeNull();
    expect(get).not.toHaveBeenCalled();
  });

  it('shares the skills cache: one read for the skills and the links', async () => {
    await getSocSkills('2134');
    await getSocLinks('2134');
    expect(get).toHaveBeenCalledTimes(1);
  });

  it('throws a Firestore failure and caches nothing', async () => {
    failWith = new Error('unavailable');
    await expect(getSocLinks('2134')).rejects.toThrow('unavailable');
    failWith = null;
    await expect(getSocLinks('2134')).resolves.toMatchObject({ links: [link] });
    expect(get).toHaveBeenCalledTimes(2);
  });
});

describe('getSocSkillsBatch', () => {
  beforeEach(() => {
    usAccountsEnabled = true;
    docs = {
      'uk_soc_skills/uk-2133-esco-v1.2.1': unit('2133', [entry('code', 1)]),
      'uk_soc_skills/uk-2137-esco-v1.2.1': unit('2137', [entry('net', 1)]),
      'uk_soc_skills/uk-2139-esco-v1.2.1': unit('2139', [entry('it', 1)]),
      'usa_soc_skills/usa-15-1251-esco-v1.2.1': unit('15-1251', [entry('code', 1)])
    };
    failWith = null;
    clearSkillsCache();
    get.mockClear();
    getAll.mockClear();
  });

  it('reads the uncached docs in one call and keeps them for single reads', async () => {
    await getSocSkills('2133');
    const found = await getSocSkillsBatch(['2133', '2137', '2139', '2137']);
    expect([...found.keys()]).toEqual(['2133', '2137', '2139']);
    expect(getAll).toHaveBeenCalledTimes(1);
    expect(getAll.mock.calls[0]!.map((ref) => ref.path)).toEqual([
      'uk_soc_skills/uk-2137-esco-v1.2.1',
      'uk_soc_skills/uk-2139-esco-v1.2.1'
    ]);
    get.mockClear();
    await getSocSkills('2137');
    expect(get).not.toHaveBeenCalled();
  });

  it('makes no call when every doc is cached, a missing doc included', async () => {
    await getSocSkillsBatch(['2133', '9999']);
    getAll.mockClear();
    const found = await getSocSkillsBatch(['2133', '9999']);
    expect([...found.keys()]).toEqual(['2133']);
    expect(getAll).not.toHaveBeenCalled();
  });

  it("leaves out codes that aren't one, missing docs, and US codes while US accounts are off", async () => {
    usAccountsEnabled = false;
    const found = await getSocSkillsBatch(['invalid', '15-1251', '9999', '2133']);
    expect([...found.keys()]).toEqual(['2133']);
    expect(getAll.mock.calls[0]!.map((ref) => ref.path)).toEqual([
      'uk_soc_skills/uk-9999-esco-v1.2.1',
      'uk_soc_skills/uk-2133-esco-v1.2.1'
    ]);
    usAccountsEnabled = true;
    await expect(getSocSkillsBatch(['15-1251'])).resolves.toEqual(
      new Map([['15-1251', docs['usa_soc_skills/usa-15-1251-esco-v1.2.1']]])
    );
  });

  it('answers an empty list without a call', async () => {
    await expect(getSocSkillsBatch([])).resolves.toEqual(new Map());
    expect(getAll).not.toHaveBeenCalled();
  });

  it('throws a Firestore failure and caches nothing', async () => {
    failWith = new Error('unavailable');
    await expect(getSocSkillsBatch(['2133'])).rejects.toThrow('unavailable');
    failWith = null;
    await expect(getSocSkillsBatch(['2133'])).resolves.toHaveProperty('size', 1);
    expect(getAll).toHaveBeenCalledTimes(2);
  });
});

describe('getCountryEssentialSkills (openspec paths-gaps-and-report)', () => {
  const summary = (country: 'uk' | 'usa', parts?: number): SocSkillsSummaryDoc => ({
    country,
    escoVersion: 'v1.2.1',
    medianCoreSkillCount: 10,
    unitCount: 2,
    ...(parts !== undefined && { essentialSkillsParts: parts }),
    importedAt: '2026-12-31T00:00:00.000Z'
  });
  const part = (
    country: 'uk' | 'usa',
    index: number,
    jobs: SocEssentialSkillsPartDoc['jobs']
  ): SocEssentialSkillsPartDoc => ({
    country,
    escoVersion: 'v1.2.1',
    part: index,
    jobs,
    importedAt: '2026-12-31T00:00:00.000Z'
  });

  beforeEach(() => {
    usAccountsEnabled = true;
    docs = {
      'uk_soc_skills/uk-summary-esco-v1.2.1': summary('uk', 2),
      'uk_soc_skills/uk-summary-esco-v1.2.1-skills-0': part('uk', 0, {
        '2133': [{ id: 'a', l: 'A' }]
      }),
      'uk_soc_skills/uk-summary-esco-v1.2.1-skills-1': part('uk', 1, {
        '2134': [{ id: 'b', l: 'B' }]
      }),
      'usa_soc_skills/usa-summary-esco-v1.2.1': summary('usa', 1),
      'usa_soc_skills/usa-summary-esco-v1.2.1-skills-0': part('usa', 0, {
        '15-1252': [{ id: 'c', l: 'C' }]
      })
    };
    failWith = null;
    clearSkillsCache();
    get.mockClear();
    getAll.mockClear();
  });

  it('reads the summary and every part in one getAll, then serves from the cache', async () => {
    await expect(getCountryEssentialSkills('uk')).resolves.toEqual({
      '2133': [{ id: 'a', l: 'A' }],
      '2134': [{ id: 'b', l: 'B' }]
    });
    expect(get).toHaveBeenCalledTimes(1);
    expect(getAll).toHaveBeenCalledTimes(1);
    expect(getAll.mock.calls[0]!.map((ref) => ref.path)).toEqual([
      'uk_soc_skills/uk-summary-esco-v1.2.1-skills-0',
      'uk_soc_skills/uk-summary-esco-v1.2.1-skills-1'
    ]);

    await getCountryEssentialSkills('uk');
    expect(get).toHaveBeenCalledTimes(1);
    expect(getAll).toHaveBeenCalledTimes(1);
  });

  it('reads the US parts while US accounts are on, and nothing while they are off', async () => {
    await expect(getCountryEssentialSkills('usa')).resolves.toEqual({
      '15-1252': [{ id: 'c', l: 'C' }]
    });
    clearSkillsCache();
    get.mockClear();
    getAll.mockClear();
    usAccountsEnabled = false;

    await expect(getCountryEssentialSkills('usa')).resolves.toEqual({});
    expect(get).not.toHaveBeenCalled();
    expect(getAll).not.toHaveBeenCalled();
  });

  it('is empty, uncached, before the import has written the parts', async () => {
    docs['uk_soc_skills/uk-summary-esco-v1.2.1'] = summary('uk');

    await expect(getCountryEssentialSkills('uk')).resolves.toEqual({});
    expect(getAll).not.toHaveBeenCalled();

    delete docs['uk_soc_skills/uk-summary-esco-v1.2.1'];
    clearSkillsCache();
    await expect(getCountryEssentialSkills('uk')).resolves.toEqual({});
  });

  it('skips a part doc that is missing', async () => {
    delete docs['uk_soc_skills/uk-summary-esco-v1.2.1-skills-1'];

    await expect(getCountryEssentialSkills('uk')).resolves.toEqual({
      '2133': [{ id: 'a', l: 'A' }]
    });
  });

  it('throws on a Firestore failure without caching, and a later call reads again', async () => {
    failWith = new Error('firestore down');
    await expect(getCountryEssentialSkills('uk')).rejects.toThrow('firestore down');

    failWith = null;
    await expect(getCountryEssentialSkills('uk')).resolves.toHaveProperty('2134');
  });

  it('reads again once the cache entry has expired', async () => {
    const now = Date.now();
    await getCountryEssentialSkills('uk', { now });
    await getCountryEssentialSkills('uk', { now: now + SKILLS_CACHE_TTL_MS + 1 });

    expect(getAll).toHaveBeenCalledTimes(2);
  });
});

describe('getCountryJobFamilies (openspec paths-grouped-web)', () => {
  const familiesDoc = (
    country: 'uk' | 'usa',
    families: Record<string, string>
  ): SocJobFamiliesDoc => ({
    country,
    escoVersion: 'v1.2.1',
    families,
    importedAt: '2027-01-02T00:00:00.000Z'
  });

  beforeEach(() => {
    usAccountsEnabled = true;
    docs = {
      'uk_soc_skills/uk-summary-esco-v1.2.1-families': familiesDoc('uk', {
        '242': 'Finance Professionals'
      }),
      'usa_soc_skills/usa-summary-esco-v1.2.1-families': familiesDoc('usa', {
        '15-1200': 'Computer Occupations'
      })
    };
    failWith = null;
    clearSkillsCache();
    get.mockClear();
  });

  it('reads the families doc once, then serves from the cache', async () => {
    await expect(getCountryJobFamilies('uk')).resolves.toEqual({ '242': 'Finance Professionals' });
    await getCountryJobFamilies('uk');
    expect(get).toHaveBeenCalledTimes(1);
    expect(get).toHaveBeenCalledWith('uk_soc_skills/uk-summary-esco-v1.2.1-families');
  });

  it('reads the US doc while US accounts are on, and nothing while they are off', async () => {
    await expect(getCountryJobFamilies('usa')).resolves.toEqual({
      '15-1200': 'Computer Occupations'
    });
    clearSkillsCache();
    get.mockClear();
    usAccountsEnabled = false;

    await expect(getCountryJobFamilies('usa')).resolves.toEqual({});
    expect(get).not.toHaveBeenCalled();
  });

  it('is empty, uncached, before the import has written the doc', async () => {
    delete docs['uk_soc_skills/uk-summary-esco-v1.2.1-families'];
    await expect(getCountryJobFamilies('uk')).resolves.toEqual({});

    docs['uk_soc_skills/uk-summary-esco-v1.2.1-families'] = familiesDoc('uk', { '113': 'X' });
    await expect(getCountryJobFamilies('uk')).resolves.toEqual({ '113': 'X' });
    expect(get).toHaveBeenCalledTimes(2);
  });

  it('is empty for a doc with no families field', async () => {
    docs['uk_soc_skills/uk-summary-esco-v1.2.1-families'] = {
      country: 'uk',
      escoVersion: 'v1.2.1',
      importedAt: '2027-01-02T00:00:00.000Z'
    } as SocJobFamiliesDoc;
    await expect(getCountryJobFamilies('uk')).resolves.toEqual({});
  });

  it('throws on a Firestore failure without caching, and reads again after the cache expires', async () => {
    failWith = new Error('firestore down');
    await expect(getCountryJobFamilies('uk')).rejects.toThrow('firestore down');
    failWith = null;

    const now = Date.now();
    await getCountryJobFamilies('uk', { now });
    await getCountryJobFamilies('uk', { now: now + SKILLS_CACHE_TTL_MS + 1 });
    expect(get).toHaveBeenCalledTimes(3);
  });
});
