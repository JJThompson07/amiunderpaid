import type { Ref } from 'vue';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { ROLE_GROUP_SUGGESTIONS_MAX, useJobAutocomplete } from '../useJobAutocomplete';

vi.mock('firebase/firestore', () => ({
  doc: vi.fn(),
  collection: vi.fn(),
  getFirestore: vi.fn(),
  Timestamp: { now: vi.fn() }
}));
vi.mock('firebase/auth', () => ({ getAuth: vi.fn() }));

// Mock refs
vi.stubGlobal('ref', <T>(val: T) => ({ value: val }));

// Mock useDebounceFn - just call the function directly
vi.stubGlobal('useDebounceFn', (fn: (...args: unknown[]) => unknown) => {
  return (...args: unknown[]): unknown => fn(...args);
});

// Builds a fake `Ref<string>` for tests that don't run through the real `ref()` composable.
const mockRef = (value: string): Ref<string> => ({ value }) as unknown as Ref<string>;

const mockSearch = vi.fn();
const mockSearchForFacetValues = vi.fn();
const mockGroupSearch = vi.fn();
const mockInitIndex = vi.fn((name: string) =>
  name === 'usa_job_groups'
    ? { search: mockGroupSearch }
    : { search: mockSearch, searchForFacetValues: mockSearchForFacetValues }
);

vi.stubGlobal('useNuxtApp', () => ({
  $algolia: {
    initIndex: mockInitIndex
  }
}));

describe('useJobAutocomplete', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockGroupSearch.mockResolvedValue({ hits: [] });
  });

  it('fetches UK titles correctly', async () => {
    mockSearch.mockResolvedValueOnce({
      hits: [
        { title: 'Software Engineer', group: 'Tech (123)', soc: '123' },
        { title: 'Developer' }
      ]
    });

    const country = mockRef('UK');
    const location = mockRef('');
    const title = mockRef('');

    const composable = useJobAutocomplete(country, location, title);
    await composable.fetchTitles('soft');

    expect(mockInitIndex).toHaveBeenCalledWith('job_titles');
    expect(mockSearch).toHaveBeenCalledWith('soft', { filters: 'country:UK', hitsPerPage: 100 });
    expect(composable.titleOptions.value).toEqual([
      { label: 'Software Engineer (Tech)', value: 'Software Engineer (Tech)' },
      { label: 'Developer', value: 'Developer' }
    ]);
    expect(composable.labelToIdMap.value).toEqual({
      'Software Engineer (Tech)': '123'
    });
  });

  it('fetches USA titles correctly with location filter', async () => {
    mockSearch.mockResolvedValueOnce({
      hits: [{ title: 'Teacher', id_code: '456' }]
    });

    const country = mockRef('USA');
    const location = mockRef('New York');
    const title = mockRef('');

    const composable = useJobAutocomplete(country, location, title);
    composable.locationOptions.value = [{ label: 'New York', value: 'New York' }];
    await composable.fetchTitles('teach');

    expect(mockInitIndex).toHaveBeenCalledWith('regional_salary_benchmarks');
    expect(mockSearch).toHaveBeenCalledWith('teach', {
      filters: 'country:USA AND searchLocation:"new york"',
      hitsPerPage: 20
    });
    expect(composable.titleOptions.value).toEqual([{ label: 'Teacher', value: 'Teacher' }]);
    expect(composable.labelToIdMap.value).toEqual({
      Teacher: '456'
    });
  });

  it('maps a USA title to its newest-year id when several years are returned', async () => {
    // ranked desc(year): the 2026 record comes first
    mockSearch.mockResolvedValueOnce({
      hits: [
        { title: 'Teacher', id_code: '25-2031', year: 2026 },
        { title: 'Teacher', id_code: '25-2030', year: 2025 }
      ]
    });

    const composable = useJobAutocomplete(mockRef('USA'), mockRef(''), mockRef(''));
    await composable.fetchTitles('teach');

    expect(composable.titleOptions.value).toEqual([{ label: 'Teacher', value: 'Teacher' }]);
    expect(composable.labelToIdMap.value).toEqual({ Teacher: '25-2031' });
  });

  it('does not fetch if search term is less than 2 chars', async () => {
    const country = mockRef('UK');
    const location = mockRef('');
    const title = mockRef('');
    const composable = useJobAutocomplete(country, location, title);
    composable.titleOptions.value = [{ label: 'test', value: 'test' }];

    await composable.fetchTitles('a');
    expect(composable.titleOptions.value).toEqual([]);
    expect(mockSearch).not.toHaveBeenCalled();
  });

  it('fetches UK locations correctly', async () => {
    mockSearchForFacetValues.mockResolvedValueOnce({
      facetHits: [{ value: 'London' }]
    });

    const country = mockRef('UK');
    const location = mockRef('');
    const title = mockRef('');

    const composable = useJobAutocomplete(country, location, title);
    await composable.fetchLocations('lon');

    expect(mockInitIndex).toHaveBeenCalledWith('regional_salary_benchmarks');
    expect(mockSearchForFacetValues).toHaveBeenCalledWith('location', 'lon', {
      filters: 'country:UK',
      maxFacetHits: 20
    });
    expect(composable.locationOptions.value).toEqual([{ label: 'London', value: 'London' }]);
  });

  it('fetches USA locations correctly with title filter', async () => {
    mockSearchForFacetValues.mockResolvedValueOnce({
      facetHits: [{ value: 'New York' }]
    });

    const country = mockRef('USA');
    const location = mockRef('');
    const title = mockRef('Teacher');

    const composable = useJobAutocomplete(country, location, title);
    composable.titleOptions.value = [{ label: 'Teacher', value: 'Teacher' }];
    await composable.fetchLocations('new');

    expect(mockSearchForFacetValues).toHaveBeenCalledWith('location', 'new', {
      filters: 'country:USA AND searchTitle:"teacher"',
      maxFacetHits: 20
    });
    expect(composable.locationOptions.value).toEqual([{ label: 'New York', value: 'New York' }]);
  });

  it('fetches USA locations without title filter', async () => {
    mockSearchForFacetValues.mockResolvedValueOnce({
      facetHits: [{ value: 'Texas' }]
    });

    const country = mockRef('USA');
    const location = mockRef('');
    const title = mockRef('');

    const composable = useJobAutocomplete(country, location, title);
    await composable.fetchLocations('tex');

    expect(mockSearchForFacetValues).toHaveBeenCalledWith('location', 'tex', {
      filters: 'country:USA',
      maxFacetHits: 20
    });
  });

  it('fetchTitles ignores error', async () => {
    mockSearch.mockRejectedValueOnce(new Error('Failed'));
    const country = mockRef('UK');
    const composable = useJobAutocomplete(country, mockRef(''), mockRef(''));
    await composable.fetchTitles('error-dev');
    expect(composable.titleOptions.value).toEqual([]);
    expect(composable.fetching.value).toBe(false);
  });

  it('fetchLocations ignores error', async () => {
    mockSearchForFacetValues.mockRejectedValueOnce(new Error('Failed'));
    const country = mockRef('UK');
    const composable = useJobAutocomplete(country, mockRef(''), mockRef(''));
    await composable.fetchLocations('error-lon');
    expect(composable.locationOptions.value).toEqual([]);
    expect(composable.fetching.value).toBe(false);
  });

  it('does not fetch locations if search term is less than 2 chars', async () => {
    const composable = useJobAutocomplete(mockRef('UK'), mockRef(''), mockRef(''));
    composable.locationOptions.value = [{ label: 'test', value: 'test' }];

    await composable.fetchLocations('a');
    expect(composable.locationOptions.value).toEqual([]);
  });

  it('fetches titles only once if the exact same search is made (cache hit)', async () => {
    mockSearch.mockResolvedValue({
      hits: [{ title: 'Unique Title' }]
    });

    const country = mockRef('UK');
    const location = mockRef('');
    const title = mockRef('');
    const composable = useJobAutocomplete(country, location, title);

    // First call
    await composable.fetchTitles('unique-search');
    expect(mockSearch).toHaveBeenCalledTimes(1);

    // Second call with the same term (should hit cache)
    await composable.fetchTitles('unique-search');
    // Ensure mockSearch was not called again
    expect(mockSearch).toHaveBeenCalledTimes(1);
  });

  it('gives a second instance the ids of a title search another instance cached', async () => {
    mockSearch.mockResolvedValueOnce({
      hits: [{ title: 'Nurse', group: 'Health (2231)', soc: '2231' }]
    });

    // e.g. the home page's search, then /explorer's role picker
    const first = useJobAutocomplete(mockRef('UK'), mockRef(''), mockRef(''));
    await first.fetchTitles('nurse-shared');
    const second = useJobAutocomplete(mockRef('UK'), mockRef(''), mockRef(''));
    await second.fetchTitles('nurse-shared');

    expect(mockSearch).toHaveBeenCalledTimes(1);
    expect(second.titleOptions.value).toEqual([
      { label: 'Nurse (Health)', value: 'Nurse (Health)' }
    ]);
    expect(second.labelToIdMap.value).toEqual({ 'Nurse (Health)': '2231' });
    expect(second.roleGroupOptions.value).toEqual([{ id_code: '2231', group_name: 'Health' }]);
    expect(second.roleGroupTerm.value).toBe('nurse-shared');
  });

  it('lists each SOC group behind the UK hits once, in order, skipping hits with no group', async () => {
    mockSearch.mockResolvedValueOnce({
      hits: [
        { title: 'Platform Engineer', group: 'Programmers (2134)', soc: '2134' },
        { title: 'DevOps Engineer', group: 'IT operations technicians (3131)', soc: '3131' },
        { title: 'Software Engineer', group: 'Programmers (2134)', soc: '2134' },
        { title: 'Engineer' },
        { title: 'Orphan', soc: '9999' }
      ]
    });
    const composable = useJobAutocomplete(mockRef('UK'), mockRef(''), mockRef(''));
    await composable.fetchTitles('  engineer-groups ');
    // the term the groups belong to, trimmed, so the profile can ignore a late answer
    expect(composable.roleGroupTerm.value).toBe('engineer-groups');
    expect(composable.roleGroupOptions.value).toEqual([
      { id_code: '2134', group_name: 'Programmers' },
      { id_code: '3131', group_name: 'IT operations technicians' }
    ]);
  });

  it('caps the role groups', async () => {
    const hits = Array.from({ length: 12 }, (_, i) => ({
      title: `Role ${i}`,
      group: `Group ${i} (${1000 + i})`,
      soc: String(1000 + i)
    }));
    mockSearch.mockResolvedValueOnce({ hits });
    const composable = useJobAutocomplete(mockRef('UK'), mockRef(''), mockRef(''));
    await composable.fetchTitles('capped-groups');
    expect(composable.roleGroupOptions.value).toHaveLength(ROLE_GROUP_SUGGESTIONS_MAX);
    expect(composable.roleGroupOptions.value[0]).toEqual({
      id_code: '1000',
      group_name: 'Group 0'
    });
  });

  it('suggests US occupations as role groups, once each, and none under 2 characters', async () => {
    mockSearch.mockResolvedValueOnce({
      hits: [
        { title: 'Teachers', id_code: '25-2021' },
        { title: 'Teachers', id_code: '25-2021' },
        { title: 'Tutors' }
      ]
    });
    const composable = useJobAutocomplete(mockRef('USA'), mockRef(''), mockRef(''));
    await composable.fetchTitles('teacher-us');
    expect(composable.roleGroupOptions.value).toEqual([
      { id_code: '25-2021', group_name: 'Teachers' }
    ]);
    composable.roleGroupOptions.value = [{ id_code: '1', group_name: 'x' }];
    await composable.fetchTitles('t');
    expect(composable.roleGroupOptions.value).toEqual([]);
    expect(composable.roleGroupTerm.value).toBe('');
  });

  it('tops US suggestions up from the job groups index when one job fills the hits', async () => {
    mockSearch.mockResolvedValueOnce({
      hits: Array.from({ length: 20 }, () => ({ title: 'Software Developers', id_code: '15-1252' }))
    });
    mockGroupSearch.mockResolvedValueOnce({
      hits: [
        { gov_id: '15-1252', group_name: 'Software Developers' },
        { gov_id: '15-1253', group_name: 'Software Quality Assurance Analysts and Testers' },
        { group_name: 'no code' }
      ]
    });
    const composable = useJobAutocomplete(mockRef('USA'), mockRef(''), mockRef(''));
    await composable.fetchTitles('software-us');
    expect(mockGroupSearch).toHaveBeenCalledWith('software-us', { hitsPerPage: 8 });
    expect(composable.roleGroupOptions.value).toEqual([
      { id_code: '15-1252', group_name: 'Software Developers' },
      { id_code: '15-1253', group_name: 'Software Quality Assurance Analysts and Testers' }
    ]);
  });

  it('keeps the US suggestions it has when the job groups search fails', async () => {
    mockSearch.mockResolvedValueOnce({ hits: [{ title: 'Nurses', id_code: '29-1141' }] });
    mockGroupSearch.mockRejectedValueOnce(new Error('down'));
    const composable = useJobAutocomplete(mockRef('USA'), mockRef(''), mockRef(''));
    await composable.fetchTitles('nurse-us');
    expect(composable.roleGroupOptions.value).toEqual([
      { id_code: '29-1141', group_name: 'Nurses' }
    ]);
  });

  it('starts the label map afresh once it holds more than 200 ids', async () => {
    const hits = Array.from({ length: 201 }, (_, i) => ({ title: `Role ${i}`, soc: String(i) }));
    mockSearch.mockResolvedValueOnce({ hits }).mockResolvedValueOnce({
      hits: [{ title: 'Baker', soc: '5432' }]
    });

    const composable = useJobAutocomplete(mockRef('UK'), mockRef(''), mockRef(''));
    await composable.fetchTitles('many-roles');
    expect(Object.keys(composable.labelToIdMap.value)).toHaveLength(201);
    await composable.fetchTitles('baker-only');

    expect(composable.labelToIdMap.value).toEqual({ Baker: '5432' });
  });

  it('fetches titles again if the search term is the same but the location context changes (cache miss)', async () => {
    mockSearch.mockResolvedValue({
      hits: [{ title: 'Another Title' }]
    });

    const country = mockRef('USA');
    const location = mockRef('');
    const title = mockRef('');
    const composable = useJobAutocomplete(country, location, title);

    // First call (location is empty)
    await composable.fetchTitles('another-search');

    // Change the location context
    location.value = 'Texas';
    composable.locationOptions.value = [{ label: 'Texas', value: 'Texas' }];

    // Second call with the same term but different location
    await composable.fetchTitles('another-search');

    // Should have called Algolia again because the context changed
    expect(mockSearch).toHaveBeenCalledTimes(2);
  });

  it('fetches locations only once if the exact same search is made (cache hit)', async () => {
    mockSearchForFacetValues.mockResolvedValue({
      facetHits: [{ value: 'Unique Location' }]
    });

    const country = mockRef('UK');
    const location = mockRef('');
    const title = mockRef('');
    const composable = useJobAutocomplete(country, location, title);

    // First call
    await composable.fetchLocations('unique-loc');
    expect(mockSearchForFacetValues).toHaveBeenCalledTimes(1);

    // Second call
    await composable.fetchLocations('unique-loc');
    expect(mockSearchForFacetValues).toHaveBeenCalledTimes(1);
  });
});
