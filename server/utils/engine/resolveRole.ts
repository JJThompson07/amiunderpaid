// Role resolution for the benchmark engine (openspec server-side-mca-engine, design D2).
// Cascade, cheapest first: supplied SOC → exact synonym → fuzzy search → generic fallback.
// Each tier's failure (Firestore or Algolia) falls through to the next one rather than failing
// the request.
import algoliasearch, { type SearchClient } from 'algoliasearch';
import { useAdminFirestore } from '../firebase';
import {
  type EngineCountry,
  MAX_ALTERNATIVES,
  RESOLUTION_CONFIDENCE,
  type ResolveRoleInput,
  type RoleAlternative,
  type RoleMatch,
  type RoleResolution
} from './types';
import { compareSynonymGroups } from '~~/shared/utils/socEmployment';
import { resolveIndustryFromSoc } from '~~/shared/utils/socIndustryMap';

export const GENERIC_TITLE = 'Professional (Generic)';

export type SynonymMatch = { id_code: string; group_name: string };

// Algolia `job_titles` (UK) and `salary_benchmarks` hits, as far as resolution reads them
type JobTitleHit = { soc?: string; title?: string; group?: string };
type BenchmarkHit = { id_code?: string; title?: string };

const groupsCollection = (country: EngineCountry): string =>
  country === 'USA' ? 'usa_job_groups' : 'uk_job_groups';

// Never log a raw error object: some clients put request details in it (CODE_STANDARDS §9.6)
const logTierFailure = (tier: string, error: unknown): void => {
  // eslint-disable-next-line no-console -- a failed tier is recoverable but should stay visible in server logs
  console.warn(
    `[engine] role resolution ${tier} tier failed:`,
    error instanceof Error ? error.message : 'unknown error'
  );
};

/**
 * Occupation groups whose `titles` synonyms contain this exact (lowercased) title, best first
 * (openspec rank-synonym-ties-by-employment): a group named after the title, then the most
 * employed, so a title the coding index lists under several groups no longer resolves to the
 * lowest code. Throws on Firestore errors.
 */
export const findSynonymMatches = async (
  country: EngineCountry,
  title: string
): Promise<SynonymMatch[]> => {
  const searchTitle = title.toLowerCase().trim();
  if (!searchTitle) {
    return [];
  }

  const snapshot = await useAdminFirestore()
    .collection(groupsCollection(country))
    .where('titles', 'array-contains', searchTitle)
    .get();

  const order = compareSynonymGroups(country, searchTitle);
  return snapshot.docs
    .map((doc) => ({
      id_code: doc.id,
      group_name: doc.data().group_name
    }))
    .sort((a, b) =>
      order(
        { code: a.id_code, name: a.group_name ?? '' },
        { code: b.id_code, name: b.group_name ?? '' }
      )
    );
};

let searchClient: SearchClient | null = null;

// Search-only key from private runtime config: the engine never needs write access (design D2)
const getSearchClient = (): SearchClient => {
  if (!searchClient) {
    const config = useRuntimeConfig();
    if (!config.algoliaApplicationId || !config.algoliaSearchApiKey) {
      throw new Error('search credentials are not configured');
    }
    searchClient = algoliasearch(config.algoliaApplicationId, config.algoliaSearchApiKey);
  }
  return searchClient;
};

/** Test hook: forget the memoised search client. */
export const resetSearchClient = (): void => {
  searchClient = null;
};

const generic = (): RoleMatch => ({
  soc: null,
  title: GENERIC_TITLE,
  method: 'generic',
  confidence: RESOLUTION_CONFIDENCE.generic,
  alternatives: []
});

// Ported from useMarketData.resolveUkIdentity: job_titles dictionary first (with "Title (Group)"
// parsing), then a direct salary_benchmarks search
const fuzzyUk = async (title: string): Promise<RoleMatch | null> => {
  let searchTitle = title.replace(/-/g, ' ');
  let targetGroup = '';
  const groupMatch = searchTitle.match(/^(.*?)\s*\((.*?)\)$/);
  if (groupMatch) {
    searchTitle = groupMatch[1] || '';
    targetGroup = groupMatch[2] || '';
  }

  const client = getSearchClient();
  const sanitizedQuery = searchTitle
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  // an empty query matches Algolia's top records: nothing to search for means no match
  if (!sanitizedQuery) {
    return null;
  }

  const { hits } = await client
    .initIndex('job_titles')
    .search<JobTitleHit>(sanitizedQuery, { filters: 'country:UK', hitsPerPage: 10 });

  const groupHit = targetGroup
    ? hits.find((hit) => hit.group?.toLowerCase() === targetGroup.toLowerCase())
    : undefined;
  const best = groupHit ?? hits[0];

  if (best?.soc) {
    // The other occupation groups the title also matched: the ambiguity modal's choices
    const alternatives: RoleAlternative[] = [];
    const seen = new Set([best.soc]);
    for (const hit of hits) {
      if (hit.soc && !seen.has(hit.soc) && alternatives.length < MAX_ALTERNATIVES) {
        seen.add(hit.soc);
        alternatives.push({
          soc: hit.soc,
          title: hit.title || hit.group || '',
          group: hit.group ?? null
        });
      }
    }

    return {
      soc: best.soc,
      title: best.group || best.title || searchTitle,
      method: 'fuzzy',
      confidence: groupHit ? RESOLUTION_CONFIDENCE.fuzzyGroupMatch : RESOLUTION_CONFIDENCE.fuzzy,
      alternatives
    };
  }

  // The dictionary had nothing: search the benchmark records themselves
  const { hits: benchmarkHits } = await client
    .initIndex('salary_benchmarks')
    .search<BenchmarkHit>(searchTitle, { filters: 'country:UK', hitsPerPage: 1 });
  const [benchmark] = benchmarkHits;

  return benchmark?.id_code
    ? {
        soc: benchmark.id_code,
        title: benchmark.title || searchTitle,
        method: 'fuzzy',
        confidence: RESOLUTION_CONFIDENCE.fuzzy,
        alternatives: []
      }
    : null;
};

// Ported from useMarketData.resolveUsaIdentity: the USA has no job_titles dictionary, so search
// the benchmark records directly
const fuzzyUsa = async (title: string): Promise<RoleMatch | null> => {
  const searchTitle = title.replace(/-/g, ' ');
  // as for the UK: punctuation alone would match Algolia's top records
  if (!/[a-z0-9]/i.test(searchTitle)) {
    return null;
  }
  const { hits } = await getSearchClient()
    .initIndex('salary_benchmarks')
    .search<BenchmarkHit>(searchTitle, {
      filters: 'country:USA',
      queryLanguages: ['en'],
      removeWordsIfNoResults: 'allOptional',
      hitsPerPage: 1
    });
  const [benchmark] = hits;

  return benchmark?.id_code
    ? {
        soc: benchmark.id_code,
        title: benchmark.title || searchTitle,
        method: 'fuzzy',
        confidence: RESOLUTION_CONFIDENCE.fuzzy,
        alternatives: []
      }
    : null;
};

const matchRole = async ({ country, title, soc }: ResolveRoleInput): Promise<RoleMatch> => {
  const code = soc ? String(soc).trim() : '';

  // 1. A supplied code that exists in the country's job groups
  if (code) {
    try {
      const doc = await useAdminFirestore().collection(groupsCollection(country)).doc(code).get();
      if (doc.exists) {
        return {
          soc: code,
          title: doc.data()?.group_name || title?.trim() || code,
          method: 'soc',
          confidence: RESOLUTION_CONFIDENCE.soc,
          alternatives: []
        };
      }
    } catch (error) {
      logTierFailure('soc', error);
    }
  }

  const cleanTitle = title?.trim() ?? '';
  if (!cleanTitle) {
    return generic();
  }

  // 2. Exact synonym
  try {
    const [best, ...others] = await findSynonymMatches(country, cleanTitle);
    if (best) {
      return {
        soc: best.id_code,
        title: best.group_name,
        method: 'synonym',
        confidence: RESOLUTION_CONFIDENCE.synonym,
        alternatives: others.slice(0, MAX_ALTERNATIVES).map((match) => ({
          soc: match.id_code,
          title: match.group_name,
          group: match.group_name
        }))
      };
    }
  } catch (error) {
    logTierFailure('synonym', error);
  }

  // 3. Fuzzy search
  try {
    const fuzzy = country === 'USA' ? await fuzzyUsa(cleanTitle) : await fuzzyUk(cleanTitle);
    if (fuzzy) {
      return fuzzy;
    }
  } catch (error) {
    logTierFailure('fuzzy', error);
  }

  // 4. Generic fallback
  return generic();
};

/**
 * Resolve a role to an occupation code (design D2) and its industry (remove-adzuna D4). Never
 * throws: a failing tier falls through.
 */
export const resolveRole = async (input: ResolveRoleInput): Promise<RoleResolution> => {
  const match = await matchRole(input);
  return {
    ...match,
    industry: resolveIndustryFromSoc(input.country === 'USA' ? 'us' : 'gb', match.soc)
  };
};

export type RoleCandidate = {
  soc: string;
  title: string;
  group: string | null;
  method: Exclude<RoleResolution['method'], 'generic'>;
  confidence: number;
};

export const MAX_ROLE_CANDIDATES = 10;

/**
 * Ranked UK occupation candidates for a free-text query, for the public API's role search
 * (openspec api-keys-metering-billing): an exact code, then exact synonyms, then fuzzy title
 * matches, one entry per code. A failed tier is skipped; if every tier fails the error is thrown.
 */
export const searchRoles = async (query: string): Promise<RoleCandidate[]> => {
  const q = query.trim();
  const candidates: RoleCandidate[] = [];
  const seen = new Set<string>();
  const add = (candidate: RoleCandidate): void => {
    if (!seen.has(candidate.soc) && candidates.length < MAX_ROLE_CANDIDATES) {
      seen.add(candidate.soc);
      candidates.push(candidate);
    }
  };
  const failures: unknown[] = [];
  let tiers = 0;

  if (/^\d{4}$/.test(q)) {
    tiers++;
    try {
      const doc = await useAdminFirestore().collection(groupsCollection('UK')).doc(q).get();
      if (doc.exists) {
        const group = doc.data()?.group_name ?? null;
        add({
          soc: q,
          title: group ?? q,
          group,
          method: 'soc',
          confidence: RESOLUTION_CONFIDENCE.soc
        });
      }
    } catch (error) {
      logTierFailure('soc', error);
      failures.push(error);
    }
  }

  tiers++;
  try {
    for (const match of await findSynonymMatches('UK', q)) {
      add({
        soc: match.id_code,
        title: match.group_name,
        group: match.group_name,
        method: 'synonym',
        confidence: RESOLUTION_CONFIDENCE.synonym
      });
    }
  } catch (error) {
    logTierFailure('synonym', error);
    failures.push(error);
  }

  const sanitized = q
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (sanitized) {
    tiers++;
    try {
      const { hits } = await getSearchClient()
        .initIndex('job_titles')
        .search<JobTitleHit>(sanitized, { filters: 'country:UK', hitsPerPage: 20 });
      for (const hit of hits) {
        if (hit.soc) {
          add({
            soc: hit.soc,
            title: hit.title || hit.group || hit.soc,
            group: hit.group ?? null,
            method: 'fuzzy',
            confidence: RESOLUTION_CONFIDENCE.fuzzy
          });
        }
      }
    } catch (error) {
      logTierFailure('fuzzy', error);
      failures.push(error);
    }
  }

  if (failures.length === tiers) {
    throw failures[0];
  }
  return candidates;
};
