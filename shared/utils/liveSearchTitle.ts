/**
 * The job title a live job-board search uses, the same however the search arrives: the results
 * page's jobs call, the benchmark engine's salary call and the nightly pre-warm all reach the
 * same cache entry, so one page view is one live search. A bracketed aside ("Sales Manager
 * (Retail)") is dropped, and so is punctuation, except the `+`, `#` and `.` that names like C++,
 * C# and .NET need (the characters the cache key keeps, server/utils/marketCacheKey.ts).
 */
export const liveSearchTitle = (title: string): string =>
  title
    .replace(/\s*\(.*?\)\s*/g, ' ')
    .replace(/[^a-zA-Z0-9+#.\s]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
