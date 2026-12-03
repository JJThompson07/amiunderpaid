import { beforeEach, describe, expect, it, vi } from 'vitest';
import { resolveIndustryFromSoc } from '~~/shared/utils/socIndustryMap';

// Firestore: uk_job_groups / usa_job_groups, by doc id and by `titles` array-contains
const docGet = vi.fn();
const whereGet = vi.fn();
const where = vi.fn(() => ({ get: whereGet }));
const doc = vi.fn(() => ({ get: docGet }));
const collection = vi.fn(() => ({ doc, where }));
vi.mock('../../firebase', () => ({ useAdminFirestore: (): unknown => ({ collection }) }));

// Algolia: one search mock per index
const jobTitlesSearch = vi.fn();
const benchmarksSearch = vi.fn();
const initIndex = vi.fn((name: string) => ({
  search: name === 'job_titles' ? jobTitlesSearch : benchmarksSearch
}));
const algoliasearch = vi.fn(() => ({ initIndex }));
vi.mock('algoliasearch', () => ({ default: algoliasearch }));

const runtimeConfig = { algoliaApplicationId: 'app', algoliaSearchApiKey: 'search-key' };
vi.stubGlobal('useRuntimeConfig', () => runtimeConfig);

const { findSynonymMatches, GENERIC_TITLE, resetSearchClient, resolveRole } =
  await import('../resolveRole');

const synonymDocs = (...groups: [string, string][]): { docs: unknown[] } => ({
  docs: groups.map(([id, name]) => ({ id, data: (): unknown => ({ group_name: name }) }))
});

describe('findSynonymMatches', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('looks the lowercased title up in the country groups collection', async () => {
    whereGet.mockResolvedValue(synonymDocs(['2425', 'Actuaries, economists and statisticians']));
    await expect(findSynonymMatches('UK', '  Actuary ')).resolves.toEqual([
      { id_code: '2425', group_name: 'Actuaries, economists and statisticians' }
    ]);
    expect(collection).toHaveBeenCalledWith('uk_job_groups');
    expect(where).toHaveBeenCalledWith('titles', 'array-contains', 'actuary');
  });

  it('uses usa_job_groups for the USA', async () => {
    whereGet.mockResolvedValue(synonymDocs());
    await findSynonymMatches('USA', 'actuary');
    expect(collection).toHaveBeenCalledWith('usa_job_groups');
  });

  it('skips the query for a blank title', async () => {
    await expect(findSynonymMatches('UK', '   ')).resolves.toEqual([]);
    expect(collection).not.toHaveBeenCalled();
  });
});

describe('resolveRole', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    resetSearchClient();
    runtimeConfig.algoliaSearchApiKey = 'search-key';
    docGet.mockResolvedValue({ exists: false });
    whereGet.mockResolvedValue(synonymDocs());
    jobTitlesSearch.mockResolvedValue({ hits: [] });
    benchmarksSearch.mockResolvedValue({ hits: [] });
  });

  describe('supplied code', () => {
    it('resolves an existing code without touching the search index', async () => {
      docGet.mockResolvedValue({
        exists: true,
        data: () => ({ group_name: 'Programmers and software development professionals' })
      });

      await expect(resolveRole({ country: 'UK', soc: ' 2134 ', title: 'Dev' })).resolves.toEqual({
        soc: '2134',
        title: 'Programmers and software development professionals',
        method: 'soc',
        confidence: 1,
        alternatives: [],
        industry: { tag: 'it-jobs', label: expect.any(String) }
      });
      expect(doc).toHaveBeenCalledWith('2134');
      expect(initIndex).not.toHaveBeenCalled();
    });

    it('falls back to the title, then the code, when the group has no name', async () => {
      docGet.mockResolvedValue({ exists: true, data: () => ({}) });
      await expect(
        resolveRole({ country: 'UK', soc: '2134', title: 'Dev' })
      ).resolves.toMatchObject({ title: 'Dev' });
      await expect(resolveRole({ country: 'UK', soc: '2134' })).resolves.toMatchObject({
        title: '2134'
      });
    });

    it('falls through to title resolution for an unknown code', async () => {
      whereGet.mockResolvedValue(synonymDocs(['2425', 'Actuaries']));
      await expect(
        resolveRole({ country: 'UK', soc: '9999', title: 'Actuary' })
      ).resolves.toMatchObject({ soc: '2425', method: 'synonym' });
    });

    it('returns generic for an unknown code with no title', async () => {
      await expect(resolveRole({ country: 'UK', soc: '9999' })).resolves.toEqual({
        soc: null,
        title: GENERIC_TITLE,
        method: 'generic',
        confidence: 0,
        alternatives: [],
        industry: null
      });
    });

    it('falls through when the code lookup fails', async () => {
      docGet.mockRejectedValue(new Error('firestore down'));
      whereGet.mockResolvedValue(synonymDocs(['2425', 'Actuaries']));
      await expect(
        resolveRole({ country: 'UK', soc: '2425', title: 'Actuary' })
      ).resolves.toMatchObject({ method: 'synonym' });
    });
  });

  describe('exact synonym', () => {
    it('resolves a single synonym match', async () => {
      whereGet.mockResolvedValue(synonymDocs(['2425', 'Actuaries, economists and statisticians']));
      await expect(resolveRole({ country: 'UK', title: 'Actuary' })).resolves.toEqual({
        soc: '2425',
        title: 'Actuaries, economists and statisticians',
        method: 'synonym',
        confidence: 0.95,
        alternatives: [],
        industry: resolveIndustryFromSoc('gb', '2425')
      });
      expect(initIndex).not.toHaveBeenCalled();
    });

    it('keeps the first match and lists up to 5 others as alternatives', async () => {
      // codes with no employment figure, so they keep code order
      whereGet.mockResolvedValue(
        synonymDocs(
          ['0007', 'G7'],
          ['0001', 'G1'],
          ['0002', 'G2'],
          ['0003', 'G3'],
          ['0004', 'G4'],
          ['0005', 'G5'],
          ['0006', 'G6']
        )
      );
      const result = await resolveRole({ country: 'UK', title: 'Manager' });
      expect(result.soc).toBe('0001');
      expect(result.alternatives).toHaveLength(5);
      expect(result.alternatives[0]).toEqual({ soc: '0002', title: 'G2', group: 'G2' });
    });

    it('picks the most employed group when several share the synonym', async () => {
      // Firestore returns documents in code order, so the IT directors' group comes first
      whereGet.mockResolvedValue(
        synonymDocs(
          ['1137', 'Information technology directors n.e.c.'],
          ['2134', 'Programmers and software development professionals']
        )
      );
      const result = await resolveRole({ country: 'UK', title: 'software engineer' });
      expect(result).toMatchObject({ soc: '2134', method: 'synonym' });
      expect(result.alternatives).toEqual([
        {
          soc: '1137',
          title: 'Information technology directors n.e.c.',
          group: 'Information technology directors n.e.c.'
        }
      ]);
    });

    it('prefers a group named after the title to a more employed one', async () => {
      whereGet.mockResolvedValue(
        synonymDocs(
          ['2421', 'Chartered and certified accountants'],
          ['4122', 'Book-keepers, payroll managers and wages clerks']
        )
      );
      await expect(resolveRole({ country: 'UK', title: 'Accountant' })).resolves.toMatchObject({
        soc: '2421'
      });
    });

    it('orders a group with no name by employment', async () => {
      whereGet.mockResolvedValue({
        docs: [
          { id: '1137', data: (): Record<string, unknown> => ({}) },
          { id: '2134', data: (): Record<string, unknown> => ({}) }
        ]
      });
      await expect(
        resolveRole({ country: 'UK', title: 'software engineer' })
      ).resolves.toMatchObject({
        soc: '2134'
      });
    });

    it('puts a group without an employment figure after one with', async () => {
      whereGet.mockResolvedValue(synonymDocs(['0001', 'Unmeasured'], ['2134', 'Programmers']));
      await expect(resolveRole({ country: 'UK', title: 'x' })).resolves.toMatchObject({
        soc: '2134'
      });
    });

    it('falls through to fuzzy when the synonym lookup fails', async () => {
      whereGet.mockRejectedValue(new Error('firestore down'));
      jobTitlesSearch.mockResolvedValue({
        hits: [{ title: 'Actuary', group: 'Actuaries', soc: '2425' }]
      });
      await expect(resolveRole({ country: 'UK', title: 'Actuary' })).resolves.toMatchObject({
        soc: '2425',
        method: 'fuzzy'
      });
    });
  });

  describe('UK fuzzy (ported from useMarketData.resolveUkIdentity)', () => {
    it('picks the hit whose group matches a "Title (Group)" suffix', async () => {
      jobTitlesSearch.mockResolvedValue({
        hits: [
          { title: 'Developer', group: 'Web Design', soc: '2137' },
          { title: 'Developer', group: 'Software Engineering', soc: '2136' }
        ]
      });

      const result = await resolveRole({
        country: 'UK',
        title: 'Developer (Software Engineering)'
      });

      expect(initIndex).toHaveBeenCalledWith('job_titles');
      expect(jobTitlesSearch).toHaveBeenCalledWith('developer', {
        filters: 'country:UK',
        hitsPerPage: 10
      });
      expect(result).toEqual({
        soc: '2136',
        title: 'Software Engineering',
        method: 'fuzzy',
        confidence: 0.8,
        alternatives: [{ soc: '2137', title: 'Developer', group: 'Web Design' }],
        industry: { tag: 'it-jobs', label: expect.any(String) }
      });
    });

    it('takes the first hit and lists the other groups when ambiguous', async () => {
      jobTitlesSearch.mockResolvedValue({
        hits: [
          { title: 'Engineer', group: 'Software', soc: '1' },
          { title: 'Engineer', group: 'Civil', soc: '2' },
          { title: 'Engineer', group: 'Software', soc: '1' },
          { title: 'Engineer', group: 'Mechanical', soc: '3' }
        ]
      });

      const result = await resolveRole({ country: 'UK', title: 'Engineer' });

      expect(result).toMatchObject({ soc: '1', title: 'Software', confidence: 0.6 });
      expect(result.alternatives.map((alt) => alt.soc)).toEqual(['2', '3']);
    });

    it('caps alternatives at 5 distinct groups', async () => {
      jobTitlesSearch.mockResolvedValue({
        hits: Array.from({ length: 10 }, (_, i) => ({ title: 'T', group: `G${i}`, soc: `${i}` }))
      });
      const result = await resolveRole({ country: 'UK', title: 'T' });
      expect(result.alternatives).toHaveLength(5);
    });

    it('has no alternatives for a single hit', async () => {
      jobTitlesSearch.mockResolvedValue({
        hits: [{ title: 'Nurse', group: 'Nurses', soc: '2231' }]
      });
      await expect(resolveRole({ country: 'UK', title: 'Nurse' })).resolves.toMatchObject({
        alternatives: []
      });
    });

    it('sanitises the query and turns hyphens into spaces', async () => {
      await resolveRole({ country: 'UK', title: 'C++-Developer!' });
      expect(jobTitlesSearch).toHaveBeenCalledWith('c developer', expect.anything());
    });

    it('falls back to the hit title, then the search title, when the group is missing', async () => {
      jobTitlesSearch.mockResolvedValueOnce({ hits: [{ title: 'Baker', soc: '5432' }] });
      await expect(resolveRole({ country: 'UK', title: 'Bakers' })).resolves.toMatchObject({
        title: 'Baker'
      });
      jobTitlesSearch.mockResolvedValueOnce({ hits: [{ soc: '5432' }] });
      await expect(resolveRole({ country: 'UK', title: 'Bakers' })).resolves.toMatchObject({
        title: 'Bakers'
      });
    });

    it('uses an alternative title of the group when a hit has no title', async () => {
      jobTitlesSearch.mockResolvedValue({
        hits: [{ title: 'A', group: 'G1', soc: '1' }, { group: 'G2', soc: '2' }, { soc: '3' }]
      });
      const result = await resolveRole({ country: 'UK', title: 'A' });
      expect(result.alternatives).toEqual([
        { soc: '2', title: 'G2', group: 'G2' },
        { soc: '3', title: '', group: null }
      ]);
    });

    it('falls back to the national benchmark index when the dictionary has no hit', async () => {
      benchmarksSearch.mockResolvedValue({ hits: [{ id_code: '1234', title: 'Fallback Group' }] });

      await expect(resolveRole({ country: 'UK', title: 'Zookeeper' })).resolves.toEqual({
        soc: '1234',
        title: 'Fallback Group',
        method: 'fuzzy',
        confidence: 0.6,
        alternatives: [],
        industry: resolveIndustryFromSoc('gb', '1234')
      });
      expect(benchmarksSearch).toHaveBeenCalledWith('Zookeeper', {
        filters: 'country:UK',
        hitsPerPage: 1
      });
    });

    it('uses the search title when the benchmark hit has no title', async () => {
      benchmarksSearch.mockResolvedValue({ hits: [{ id_code: '1234' }] });
      await expect(resolveRole({ country: 'UK', title: 'Zookeeper' })).resolves.toMatchObject({
        title: 'Zookeeper'
      });
    });

    it('returns generic when neither index has a hit', async () => {
      await expect(
        resolveRole({ country: 'UK', title: 'Unmatched Gibberish Role' })
      ).resolves.toMatchObject({
        method: 'generic',
        soc: null,
        title: GENERIC_TITLE
      });
    });

    it.each(['---', '()', ' / '])(
      'returns generic for a punctuation-only title %j without searching',
      async (title) => {
        jobTitlesSearch.mockResolvedValue({ hits: [{ soc: '1111', title: 'Top record' }] });
        await expect(resolveRole({ country: 'UK', title })).resolves.toMatchObject({
          method: 'generic',
          soc: null
        });
        expect(jobTitlesSearch).not.toHaveBeenCalled();
        expect(benchmarksSearch).not.toHaveBeenCalled();
      }
    );

    it('returns generic when the search index errors', async () => {
      jobTitlesSearch.mockRejectedValue(new Error('search unavailable'));
      await expect(resolveRole({ country: 'UK', title: 'Actuary' })).resolves.toMatchObject({
        method: 'generic'
      });
    });
  });

  describe('USA fuzzy (ported from useMarketData.resolveUsaIdentity)', () => {
    it('returns generic for a punctuation-only title without searching', async () => {
      benchmarksSearch.mockResolvedValue({ hits: [{ id_code: '11-1011', title: 'Top' }] });
      await expect(resolveRole({ country: 'USA', title: '--' })).resolves.toMatchObject({
        method: 'generic',
        soc: null
      });
      expect(benchmarksSearch).not.toHaveBeenCalled();
    });

    it('searches the USA benchmark records', async () => {
      benchmarksSearch.mockResolvedValue({
        hits: [{ id_code: '15-1252', title: 'Software Developers' }]
      });

      await expect(resolveRole({ country: 'USA', title: 'software-developer' })).resolves.toEqual({
        soc: '15-1252',
        title: 'Software Developers',
        method: 'fuzzy',
        confidence: 0.6,
        alternatives: [],
        industry: { tag: 'professional-services-jobs', label: expect.any(String) }
      });
      expect(initIndex).not.toHaveBeenCalledWith('job_titles');
      expect(benchmarksSearch).toHaveBeenCalledWith('software developer', {
        filters: 'country:USA',
        queryLanguages: ['en'],
        removeWordsIfNoResults: 'allOptional',
        hitsPerPage: 1
      });
    });

    it('uses the search title when the hit has no title', async () => {
      benchmarksSearch.mockResolvedValue({ hits: [{ id_code: '15-1252' }] });
      await expect(resolveRole({ country: 'USA', title: 'Coder' })).resolves.toMatchObject({
        title: 'Coder'
      });
    });

    it('returns generic with no hit', async () => {
      await expect(
        resolveRole({ country: 'USA', title: 'Unmatched Gibberish Role' })
      ).resolves.toMatchObject({
        method: 'generic'
      });
    });
  });

  it('returns generic with neither title nor code', async () => {
    await expect(resolveRole({ country: 'UK' })).resolves.toMatchObject({ method: 'generic' });
    expect(collection).not.toHaveBeenCalled();
  });

  it('builds the search client once from the private search key', async () => {
    await resolveRole({ country: 'UK', title: 'A' });
    await resolveRole({ country: 'UK', title: 'B' });
    expect(algoliasearch).toHaveBeenCalledTimes(1);
    expect(algoliasearch).toHaveBeenCalledWith('app', 'search-key');
  });

  it('returns generic when search credentials are missing, without logging them', async () => {
    runtimeConfig.algoliaSearchApiKey = '';
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);

    await expect(resolveRole({ country: 'UK', title: 'Actuary' })).resolves.toMatchObject({
      method: 'generic'
    });
    expect(warn).toHaveBeenCalledWith(
      '[engine] role resolution fuzzy tier failed:',
      'search credentials are not configured'
    );
    warn.mockRestore();
  });

  it('logs a non-Error failure generically', async () => {
    whereGet.mockRejectedValue('boom');
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    await resolveRole({ country: 'UK', title: 'A' });
    expect(warn).toHaveBeenCalledWith(
      '[engine] role resolution synonym tier failed:',
      'unknown error'
    );
    warn.mockRestore();
  });
});

describe('searchRoles', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    resetSearchClient();
    runtimeConfig.algoliaSearchApiKey = 'search-key';
    docGet.mockResolvedValue({ exists: false });
    whereGet.mockResolvedValue(synonymDocs());
    jobTitlesSearch.mockResolvedValue({ hits: [] });
  });

  it('ranks synonyms before fuzzy title matches, one entry per code', async () => {
    whereGet.mockResolvedValue(
      synonymDocs(['2134', 'Programmers and software development professionals'])
    );
    jobTitlesSearch.mockResolvedValue({
      hits: [
        { soc: '2134', title: 'Developer', group: 'Programmers' },
        { soc: '2135', title: 'Business analyst', group: 'IT business analysts' },
        { title: 'no code' },
        { soc: '2136', group: 'Web developers' },
        { soc: '2137' }
      ]
    });
    const { searchRoles } = await import('../resolveRole');
    expect(await searchRoles(' Developer! ')).toEqual([
      {
        soc: '2134',
        title: 'Programmers and software development professionals',
        group: 'Programmers and software development professionals',
        method: 'synonym',
        confidence: 0.95
      },
      {
        soc: '2135',
        title: 'Business analyst',
        group: 'IT business analysts',
        method: 'fuzzy',
        confidence: 0.6
      },
      {
        soc: '2136',
        title: 'Web developers',
        group: 'Web developers',
        method: 'fuzzy',
        confidence: 0.6
      },
      { soc: '2137', title: '2137', group: null, method: 'fuzzy', confidence: 0.6 }
    ]);
    expect(jobTitlesSearch).toHaveBeenCalledWith('developer', {
      filters: 'country:UK',
      hitsPerPage: 20
    });
  });

  it('puts an exact code first', async () => {
    docGet.mockResolvedValue({ exists: true, data: () => ({ group_name: 'Nurses' }) });
    const { searchRoles } = await import('../resolveRole');
    expect((await searchRoles('2231'))[0]).toEqual({
      soc: '2231',
      title: 'Nurses',
      group: 'Nurses',
      method: 'soc',
      confidence: 1
    });
  });

  it('lists groups sharing a synonym most employed first', async () => {
    whereGet.mockResolvedValue(
      synonymDocs(['1137', 'IT directors'], ['2134', 'Programmers and software developers'])
    );
    const { searchRoles } = await import('../resolveRole');
    const candidates = await searchRoles('software engineer');
    expect(candidates.slice(0, 2).map(({ soc }) => soc)).toEqual(['2134', '1137']);
  });

  it('names an exact code without a group by its code', async () => {
    docGet.mockResolvedValue({ exists: true, data: () => ({}) });
    const { searchRoles } = await import('../resolveRole');
    expect((await searchRoles('2231'))[0]).toMatchObject({
      soc: '2231',
      title: '2231',
      group: null
    });
  });

  it('caps the list at 10', async () => {
    jobTitlesSearch.mockResolvedValue({
      hits: Array.from({ length: 15 }, (_, i) => ({ soc: String(1000 + i), title: `t${i}` }))
    });
    const { searchRoles } = await import('../resolveRole');
    expect(await searchRoles('t')).toHaveLength(10);
  });

  it('skips a failed tier', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    whereGet.mockRejectedValue(new Error('firestore down'));
    jobTitlesSearch.mockResolvedValue({ hits: [{ soc: '2135', title: 'Analyst' }] });
    const { searchRoles } = await import('../resolveRole');
    expect(await searchRoles('analyst')).toHaveLength(1);
    warn.mockRestore();
  });

  it('throws when every tier fails', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    docGet.mockRejectedValue(new Error('down'));
    whereGet.mockRejectedValue(new Error('down'));
    jobTitlesSearch.mockRejectedValue(new Error('search down'));
    const { searchRoles } = await import('../resolveRole');
    await expect(searchRoles('2231')).rejects.toThrow('down');
    warn.mockRestore();
  });

  it('skips the title search for a query with no letters or digits', async () => {
    const { searchRoles } = await import('../resolveRole');
    expect(await searchRoles('!!!')).toEqual([]);
    expect(jobTitlesSearch).not.toHaveBeenCalled();
  });
});
