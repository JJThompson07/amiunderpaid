import { getIndustriesForCountry } from '~~/shared/utils/industries';

// The industry list is code-owned (shared/utils/industries.ts), so this answers from memory with
// no provider call. Anything that isn't a US country spelling gets the UK list, as before.
export default defineEventHandler((event) => {
  const query = getQuery(event);
  const country = String(query.country ?? 'gb').toLowerCase();
  const targetCountry = country === 'usa' || country === 'us' ? 'us' : 'gb';

  return {
    results: getIndustriesForCountry(targetCountry).map(({ tag, label }) => ({ tag, label }))
  };
});
