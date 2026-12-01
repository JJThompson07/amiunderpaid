// server/routes/sitemap.xml.ts
import { defineEventHandler, getRequestURL, setHeader } from 'h3';
import type { Query, QueryDocumentSnapshot } from 'firebase-admin/firestore';
import { isDeveloperHost } from '../../shared/utils/hostRouting';
import { getIndustriesForCountry } from '../../shared/utils/industries';
import { useAdminFirestore } from '../utils/firebase';

// Narrow shape of a `jobs` document as selected below (title/country/location only).
type SitemapJobFields = {
  title: string;
  country?: string;
  location?: string;
};

// Narrow shape of an `industry_trends` document as selected below.
type SitemapIndustryTrendFields = {
  categoryTag: string;
  country?: string;
};

const buildSitemap = (origin: string, routes: string[]): string => {
  const today = new Date().toISOString().split('T')[0];
  return `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
  ${routes
    .map((route) => {
      return `  <url>
    <loc>${origin}${route}</loc>
    <lastmod>${today}</lastmod>
    <changefreq>weekly</changefreq>
    <priority>${route === '/' ? '1.0' : route === '/frequently-asked-questions' ? '0.8' : '0.7'}</priority>
  </url>`;
    })
    .join('\n')}
</urlset>`;
};

const DEVELOPER_SITEMAP_PATHS = ['/', '/docs', '/pricing'];

export default defineEventHandler(async (event): Promise<string> => {
  const url = getRequestURL(event);
  const origin = url.origin;

  // Delegate the 24h cache to Vercel's Host-aware Edge Cache instead of a Nitro
  // routeRule: Vercel's Edge Network keys by the full request URL (Host + Path),
  // so each of the three production domains gets its own independent cache entry
  // rather than sharing one path-only cache that could leak another domain's
  // resolved origin into this one.
  setHeader(event, 'Cache-Control', 's-maxage=86400, stale-while-revalidate');

  setHeader(event, 'Content-Type', 'application/xml');

  // benchmarkmyrole is the developer site: its public pages are the landing, the docs and pricing
  // (the playground, dashboard and auth pages need an account, so they aren't listed)
  if (isDeveloperHost(url.host, import.meta.dev)) {
    return buildSitemap(origin, DEVELOPER_SITEMAP_PATHS);
  }

  const db = useAdminFirestore();
  const isAmIUnderpaidUS = origin.includes('amiunderpaid.com');
  const isAmIUnderpaidUK = origin.includes('amiunderpaid.co.uk');

  const slugify = (text: string): string =>
    text
      .toString()
      .toLowerCase()
      .trim()
      .replace(/[/\\]/g, '-') // Replace slashes with hyphens (e.g., ui/ux -> ui-ux)
      .replace(/\s+/g, '-') // Replace spaces with -
      .replace(/[^\w-]+/g, '') // Remove all non-word chars
      .replace(/--+/g, '-'); // Replace multiple - with single -

  // 1. Define Static Routes
  const staticRoutes = [
    '/',
    '/jobs',
    '/privacy-policy',
    '/how-it-works',
    '/data-sources',
    '/about',
    '/frequently-asked-questions',
    '/mca-score',
    '/insights/industry-trends',
    // UK-only data: amiunderpaid.com 301s /explorer to .co.uk, so only the UK sitemap lists it
    ...(isAmIUnderpaidUK ? ['/explorer'] : [])
  ];

  // 2. Fetch Dynamic Salary Data
  // We'll fetch titles and countries to build the /salary/[title]/[country] URLs
  let query: Query<SitemapJobFields> = db
    .collection('jobs')
    .select('title', 'country', 'location') as Query<SitemapJobFields>;

  if (isAmIUnderpaidUS) {
    query = query.where('country', '==', 'USA');
  } else if (isAmIUnderpaidUK) {
    query = query.where('country', '==', 'UK');
  }

  const jobsSnapshot = await query.limit(5000).get();

  const dynamicRoutes = jobsSnapshot.docs.map((doc: QueryDocumentSnapshot<SitemapJobFields>) => {
    const data = doc.data();
    const country = data.country || 'UK'; // Default if missing

    const titleSlug = slugify(data.title);

    // Check if a specific location exists to build deeper URLs
    if (data.location) {
      return `/salary/${titleSlug}/${country}/${slugify(data.location)}`;
    }
    return `/salary/${titleSlug}/${country}`;
  });

  // 2a. The dedicated job-search experience (/jobs/...), built from the same
  // (already domain/country-scoped) jobsSnapshot.
  const jobsRoutes = jobsSnapshot.docs.map((doc: QueryDocumentSnapshot<SitemapJobFields>) => {
    const data = doc.data();
    const country = data.country || 'UK';
    const titleSlug = slugify(data.title);

    if (data.location) {
      return `/jobs/${titleSlug}/${country}/${slugify(data.location)}`;
    }
    return `/jobs/${titleSlug}/${country}`;
  });

  // 2b. Industry trend pages (pSEO): one per industry that has a synced industry_trends doc for
  // the host's country, limited to that country's taxonomy so a leftover or dropped tag is never
  // listed (it 301s or 404s).
  let industryTrendsQuery: Query<SitemapIndustryTrendFields> = db
    .collection('industry_trends')
    .select('categoryTag', 'country') as Query<SitemapIndustryTrendFields>;

  if (isAmIUnderpaidUS) {
    industryTrendsQuery = industryTrendsQuery.where('country', '==', 'us');
  } else if (isAmIUnderpaidUK) {
    industryTrendsQuery = industryTrendsQuery.where('country', '==', 'gb');
  }

  const industryTrendsSnapshot = await industryTrendsQuery.get();

  const isListedIndustry = ({ categoryTag, country }: SitemapIndustryTrendFields): boolean =>
    getIndustriesForCountry(country).some(({ tag }) => tag === categoryTag);

  const industryTrendRoutes = [
    ...new Set(
      industryTrendsSnapshot.docs
        .map((doc: QueryDocumentSnapshot<SitemapIndustryTrendFields>) => doc.data())
        .filter(isListedIndustry)
        .map(({ categoryTag }) => categoryTag)
    )
  ].map((tag) => `/insights/industry-trends/${tag}`);

  const allRoutes = [...staticRoutes, ...dynamicRoutes, ...jobsRoutes, ...industryTrendRoutes];

  return buildSitemap(origin, allRoutes);
});
