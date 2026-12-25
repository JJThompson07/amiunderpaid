// POST /api/account/job-comparisons (openspec jobs-and-salary-pages, design 1): job adverts on
// /jobs and salary pages compared with the caller's saved salary, places and take-home settings.
// The body carries advert ids, place names and salaries, which can come from Reed, so the site-
// request check runs first (CODE_STANDARDS §9.9), then the switch, the rate limit and the login.
// Nothing is stored, and no Reed or Jooble call is made.
import {
  defineConsumerHandler,
  getConsumerAccount,
  limitConsumerByIp,
  requireConsumer,
  requireConsumerAccountsEnabled
} from '../../utils/consumer/account';
import {
  compareJobsForAccount,
  parseJobComparisonRequest
} from '../../utils/consumer/jobComparisons';
import { requireSiteRequest } from '../../utils/siteRequest';

const compareJobs = defineConsumerHandler(async (event) => {
  requireConsumerAccountsEnabled();
  await limitConsumerByIp(event, 'jobComparisons');
  const { uid } = await requireConsumer(event);
  // one person's salary and places: never kept by a CDN or shared cache
  setResponseHeader(event, 'Cache-Control', 'private, no-store');
  const request = parseJobComparisonRequest(await readBody(event));
  const account = await getConsumerAccount(uid);
  if (!account) {
    throw createError({ statusCode: 404, statusMessage: 'Account not found.' });
  }
  return compareJobsForAccount(account, request);
});

export default defineEventHandler(async (event) => {
  requireSiteRequest(event);
  return compareJobs(event);
});
