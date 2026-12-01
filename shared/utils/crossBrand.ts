// Links from amiunderpaid to BenchmarkMyRole (openspec amiunderpaid-seo-funnel, cross-brand-cta
// spec). Absolute, since BenchmarkMyRole is another domain, and tagged so GA can tell the
// placements apart.
export const BENCHMARKMYROLE_ORIGIN = 'https://www.benchmarkmyrole.com';

/** Where on amiunderpaid a link sits: the `utm_medium`. Never a /salary or /jobs result page. */
export type CtaPlacement =
  'nav' | 'nav-mobile' | 'footer' | 'data-sources' | 'mca-score' | 'explorer';

/** `https://www.benchmarkmyrole.com<path>?utm_source=amiunderpaid&utm_medium=<placement>`. */
export const benchmarkMyRoleUrl = (placement: CtaPlacement, path = '/'): string => {
  const url = new URL(path, BENCHMARKMYROLE_ORIGIN);
  url.searchParams.set('utm_source', 'amiunderpaid');
  url.searchParams.set('utm_medium', placement);
  return url.toString();
};
