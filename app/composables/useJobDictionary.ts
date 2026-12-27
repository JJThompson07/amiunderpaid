import type { SearchClient } from 'algoliasearch';
import { levenshteinDistance } from '~/helpers/utility';

type JobGroupHit = {
  objectID: string;
  gov_id: string;
  group_name: string;
  titles?: string[];
};

type MasterMatch = {
  id_code: string;
  group_name: string;
};

/** A SOC unit group someone can pick as their matched role (profile-matched-role). */
export type RoleGroupOption = { id_code: string; group_name: string };

type JobTitleHit = { soc?: string; group?: string };

/** The profile's "Change" list shows at most this many closest groups. */
export const ROLE_GROUP_LIST_MAX = 8;

// 1. Define your excellent string literal types
export type UseJobDictionaryType = 'exact' | 'ambiguous' | 'unmapped' | 'error';

// 2. Define the STRICT shape for each specific outcome
export type JobMatchExact = {
  type: 'exact';
  id: string; // Guaranteed to be a string
  group_name: string; // Guaranteed to exist (no '?')
};

export type JobMatchAmbiguous = {
  type: 'ambiguous';
  id: null;
  options: { id_code: string; group_name: string }[]; // Guaranteed to exist
};

export type JobMatchUnmapped = {
  type: 'unmapped';
  id: null;
};

export type JobMatchError = {
  type: 'error';
  id: null;
  message: string; // You can pass an error message back to the UI!
};

// 3. Create the Union using your types
export type JobDictionaryResult =
  JobMatchExact | JobMatchAmbiguous | JobMatchUnmapped | JobMatchError;

/** Which country's job groups to search. */
export type JobCountry = 'UK' | 'USA';

/**
 * Each function takes the country to search (openspec us-accounts-profile): the profile matches a
 * title where the user works, and across countries where they live too, whichever site it's on.
 * Without one, the site's country (`useRegion()`) is searched, as the salary search does.
 */
export const useJobDictionary = (): {
  resolveJobId: (searchTerm: string, country?: JobCountry) => Promise<JobDictionaryResult>;
  searchJobGroups: (query: string, country?: JobCountry) => Promise<RoleGroupOption[]>;
  suggestRoleGroups: (searchTerm: string, country?: JobCountry) => Promise<RoleGroupOption[]>;
} => {
  const { currentCountry } = useRegion();
  const countryOr = (country?: JobCountry): string => country ?? currentCountry.value;

  const resolveJobId = async (
    searchTerm: string,
    searchCountry?: JobCountry
  ): Promise<JobDictionaryResult> => {
    const country = countryOr(searchCountry);
    const cleanTitle = searchTerm.toLowerCase().trim();

    try {
      // --- STEP 1: Check Firestore (Exact Match) ---
      const { matches } = await $fetch<{ matches: MasterMatch[] }>('/api/engine/match-title', {
        query: { title: cleanTitle, country }
      });

      if (matches?.length === 1 && matches[0]) {
        return {
          type: 'exact' as const,
          id: matches[0].id_code,
          group_name: matches[0].group_name
        };
      }

      if (matches && matches.length > 1) {
        return {
          type: 'ambiguous' as const,
          id: null,
          options: matches.map((m) => ({ id_code: m.id_code, group_name: m.group_name }))
        };
      }

      // --- STEP 2: Fallback to Algolia (Fuzzy Match) ---
      // Implemented EXACTLY like your useJobAutocomplete.ts
      const { $algolia } = useNuxtApp();
      const indexName = country === 'USA' ? 'usa_job_groups' : 'uk_job_groups';
      const index = ($algolia as SearchClient).initIndex(indexName);

      const { hits } = await index.search<JobGroupHit>(cleanTitle, {
        removeWordsIfNoResults: 'allOptional',
        hitsPerPage: 5
      });

      if (hits.length > 0 && hits[0]) {
        const topHit = hits[0];
        const query = cleanTitle.toLowerCase().trim();
        const normalize = (s: string): string => s.toLowerCase().replace(/[^a-z0-9]/g, '');
        const normQuery = normalize(query);

        // 1. Did they exactly type the official Group Name?
        const isExactGroup =
          topHit.group_name.toLowerCase() === query || normalize(topHit.group_name) === normQuery;

        // 2. Did they exactly type one of your mapped Synonyms?
        const isExactSynonym = topHit.titles?.some(
          (title) => title.toLowerCase() === query || normalize(title) === normQuery
        );

        // 3. Is it a very close typo/spelling match? (Levenshtein distance <= 2)
        // We only want to apply this if the query is reasonably long to avoid matching short acronyms incorrectly
        let isCloseFuzzyMatch = false;
        if (normQuery.length >= 5) {
          const groupDist = levenshteinDistance(normQuery, normalize(topHit.group_name));
          isCloseFuzzyMatch = groupDist <= 2;

          if (!isCloseFuzzyMatch && topHit.titles) {
            isCloseFuzzyMatch = topHit.titles.some(
              (title) => levenshteinDistance(normQuery, normalize(title)) <= 2
            );
          }
        }

        // If YES to any, bypass the modal entirely and route them instantly!
        if (isExactGroup || isExactSynonym || isCloseFuzzyMatch) {
          return {
            type: 'exact' as const,
            id: topHit.gov_id,
            group_name: topHit.group_name
          };
        }

        // If NO, it means Algolia found a partial/fuzzy match (e.g. they typed "React Web Expert"
        // and Algolia matched it to the "React Developer" chunk).
        // ONLY THEN do we trigger the Ambiguity Modal to double-check!
        return {
          type: 'ambiguous' as const,
          id: null,
          options: hits.map((hit) => ({
            id_code: hit.gov_id,
            group_name: hit.group_name
          }))
        };
      }

      // Fallback if 0 hits
      return { type: 'unmapped' as const, id: null };
    } catch {
      return {
        type: 'error' as const,
        id: null,
        message: 'An error occurred while resolving the job ID.'
      };
    }
  };

  const groupsIndex = (country: string): ReturnType<SearchClient['initIndex']> => {
    const { $algolia } = useNuxtApp();
    const indexName = country === 'USA' ? 'usa_job_groups' : 'uk_job_groups';
    return ($algolia as SearchClient).initIndex(indexName);
  };

  const searchGroups = async (
    query: string,
    hitsPerPage: number,
    country: string
  ): Promise<RoleGroupOption[]> => {
    const { hits } = await groupsIndex(country).search<JobGroupHit>(query, {
      removeWordsIfNoResults: 'allOptional',
      hitsPerPage
    });
    // the groups index names the code gov_id, as resolveJobId reads it
    return hits.map((hit) => ({ id_code: hit.gov_id, group_name: hit.group_name }));
  };

  /** Any SOC group by name, for the "Change" list's search box (the query Modal/Ambiguity runs). */
  const searchJobGroups = async (
    query: string,
    country?: JobCountry
  ): Promise<RoleGroupOption[]> => {
    const term = query.trim();
    if (term.length < 2) {
      return [];
    }
    try {
      return await searchGroups(term, 10, countryOr(country));
    } catch {
      return [];
    }
  };

  // async, so even a synchronous throw from the client lands in allSettled as one failed source
  const searchTitleGroups = async (term: string, country: string): Promise<RoleGroupOption[]> => {
    if (country !== 'UK') {
      return [];
    }
    const { hits } = await (useNuxtApp().$algolia as SearchClient)
      .initIndex('job_titles')
      .search<JobTitleHit>(term, { filters: 'country:UK', hitsPerPage: 20 });
    return hits.flatMap((hit) => {
      const groupName = hit.group?.replace(/\s*\(.*\)$/, '').trim();
      return hit.soc && groupName ? [{ id_code: hit.soc, group_name: groupName }] : [];
    });
  };

  /**
   * The closest groups for a typed title, for the "Change" list: exact synonym matches first, then
   * the groups behind matching job titles, then fuzzy group-name matches. Each source can fail on
   * its own (a 429, or Algolia down) without emptying the list.
   */
  const suggestRoleGroups = async (
    searchTerm: string,
    searchCountry?: JobCountry
  ): Promise<RoleGroupOption[]> => {
    const term = searchTerm.trim();
    if (term.length < 2) {
      return [];
    }
    const country = countryOr(searchCountry);
    const [exact, titles, groups] = await Promise.allSettled([
      $fetch<{ matches: MasterMatch[] }>('/api/engine/match-title', {
        query: { title: term.toLowerCase(), country }
      }).then(({ matches }) =>
        (matches ?? []).map((m) => ({ id_code: m.id_code, group_name: m.group_name }))
      ),
      searchTitleGroups(term, country),
      searchGroups(term, ROLE_GROUP_LIST_MAX, country)
    ]);
    const seen = new Map<string, RoleGroupOption>();
    for (const result of [exact, titles, groups]) {
      for (const option of result.status === 'fulfilled' ? result.value : []) {
        if (option.id_code && !seen.has(option.id_code)) {
          seen.set(option.id_code, option);
        }
      }
    }
    return [...seen.values()].slice(0, ROLE_GROUP_LIST_MAX);
  };

  return { resolveJobId, searchJobGroups, suggestRoleGroups };
};
