import { beforeEach, describe, expect, it, vi } from 'vitest';

import { ROLE_GROUP_LIST_MAX, useJobDictionary } from '../useJobDictionary';

vi.mock('firebase/firestore', () => ({
  doc: vi.fn(),
  collection: vi.fn(),
  getFirestore: vi.fn(),
  Timestamp: { now: vi.fn() }
}));
vi.mock('firebase/auth', () => ({ getAuth: vi.fn() }));

const mockCurrentCountry = { value: 'UK' };
vi.stubGlobal('useRegion', () => ({ currentCountry: mockCurrentCountry }));

const mockSearch = vi.fn();
type SearchFn = (...args: unknown[]) => unknown;
// typed with the index name so a test can give each index its own search
const mockInitIndex = vi.fn<(name: string) => { search: SearchFn }>(() => ({ search: mockSearch }));

vi.stubGlobal('useNuxtApp', () => ({
  $algolia: {
    initIndex: mockInitIndex
  }
}));

const mockFetch = vi.fn();
vi.stubGlobal('$fetch', mockFetch);

describe('useJobDictionary', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockCurrentCountry.value = 'UK';
  });

  it('returns exact match from Firestore', async () => {
    mockFetch.mockResolvedValueOnce({
      matches: [{ id_code: '123', group_name: 'Tech' }]
    });

    const composable = useJobDictionary();
    const result = await composable.resolveJobId('software engineer');

    expect(mockFetch).toHaveBeenCalledWith('/api/engine/match-title', {
      query: { title: 'software engineer', country: 'UK' }
    });
    expect(result).toEqual({ type: 'exact', id: '123', group_name: 'Tech' });
  });

  it('returns ambiguous match from Firestore', async () => {
    mockFetch.mockResolvedValueOnce({
      matches: [
        { id_code: '123', group_name: 'Tech' },
        { id_code: '456', group_name: 'IT' }
      ]
    });

    const composable = useJobDictionary();
    const result = await composable.resolveJobId('software');

    expect(result).toEqual({
      type: 'ambiguous',
      id: null,
      options: [
        { id_code: '123', group_name: 'Tech' },
        { id_code: '456', group_name: 'IT' }
      ]
    });
  });

  it('returns exact match from Algolia via exact group name', async () => {
    mockFetch.mockResolvedValueOnce({ matches: [] }); // No Firestore match

    mockSearch.mockResolvedValueOnce({
      hits: [{ gov_id: '789', group_name: 'Software Developer', titles: [] }]
    });

    const composable = useJobDictionary();
    const result = await composable.resolveJobId('Software Developer');

    expect(mockInitIndex).toHaveBeenCalledWith('uk_job_groups');
    expect(mockSearch).toHaveBeenCalledWith('software developer', {
      removeWordsIfNoResults: 'allOptional',
      hitsPerPage: 5
    });

    expect(result).toEqual({ type: 'exact', id: '789', group_name: 'Software Developer' });
  });

  it('returns exact match from Algolia via exact synonym', async () => {
    mockFetch.mockResolvedValueOnce({ matches: [] }); // No Firestore match

    mockSearch.mockResolvedValueOnce({
      hits: [{ gov_id: '789', group_name: 'Software Developer', titles: ['coder', 'dev'] }]
    });

    const composable = useJobDictionary();
    const result = await composable.resolveJobId('Dev');

    expect(result).toEqual({ type: 'exact', id: '789', group_name: 'Software Developer' });
  });

  it('returns exact match from Algolia via normalized punctuation match', async () => {
    mockFetch.mockResolvedValueOnce({ matches: [] }); // No Firestore match

    mockSearch.mockResolvedValueOnce({
      hits: [{ gov_id: '111', group_name: 'UI/UX Designer', titles: [] }]
    });

    const composable = useJobDictionary();
    const result = await composable.resolveJobId('UI UX Designer'); // Missing slash

    expect(result).toEqual({ type: 'exact', id: '111', group_name: 'UI/UX Designer' });
  });

  it('returns exact match from Algolia via Levenshtein fuzzy typo match', async () => {
    mockFetch.mockResolvedValueOnce({ matches: [] }); // No Firestore match

    mockSearch.mockResolvedValueOnce({
      hits: [{ gov_id: '222', group_name: 'Software Engineer', titles: [] }]
    });

    const composable = useJobDictionary();
    const result = await composable.resolveJobId('Software Enginear'); // Typo with 'a'

    expect(result).toEqual({ type: 'exact', id: '222', group_name: 'Software Engineer' });
  });

  it('returns ambiguous match from Algolia if no exact match', async () => {
    mockFetch.mockResolvedValueOnce({ matches: [] }); // No Firestore match

    mockSearch.mockResolvedValueOnce({
      hits: [{ gov_id: '789', group_name: 'Software Developer', titles: ['coder'] }]
    });

    const composable = useJobDictionary();
    // Search term "programming" matches partially but not exactly group or synonym
    const result = await composable.resolveJobId('programming');

    expect(result).toEqual({
      type: 'ambiguous',
      id: null,
      options: [{ id_code: '789', group_name: 'Software Developer' }]
    });
  });

  it('returns unmapped if Algolia returns no hits', async () => {
    mockFetch.mockResolvedValueOnce({ matches: [] }); // No Firestore match
    mockSearch.mockResolvedValueOnce({ hits: [] });

    const composable = useJobDictionary();
    const result = await composable.resolveJobId('unknown');

    expect(result).toEqual({ type: 'unmapped', id: null });
  });

  it('resolves in the country it is given (openspec us-accounts-profile)', async () => {
    mockFetch.mockResolvedValueOnce({
      matches: [{ id_code: '15-1252', group_name: 'Software Developers' }]
    });
    await expect(
      useJobDictionary().resolveJobId('Software engineer', 'USA')
    ).resolves.toMatchObject({
      type: 'exact',
      id: '15-1252'
    });
    expect(mockFetch).toHaveBeenCalledWith('/api/engine/match-title', {
      query: { title: 'software engineer', country: 'USA' }
    });
  });

  it('returns error if exception occurs', async () => {
    mockFetch.mockRejectedValueOnce(new Error('Network error'));

    const composable = useJobDictionary();
    const result = await composable.resolveJobId('error prone');

    expect(result).toEqual({
      type: 'error',
      id: null,
      message: 'An error occurred while resolving the job ID.'
    });
  });

  describe('searchJobGroups', () => {
    it('searches the country’s groups index, mapping gov_id to id_code', async () => {
      mockSearch.mockResolvedValueOnce({
        hits: [{ objectID: 'a', gov_id: '2134', group_name: 'Programmers' }]
      });
      await expect(useJobDictionary().searchJobGroups('  program ')).resolves.toEqual([
        { id_code: '2134', group_name: 'Programmers' }
      ]);
      expect(mockInitIndex).toHaveBeenCalledWith('uk_job_groups');
      expect(mockSearch).toHaveBeenCalledWith('program', {
        removeWordsIfNoResults: 'allOptional',
        hitsPerPage: 10
      });
    });

    it('uses the US index for the US', async () => {
      mockCurrentCountry.value = 'USA';
      mockSearch.mockResolvedValueOnce({ hits: [] });
      await useJobDictionary().searchJobGroups('teacher');
      expect(mockInitIndex).toHaveBeenCalledWith('usa_job_groups');
    });

    it('searches the country it is given, whichever site it is on (openspec us-accounts-profile)', async () => {
      mockSearch.mockResolvedValue({ hits: [] });
      await useJobDictionary().searchJobGroups('teacher', 'USA');
      expect(mockInitIndex).toHaveBeenLastCalledWith('usa_job_groups');
      mockCurrentCountry.value = 'USA';
      await useJobDictionary().searchJobGroups('teacher', 'UK');
      expect(mockInitIndex).toHaveBeenLastCalledWith('uk_job_groups');
    });

    it('returns nothing under 2 characters, or when the search fails', async () => {
      await expect(useJobDictionary().searchJobGroups(' a ')).resolves.toEqual([]);
      expect(mockSearch).not.toHaveBeenCalled();
      mockSearch.mockRejectedValueOnce(new Error('429'));
      await expect(useJobDictionary().searchJobGroups('nurse')).resolves.toEqual([]);
    });
  });

  describe('suggestRoleGroups', () => {
    // job_titles is searched before the groups index (Promise.allSettled starts them in order)
    const searchFor = (titles: SearchFn, groups: SearchFn): void => {
      mockSearch.mockImplementation(() => Promise.resolve({ hits: [] }));
      mockInitIndex.mockImplementation((name: string) => ({
        search: name === 'job_titles' ? titles : groups
      }));
    };

    beforeEach(() => {
      mockInitIndex.mockImplementation(() => ({ search: mockSearch }));
    });

    it('puts exact matches first, then job-title groups, then fuzzy groups, once each', async () => {
      mockFetch.mockResolvedValueOnce({
        matches: [{ id_code: '2134', group_name: 'Programmers' }]
      });
      searchFor(
        vi.fn().mockResolvedValue({
          hits: [
            { soc: '2134', group: 'Programmers (2134)' },
            { soc: '3131', group: 'IT operations technicians (3131)' },
            { title: 'no group' }
          ]
        }),
        vi.fn().mockResolvedValue({
          hits: [
            { gov_id: '3131', group_name: 'IT operations technicians' },
            { gov_id: '2135', group_name: 'IT business analysts' }
          ]
        })
      );
      await expect(useJobDictionary().suggestRoleGroups(' Platform Engineer ')).resolves.toEqual([
        { id_code: '2134', group_name: 'Programmers' },
        { id_code: '3131', group_name: 'IT operations technicians' },
        { id_code: '2135', group_name: 'IT business analysts' }
      ]);
      expect(mockFetch).toHaveBeenCalledWith('/api/engine/match-title', {
        query: { title: 'platform engineer', country: 'UK' }
      });
    });

    it('caps the list', async () => {
      mockFetch.mockResolvedValueOnce({ matches: [] });
      const many = Array.from({ length: 12 }, (_, i) => ({
        gov_id: String(1000 + i),
        group_name: `Group ${i}`
      }));
      searchFor(vi.fn().mockResolvedValue({ hits: [] }), vi.fn().mockResolvedValue({ hits: many }));
      await expect(useJobDictionary().suggestRoleGroups('group')).resolves.toHaveLength(
        ROLE_GROUP_LIST_MAX
      );
    });

    it('keeps the other sources when one fails', async () => {
      mockFetch.mockRejectedValueOnce(new Error('503'));
      searchFor(
        vi.fn().mockRejectedValue(new Error('429')),
        vi.fn().mockResolvedValue({ hits: [{ gov_id: '2231', group_name: 'Nurses' }] })
      );
      await expect(useJobDictionary().suggestRoleGroups('nurse')).resolves.toEqual([
        { id_code: '2231', group_name: 'Nurses' }
      ]);
    });

    it('treats a search client that throws at once as one failed source', async () => {
      mockFetch.mockResolvedValueOnce({
        matches: [{ id_code: '2134', group_name: 'Programmers' }]
      });
      mockInitIndex.mockImplementation((name: string) => {
        if (name === 'job_titles') {
          throw new Error('no client');
        }
        return { search: vi.fn().mockResolvedValue({ hits: [] }) };
      });
      await expect(useJobDictionary().suggestRoleGroups('dev')).resolves.toEqual([
        { id_code: '2134', group_name: 'Programmers' }
      ]);
    });

    it('reads no job titles for the US, and tolerates a match-title answer with no matches', async () => {
      mockCurrentCountry.value = 'USA';
      mockFetch.mockResolvedValueOnce({});
      const titles = vi.fn();
      searchFor(titles, vi.fn().mockResolvedValue({ hits: [] }));
      await expect(useJobDictionary().suggestRoleGroups('teacher')).resolves.toEqual([]);
      expect(titles).not.toHaveBeenCalled();
    });

    it('suggests for the country it is given (openspec us-accounts-profile)', async () => {
      mockFetch.mockResolvedValueOnce({ matches: [] });
      const titles = vi.fn();
      searchFor(
        titles,
        vi
          .fn()
          .mockResolvedValue({ hits: [{ gov_id: '15-1252', group_name: 'Software Developers' }] })
      );
      await expect(useJobDictionary().suggestRoleGroups('developer', 'USA')).resolves.toEqual([
        { id_code: '15-1252', group_name: 'Software Developers' }
      ]);
      expect(mockFetch).toHaveBeenCalledWith('/api/engine/match-title', {
        query: { title: 'developer', country: 'USA' }
      });
      expect(titles).not.toHaveBeenCalled();
    });

    it('suggests nothing under 2 characters', async () => {
      await expect(useJobDictionary().suggestRoleGroups('a')).resolves.toEqual([]);
      expect(mockFetch).not.toHaveBeenCalled();
    });
  });
});
