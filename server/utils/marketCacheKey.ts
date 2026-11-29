import crypto from 'node:crypto';

/**
 * The document id shared by `market_jobs_cache` and `market_distribution_cache`
 * (jobs.ts and salary.ts append `-${jobType}-${contractType}`), so a /jobs and a
 * /salary search for the same role warm and reuse one document.
 */
export const generateCacheKey = (
  title: string,
  location: string,
  country: string,
  category?: string
): string => {
  // Allow alphanumeric, plus +, #, . (for C++, C#, .NET)
  // Replace other characters with -
  const t = title
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9+#.]+/g, '-');
  const l = location
    ? location
        .toLowerCase()
        .trim()
        .replace(/[^a-z0-9+#.]+/g, '-')
    : '';
  const c = category
    ? category
        .toLowerCase()
        .trim()
        .replace(/[^a-z0-9+#.]+/g, '-')
    : '';

  // The v2- prefix bypassed unversioned records from an earlier cache format without a wipe.
  const rawKey = `v2-${country}-${l}-${t}${c ? `-cat-${c}` : ''}`;

  if (rawKey.length > 200) {
    const hash = crypto.createHash('sha256').update(rawKey).digest('hex').substring(0, 16);
    return `${rawKey.substring(0, 180)}-${hash}`;
  }

  return rawKey;
};
