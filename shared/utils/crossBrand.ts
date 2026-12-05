// Links from amiunderpaid to BenchmarkMyRole (openspec amiunderpaid-seo-funnel, cross-brand-cta
// spec). Absolute, since BenchmarkMyRole is another domain, and tagged so GA can tell the
// placements apart. Under `pnpm dev` they point at the local hosts (DEV_HOSTS) instead, so a
// click stays in the local app and its emulator data. Callers pass `import.meta.dev`, which a
// production build replaces with `false`, so cached pages always render the production links.
import { DEV_HOSTS, PRODUCTION_HOSTS } from './hostRouting';

export const BENCHMARKMYROLE_ORIGIN = `${PRODUCTION_HOSTS.scheme}://${PRODUCTION_HOSTS.bmr}`;

/** Where on amiunderpaid a link sits: the `utm_medium`. Never a /salary or /jobs result page. */
export type CtaPlacement =
  'nav' | 'nav-mobile' | 'footer' | 'data-sources' | 'mca-score' | 'explorer';

/** The BenchmarkMyRole site (`bmr`) or API (`api`) origin, local under `pnpm dev`. */
export const benchmarkMyRoleOrigin = (isDev: boolean, site: 'bmr' | 'api' = 'bmr'): string => {
  const hosts = isDev ? DEV_HOSTS : PRODUCTION_HOSTS;
  return `${hosts.scheme}://${hosts[site]}`;
};

/** `https://www.benchmarkmyrole.com<path>?utm_source=amiunderpaid&utm_medium=<placement>`. */
export const benchmarkMyRoleUrl = (
  placement: CtaPlacement,
  path: string,
  isDev: boolean
): string => {
  const url = new URL(path, benchmarkMyRoleOrigin(isDev));
  url.searchParams.set('utm_source', 'amiunderpaid');
  url.searchParams.set('utm_medium', placement);
  return url.toString();
};
