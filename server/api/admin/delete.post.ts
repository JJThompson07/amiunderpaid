const ALLOWED_COLLECTIONS = [
  'market_distribution_cache',
  'market_jobs_cache',
  'reed_jobs_cache',
  // government benchmark datasets, deleted per country/year/period from the admin seeder
  'regional_salary_benchmarks',
  'salary_benchmarks',
  'uk_regional_occupation_benchmarks'
];

export default defineEventHandler(async (event) => {
  // admin-guard.ts now handles authentication globally for /api/admin/*, but we can leave this or remove it.
  // We'll leave it for explicit defense-in-depth, or rely on middleware. Let's rely on middleware since it's an overarching rule.
  // Actually, we can keep verifyAdmin(event) just to be safe.
  await verifyAdmin(event);

  const body = await readBody(event);
  const { collectionName, filters } = body;

  if (!collectionName || !ALLOWED_COLLECTIONS.includes(collectionName)) {
    throw createError({
      statusCode: 400,
      statusMessage: 'Invalid or restricted collection name'
    });
  }

  if (!filters || Object.keys(filters).length === 0) {
    throw createError({
      statusCode: 400,
      statusMessage: 'Filters are required to prevent full collection wipe'
    });
  }

  const count = await batchDelete(collectionName, filters);
  return { success: true, count };
});
