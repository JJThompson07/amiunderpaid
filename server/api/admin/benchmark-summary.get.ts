// Counts the government benchmark datasets the admin seeder can manage. Runs server-side because
// both collections are deny-by-default in firestore.rules (they're only read publicly via Algolia).

export type BenchmarkSummaryRow = {
  country: string;
  year: number;
  period: string;
  count: number;
  scope: 'National' | 'Regional' | 'Occupation × Region';
};

const COLLECTIONS = [
  { name: 'salary_benchmarks', scope: 'National' },
  { name: 'regional_salary_benchmarks', scope: 'Regional' }
] as const;
const COUNTRIES = ['UK', 'USA'];
const PERIODS = ['year'];
const YEARS_BACK = 5;
// ASHE Table 15 (occupation × region) shares the UK regional collection with Table 7.7a; its
// records are the ones carrying a SOC level (openspec uk-geo-economics-ingestion, design D1)
const SOC_LEVELS = [4, 3];

export default defineEventHandler(async (event) => {
  await verifyAdmin(event);

  const db = useAdminFirestore();
  const currentYear = new Date().getFullYear();
  const years = Array.from({ length: YEARS_BACK }, (_, i) => currentYear - i);

  const lookups: Promise<BenchmarkSummaryRow>[] = [];
  for (const col of COLLECTIONS) {
    for (const country of COUNTRIES) {
      for (const year of years) {
        for (const period of PERIODS) {
          lookups.push(
            db
              .collection(col.name)
              .where('country', '==', country)
              .where('year', '==', year)
              .where('period', '==', period)
              .count()
              .get()
              .then((snapshot) => ({
                country,
                year,
                period,
                count: snapshot.data().count,
                scope: col.scope
              }))
          );
        }
      }
    }
  }

  const occupationLookups = years.map((year) =>
    Promise.all(
      SOC_LEVELS.map((socLevel) =>
        db
          .collection('regional_salary_benchmarks')
          .where('country', '==', 'UK')
          .where('year', '==', year)
          .where('period', '==', 'year')
          .where('soc_level', '==', socLevel)
          .count()
          .get()
          .then((snapshot) => snapshot.data().count)
      )
    ).then((levelCounts): BenchmarkSummaryRow => ({
      country: 'UK',
      year,
      period: 'year',
      count: levelCounts.reduce((sum, count) => sum + count, 0),
      scope: 'Occupation × Region'
    }))
  );

  try {
    const [rows, occupationRows] = await Promise.all([
      Promise.all(lookups),
      Promise.all(occupationLookups)
    ]);
    // the UK "Regional" count covers the whole collection, so take Table 15's records out of it
    for (const occupation of occupationRows) {
      const regional = rows.find(
        (row) =>
          row.scope === 'Regional' &&
          row.country === 'UK' &&
          row.year === occupation.year &&
          row.period === occupation.period
      );
      if (regional) {
        regional.count -= occupation.count;
      }
    }
    return [...rows, ...occupationRows].filter((row) => row.count > 0);
  } catch {
    throw createError({ statusCode: 500, statusMessage: 'Failed to load dataset summary.' });
  }
});
