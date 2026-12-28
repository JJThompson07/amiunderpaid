/**
 * Shared market data types used across both client (useJobs composable)
 * and server (market-data API endpoints, reed.ts utility).
 *
 * Keeping these in shared/utils ensures the client and server never drift
 * out of sync on what the API contract looks like.
 */

import type { SalaryPercentiles } from './math';

export type MarketDataProvider = 'reed' | 'jooble';

/** Where each live provider's listings link back to, and the i18n key for its "By …" credit. */
export const PROVIDER_ATTRIBUTION: Readonly<
  Record<MarketDataProvider, { href: string; labelKey: string }>
> = {
  reed: { href: 'https://www.reed.co.uk', labelKey: 'sections.jobs.by-reed' },
  jooble: { href: 'https://jooble.org', labelKey: 'sections.jobs.by-jooble' }
};

export type JobLocation = {
  display_name: string;
  area: string[];
};

export type JobCategory = {
  label: string;
  tag: string;
};

export type JobCompany = {
  display_name: string;
};

/** A single job listing in the unified schema (normalised from Reed or Jooble). */
/** How often an advert's pay is quoted (openspec us-job-comparisons): Jooble's free-text salary. */
export type SalaryPeriod = 'year' | 'month' | 'week' | 'hour';

export type JobListing = {
  id: number;
  title: string;
  description: string;
  location: JobLocation;
  salary_min: number;
  salary_max: number;
  raw_salary?: string;
  category: JobCategory;
  company: JobCompany;
  contract_type: string;
  contract_time: string;
  redirect_url: string;
  provider?: MarketDataProvider;
  /**
   * When the advert was posted or last updated, as an ISO date (`YYYY-MM-DD`). Drives only the
   * signed-in Newest sort (openspec jobs-and-salary-pages, design 4); cached listings written before
   * it existed don't have it.
   */
  posted_at?: string;
  /**
   * How the advert quoted its pay before it was turned into a yearly figure (Jooble only; openspec
   * us-job-comparisons). An hourly advert's card says so. Cached listings written before it existed
   * don't have it.
   */
  salary_period?: SalaryPeriod;
};

/** Response shape for the /api/market-data/jobs endpoint. */
export type JobSearchResponse = {
  mean: number;
  count: number;
  results: JobListing[];
  /** Tier 2 (anchor phrase / broader keyword) matches, deduplicated against `results`. */
  similarResults?: JobListing[];
  provider: MarketDataProvider;
  histogram?: Record<number, number>;
  /** p10–p90 of the trimmed salaries behind `mean`; null below 5 salaries or on a legacy cache doc. */
  percentiles?: SalaryPercentiles | null;
  /** How many trimmed salaries `mean`, `histogram` and `percentiles` come from. */
  sampleSize?: number | null;
  /** True when served from an expired cache entry because the provider quota was low. */
  stale?: boolean;
};

/** Response shape for the /api/market-data/salary endpoint. */
export type SalaryDistributionResponse = {
  histogram: Record<number, number>;
  /** Mean annual salary of the listings behind the histogram; the engine's live percentile needs it. */
  mean?: number;
  /** Number of listings behind the histogram. */
  count?: number;
  provider: MarketDataProvider;
  percentiles?: SalaryPercentiles | null;
  sampleSize?: number | null;
  stale?: boolean;
};

/** A single job category entry returned by the categories endpoint. */
export type JobCategoryEntry = {
  label: string;
  tag: string;
};

/** A single month's average salary data point, as stored/returned for industry trends. */
export type HistoryPoint = {
  month: string;
  average: number;
};

/** One industry's historical trend data, as returned by /api/market-data/industry-trends. */
export type IndustryTrendEntry = {
  categoryTag: string;
  label: string;
  history: HistoryPoint[];
  /**
   * Count of distinct market_jobs_cache search variants for this category --
   * a real-user-driven proxy for lookup popularity, used to pick the default
   * set of industries shown on load. See countCategoryLookups() for what
   * this does and doesn't measure.
   */
  lookupCount: number;
};

/** Response shape for the /api/market-data/industry-trends endpoint. */
export type IndustryTrendsResponse = {
  country: 'gb' | 'us';
  industries: IndustryTrendEntry[];
};
