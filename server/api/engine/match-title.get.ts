// server/api/engine/match-title.get.ts
import { findSynonymMatches } from '../../utils/engine/resolveRole';

export default defineEventHandler(async (event) => {
  const query = getQuery(event);
  const searchTitle = ((query.title as string) || '').toLowerCase().trim();
  const country = query.country === 'USA' ? 'USA' : 'UK';

  if (!searchTitle) {
    return { success: false, matches: [] };
  }

  try {
    // the same exact-synonym lookup the benchmark engine's resolution cascade uses
    const matches = await findSynonymMatches(country, searchTitle);
    return { success: true, matches };
  } catch (error) {
    // eslint-disable-next-line no-console -- surfaces title-match failures for debugging; no dedicated server-side error-logging utility exists
    console.error('Error matching synonym:', error instanceof Error ? error.message : error);
    throw createError({ statusCode: 500, message: 'Failed to match title' });
  }
});
