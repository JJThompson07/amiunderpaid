import type { Ref } from 'vue';

export type SalaryBenchmark = {
  title: string;
  location?: string;
  country?: string;
  salary?: number;
  avg_salary?: number;
  salary_10_pt?: number;
  salary_25_pt?: number;
  salary_75_pt?: number;
  salary_90_pt?: number;
  id_code?: string;
  year?: number;
  soc?: string; // Added for UK job_titles dictionary
  group?: string; // Added for UK job_titles dictionary
};

export type ResolvedJobIdentity = {
  title: string;
  id_code?: string; // The master ID we ultimately pass to the data engines
  soc?: string; // UK-specific dictionary ID
  group?: string; // UK-specific job category (e.g., "Software Engineering")
  objectID?: string; // Default Algolia ID
};

/**
 * The resolved role identity for the current results page ("who" the search matched). Filled by
 * useLocationEngine from the server benchmark engine's resolution (openspec
 * server-side-mca-engine); role resolution itself now runs server-side.
 */
export const useMarketData = (): {
  resolving: Ref<boolean>;
  matchedTitle: Ref<string>;
  matchedIdCode: Ref<string | undefined>;
  ambiguousMatches: Ref<SalaryBenchmark[]>;
  isGenericFallback: Ref<boolean>;
} => {
  // Global loading state for the resolution phase
  const resolving = useState<boolean>('market_resolving', () => false);

  const matchedTitle = useState<string>('market_matched_title', () => '');
  const matchedIdCode = useState<string | undefined>('market_matched_id_code', () => undefined);
  // The matched group first, then the other groups the title also matched
  const ambiguousMatches = useState<SalaryBenchmark[]>('market_ambiguous_matches', () => []);
  const isGenericFallback = useState<boolean>('market_generic_fallback', () => false);

  return {
    resolving,
    matchedTitle,
    matchedIdCode,
    ambiguousMatches,
    isGenericFallback
  };
};
