// Define Your Path (openspec define-your-path, Phase 6b): the five strongest routes from the user's
// job, worked out at import and stored on its skills doc, each step with its group's official
// typical pay where they work. Everything comes from the account and the stored imports: no query,
// no live job board (Reed, Jooble) and no advert pay (CODE_STANDARDS §9.9). A request reads the
// account, one cached skills doc and the cached pay figures for the steps (CODE_STANDARDS §7), and
// never sees a locked route: the doc holds only the free five and the counts.
import {
  type ConsumerAccountProfile,
  defaultCurrencyForCountry
} from '../../../shared/utils/consumerAccount';
import { placeContextOf } from '../../../shared/utils/moneyAndPlace';
import type { CareerPathsResponse, CareerPathView } from '../../../shared/utils/skills';
import { usAccountsActive } from '../../../shared/utils/usAccounts';
import { getSocSkills } from '../skills';
import { typicalPaysFor } from './moneyAndPlace';
import { resolveWorkComparisonSalary } from './pay';

type PathsAccount = Pick<
  ConsumerAccountProfile,
  | 'country'
  | 'salary'
  | 'paidSalary'
  | 'payCurrency'
  | 'salaryConversion'
  | 'jobTitle'
  | 'socCode'
  | 'location'
  | 'locationGss'
  | 'homeLocation'
  | 'homeLocationGss'
  | 'liveWhereYouWork'
>;

/**
 * The page's paths for a stored account. A job with no links, or a doc imported before 6b, answers
 * `no_links`. A read failure throws, and `defineConsumerHandler` answers it with an opaque 503.
 */
export const getConsumerPaths = async (account: PathsAccount): Promise<CareerPathsResponse> => {
  if (!account.socCode) {
    return { status: 'missing_job_group' };
  }
  if (account.country === 'usa' && !usAccountsActive(useRuntimeConfig().public)) {
    return { status: 'coming_soon' };
  }
  const own = await getSocSkills(account.socCode);
  if (!own) {
    return { status: 'missing_job_group' };
  }
  const stored = own.paths;
  if (!own.links?.length || !stored?.free.length) {
    return { status: 'no_links', country: account.country, jobGroupTitle: own.title };
  }
  const place = placeContextOf(account);
  const salary = account.salary !== null && account.salary > 0 ? account.salary : null;
  const [pays, compared] = await Promise.all([
    place
      ? typicalPaysFor(
          account.country,
          place.work,
          stored.free.flatMap((path) => path.steps.map((step) => step.soc))
        )
      : Promise.resolve(new Map()),
    salary === null ? Promise.resolve(null) : resolveWorkComparisonSalary(account, salary)
  ]);
  const userPay = compared?.compared ?? null;
  const paths: CareerPathView[] = stored.free.map((path) => {
    let previous = userPay;
    const steps = path.steps.map((step) => {
      const pay = pays.get(step.soc) ?? null;
      const typicalPay: number | null = pay?.annualPay ?? null;
      const payChange = typicalPay !== null && previous !== null ? typicalPay - previous : null;
      const view = {
        ...step,
        typicalPay,
        typicalPayNational: pay?.national ?? false,
        payChange,
        payChangePct: payChange !== null && previous ? payChange / previous : null
      };
      previous = typicalPay;
      return view;
    });
    const endPay = steps.at(-1)?.typicalPay ?? null;
    return {
      steps,
      label: path.label,
      weakestOverlap: path.weakestOverlap,
      endPay,
      gainOverUserPct: endPay !== null && userPay ? (endPay - userPay) / userPay : null
    };
  });
  return {
    status: 'ready',
    country: account.country,
    currency: defaultCurrencyForCountry(account.country),
    workAreaName: place?.work.name ?? null,
    jobTitle: account.jobTitle?.trim() || own.title,
    jobGroupTitle: own.title,
    userPay,
    paths,
    moreRoutes: stored.moreRoutes,
    moreEndJobs: stored.moreEndJobs
  };
};
