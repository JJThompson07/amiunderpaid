// GET /api/engine/benchmark: the benchmark engine for amiunderpaid pages (openspec
// server-side-mca-engine, design D5). Not cached itself: baselines are cached in memory, live data
// in Firestore, and the calling page at the edge.
import { computeBenchmark } from '../../utils/engine/computeBenchmark';
import { requireSiteRequest } from '../../utils/siteRequest';
import type { EngineCountry } from '../../utils/engine/types';

const COUNTRIES: Record<string, EngineCountry> = { UK: 'UK', USA: 'USA' };

const optionalString = (value: unknown): string | null => {
  const text = typeof value === 'string' ? value.trim() : '';
  return text || null;
};

// A salary is only meaningful as a positive, finite number; anything else means "no salary"
const parseSalary = (value: unknown): number | null => {
  const salary = Number(value);
  return Number.isFinite(salary) && salary > 0 ? salary : null;
};

export default defineEventHandler(async (event) => {
  // the website's own endpoint: the paid API serves the benchmark to everyone else
  requireSiteRequest(event);
  const query = getQuery(event);
  const country = COUNTRIES[String(query.country ?? '').toUpperCase()];
  const title = optionalString(query.title);
  const soc = optionalString(query.soc);

  // Opaque on purpose (CODE_STANDARDS §9.3): no provider, index or collection names
  if (!country || (!title && !soc)) {
    throw createError({ statusCode: 400, statusMessage: 'Invalid benchmark request.' });
  }

  // Dev/e2e-only provider override, gated exactly as the salary handler gates it (§9.5)
  const isDevOrE2e = import.meta.dev || process.env.E2E === 'true';

  try {
    return await computeBenchmark(event, {
      country,
      title,
      soc,
      location: optionalString(query.location),
      salary: parseSalary(query.salary),
      jobType: optionalString(query.schedule),
      contractType: optionalString(query.contract),
      category: optionalString(query.category),
      devProvider: isDevOrE2e ? optionalString(query.devProvider) : null,
      // path-only living-costs figures for the results page (openspec amiunderpaid-seo-funnel)
      includeEconomics: true
    });
  } catch (error) {
    // Our own errors (e.g. the 500 for bad server credentials) are already opaque
    if (isError(error)) {
      throw error;
    }
    throw createError({ statusCode: 500, statusMessage: 'Benchmark temporarily unavailable.' });
  }
});
