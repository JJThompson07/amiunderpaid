// app/composables/useJobAutocomplete.ts
import type { Ref } from 'vue';
import type { SearchClient } from 'algoliasearch';
import type { AutocompleteOption } from '~/components/AmI/Input/Autocomplete.vue';
import type { RoleGroupOption } from '~/composables/useJobDictionary';
import type { SalaryBenchmark } from '~/composables/useMarketData';

type TitleResults = {
  options: AutocompleteOption[];
  ids: Record<string, string>;
  /** The SOC groups behind the hits, for the profile's Matched role suggestions (UK only). */
  roleGroups: RoleGroupOption[];
};

/** At most this many role groups are suggested under the profile's job title. */
export const ROLE_GROUP_SUGGESTIONS_MAX = 8;

// Define cache maps outside the composable so they persist for the lifetime of the SPA session.
// A title entry keeps its label → id map too: labelToIdMap is per instance, so a hit cached by
// another page's search would otherwise come back with options but no ids to select by
const titleCache = new Map<string, TitleResults>();
const locationCache = new Map<string, AutocompleteOption[]>();

type UseJobAutocompleteReturn = {
  fetching: Ref<boolean>;
  titleOptions: Ref<AutocompleteOption[]>;
  roleGroupOptions: Ref<RoleGroupOption[]>;
  /** The trimmed text roleGroupOptions were found for, so a caller can ignore a late answer. */
  roleGroupTerm: Ref<string>;
  locationOptions: Ref<AutocompleteOption[]>;
  labelToIdMap: Ref<Record<string, string>>;
  fetchTitles: (val: string) => Promise<void>;
  fetchLocations: (val: string) => Promise<void>;
};

export const useJobAutocomplete = (
  country: Ref<string>,
  currentLocation: Ref<string>,
  currentTitle: Ref<string>
): UseJobAutocompleteReturn => {
  const fetching = ref(false);
  const titleOptions = ref<AutocompleteOption[]>([]);
  const roleGroupOptions = ref<RoleGroupOption[]>([]);
  const roleGroupTerm = ref('');
  const locationOptions = ref<AutocompleteOption[]>([]);
  const labelToIdMap = ref<Record<string, string>>({});

  let titleAbortController: AbortController | null = null;
  let locationAbortController: AbortController | null = null;

  const rememberIds = (ids: Record<string, string>): void => {
    if (Object.keys(labelToIdMap.value).length > 200) {
      labelToIdMap.value = {};
    }
    Object.assign(labelToIdMap.value, ids);
  };

  const fetchUKTitles = async (searchTerm: string): Promise<TitleResults> => {
    const { $algolia } = useNuxtApp();
    const index = ($algolia as SearchClient).initIndex('job_titles');
    const { hits } = await index.search<SalaryBenchmark>(searchTerm, {
      filters: `country:UK`,
      hitsPerPage: 100
    });

    const results = new Set<string>();
    const ids: Record<string, string> = {};
    // one row per SOC group, in relevance order (profile-matched-role design 4)
    const roleGroups = new Map<string, string>();
    hits.forEach((hit) => {
      const cleanGroup = hit.group ? hit.group.replace(/\s*\(.*\)$/, '') : '';
      const label = cleanGroup ? `${hit.title} (${cleanGroup})` : hit.title;
      if (hit.soc) {
        ids[label] = hit.soc;
      }
      const groupName = cleanGroup.trim();
      if (hit.soc && groupName && !roleGroups.has(hit.soc)) {
        roleGroups.set(hit.soc, groupName);
      }
      results.add(label);
    });

    return {
      options: Array.from(results).map((label) => ({ value: label, label })),
      ids,
      roleGroups: Array.from(roleGroups, ([code, name]) => ({
        id_code: code,
        group_name: name
      })).slice(0, ROLE_GROUP_SUGGESTIONS_MAX)
    };
  };

  const fetchUSATitles = async (searchTerm: string): Promise<TitleResults> => {
    const { $algolia } = useNuxtApp();
    const index = ($algolia as SearchClient).initIndex('regional_salary_benchmarks');
    let filters = `country:USA`;

    if (currentLocation.value && locationOptions.value.length > 0) {
      const locVal = currentLocation.value.toLowerCase().replace(/"/g, '\\"');
      filters += ` AND searchLocation:"${locVal}"`;
    }

    // the benchmarks hold one record per state and year, so a common job can fill every hit; the
    // job groups index (one record per occupation) tops the suggestions up, and is optional
    const [{ hits }, groupHits] = await Promise.all([
      index.search<SalaryBenchmark>(searchTerm, { filters, hitsPerPage: 20 }),
      ($algolia as SearchClient)
        .initIndex('usa_job_groups')
        .search<{ gov_id?: string; group_name?: string }>(searchTerm, {
          hitsPerPage: ROLE_GROUP_SUGGESTIONS_MAX
        })
        .then((result) => result.hits)
        .catch(() => [])
    ]);
    const results = new Set<string>();
    const ids: Record<string, string> = {};
    // a US hit is the occupation itself: its title is the group's name (openspec
    // us-accounts-profile), so it's a matched role suggestion as it stands
    const roleGroups = new Map<string, string>();

    hits.forEach((hit) => {
      const id = hit.id_code || hit.objectID;
      // hits rank newest data year first, so within one response keep the first id for a title
      if (id && !results.has(hit.title)) {
        ids[hit.title] = id;
      }
      if (hit.id_code && !roleGroups.has(hit.id_code)) {
        roleGroups.set(hit.id_code, hit.title);
      }
      results.add(hit.title);
    });
    groupHits.forEach((hit) => {
      if (hit.gov_id && hit.group_name && !roleGroups.has(hit.gov_id)) {
        roleGroups.set(hit.gov_id, hit.group_name);
      }
    });

    return {
      options: Array.from(results).map((title) => ({ value: title, label: title })),
      ids,
      roleGroups: Array.from(roleGroups, ([code, name]) => ({
        id_code: code,
        group_name: name
      })).slice(0, ROLE_GROUP_SUGGESTIONS_MAX)
    };
  };

  const fetchUKLocations = async (searchTerm: string): Promise<AutocompleteOption[]> => {
    const { $algolia } = useNuxtApp();
    const index = ($algolia as SearchClient).initIndex('regional_salary_benchmarks');
    const { facetHits } = await index.searchForFacetValues('location', searchTerm, {
      filters: `country:UK`,
      maxFacetHits: 20
    });
    return facetHits.map((h) => ({ value: h.value, label: h.value }));
  };

  const fetchUSALocations = async (searchTerm: string): Promise<AutocompleteOption[]> => {
    const { $algolia } = useNuxtApp();
    const index = ($algolia as SearchClient).initIndex('regional_salary_benchmarks');
    let filters = `country:USA`;

    if (currentTitle.value && titleOptions.value.length > 0) {
      const titleVal = currentTitle.value.toLowerCase().replace(/"/g, '\\"');
      filters += ` AND searchTitle:"${titleVal}"`;
    }

    const { facetHits } = await index.searchForFacetValues('location', searchTerm, {
      filters,
      maxFacetHits: 20
    });
    return facetHits.map((h) => ({ value: h.value, label: h.value }));
  };

  const fetchTitles = useDebounceFn(async (val: string) => {
    if (titleAbortController) {
      titleAbortController.abort();
    }

    if (!val || val.length < 2) {
      titleOptions.value = [];
      roleGroupOptions.value = [];
      roleGroupTerm.value = '';
      return;
    }

    titleAbortController = new AbortController();
    const signal = titleAbortController.signal;

    const term = val.trim();
    // Cache key must include country and contextual location filter to prevent stale bleed
    const locKey = locationOptions.value.length > 0 ? currentLocation.value : '';
    const cacheKey = `${country.value}:${term}:${locKey}`;

    const hit = titleCache.get(cacheKey);
    if (hit) {
      rememberIds(hit.ids);
      titleOptions.value = hit.options;
      roleGroupOptions.value = hit.roleGroups;
      roleGroupTerm.value = term;
      return;
    }

    fetching.value = true;
    try {
      const results =
        country.value === 'UK' ? await fetchUKTitles(term) : await fetchUSATitles(term);
      if (signal.aborted) {
        return;
      }

      rememberIds(results.ids);
      titleOptions.value = results.options;
      roleGroupOptions.value = results.roleGroups;
      roleGroupTerm.value = term;
      if (titleCache.size > 200) {
        titleCache.clear();
      }
      titleCache.set(cacheKey, results);
    } catch (err: unknown) {
      if (!(err instanceof Error) || err.name !== 'AbortError') {
        // Silent fail for autocomplete
      }
    } finally {
      if (!signal.aborted) {
        fetching.value = false;
      }
    }
  }, 500);

  const fetchLocations = useDebounceFn(async (val: string) => {
    if (locationAbortController) {
      locationAbortController.abort();
    }

    if (!val || val.length < 2) {
      locationOptions.value = [];
      return;
    }

    locationAbortController = new AbortController();
    const signal = locationAbortController.signal;

    const term = val.trim();
    // Cache key must include country and contextual title filter to prevent stale bleed
    const titleKey = titleOptions.value.length > 0 ? currentTitle.value : '';
    const cacheKey = `${country.value}:${term}:${titleKey}`;

    if (locationCache.has(cacheKey)) {
      locationOptions.value = locationCache.get(cacheKey)!;
      return;
    }

    fetching.value = true;
    try {
      const results =
        country.value === 'UK' ? await fetchUKLocations(term) : await fetchUSALocations(term);
      if (signal.aborted) {
        return;
      }

      locationOptions.value = results;
      if (locationCache.size > 200) {
        locationCache.clear();
      }
      locationCache.set(cacheKey, locationOptions.value);
    } catch (err: unknown) {
      if (!(err instanceof Error) || err.name !== 'AbortError') {
        // Silent fail for autocomplete
      }
    } finally {
      if (!signal.aborted) {
        fetching.value = false;
      }
    }
  }, 500);

  return {
    fetching,
    titleOptions,
    roleGroupOptions,
    roleGroupTerm,
    locationOptions,
    labelToIdMap,
    fetchTitles,
    fetchLocations
  };
};
