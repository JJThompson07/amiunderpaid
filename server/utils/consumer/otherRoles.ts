// Other roles for you (openspec other-roles, Phase 6a+): job titles the user's skills fit, from the
// groups their job links to (openspec job-links), ranked by their CV score's skills, each with its
// group's official typical pay where they work. Everything comes from the account and the stored
// imports: no query, no live job board (Reed, Jooble) and no advert pay (CODE_STANDARDS §9.9). A
// request reads the job's doc, its linked docs in one batch, the CV versions and up to five pay
// figures, all cached but the versions (CODE_STANDARDS §7).
import {
  type ConsumerAccountProfile,
  defaultCurrencyForCountry
} from '../../../shared/utils/consumerAccount';
import { placeContextOf } from '../../../shared/utils/moneyAndPlace';
import {
  type OtherRolesGroupInput,
  type OtherRolesResponse,
  rankOtherRoles
} from '../../../shared/utils/skills';
import { usAccountsActive } from '../../../shared/utils/usAccounts';
import { readLatestCvMatchedSkills } from '../cv/versions';
import { getSocSkills, getSocSkillsBatch } from '../skills';
import { typicalPaysFor } from './moneyAndPlace';
import { resolveWorkComparisonSalary } from './pay';

type OtherRolesAccount = Pick<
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
 * The card's roles for a stored account. A job with no links, or whose linked groups have no
 * titles yet (before the 6a+ import), answers `no_links`. A read failure throws, and
 * `defineConsumerHandler` answers it with an opaque 503.
 */
export const getConsumerOtherRoles = async (
  uid: string,
  account: OtherRolesAccount
): Promise<OtherRolesResponse> => {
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
  const links = own.links ?? [];
  const noLinks: OtherRolesResponse = {
    status: 'no_links',
    country: account.country,
    jobGroupTitle: own.title
  };
  if (links.length === 0) {
    return noLinks;
  }
  const [linked, cvSkills] = await Promise.all([
    getSocSkillsBatch(links.map((link) => link.soc)),
    readLatestCvMatchedSkills(uid)
  ]);
  const groups: OtherRolesGroupInput[] = links.flatMap((link) => {
    const doc = linked.get(link.soc);
    return doc
      ? [
          {
            soc: doc.soc,
            title: doc.title,
            linkOverlap: link.overlap,
            skills: doc.skills,
            titleGroups: doc.titleGroups ?? []
          }
        ]
      : [];
  });
  const ranked = rankOtherRoles({
    groups,
    userGroupSkills: own.skills,
    cvSkills,
    excludeTitle: account.jobTitle
  });
  if (ranked.length === 0) {
    return noLinks;
  }
  const place = placeContextOf(account);
  const salary = account.salary !== null && account.salary > 0 ? account.salary : null;
  const [pays, compared] = await Promise.all([
    place
      ? typicalPaysFor(
          account.country,
          place.work,
          ranked.map((role) => role.soc)
        )
      : Promise.resolve(new Map()),
    salary === null ? Promise.resolve(null) : resolveWorkComparisonSalary(account, salary)
  ]);
  return {
    status: 'ready',
    country: account.country,
    currency: defaultCurrencyForCountry(account.country),
    workAreaName: place?.work.name ?? null,
    jobGroupTitle: own.title,
    // ranked by the CV only when its skills matched a title: a scored CV that matches none falls
    // back to the job's skills, and the card then says so
    hasCvScore: ranked.some((role) => role.matchedSkillCount !== null),
    roles: ranked.map((role) => {
      const pay = pays.get(role.soc) ?? null;
      return {
        ...role,
        typicalPay: pay?.annualPay ?? null,
        typicalPayNational: pay?.national ?? false,
        payDifference: pay && compared ? pay.annualPay - compared.compared : null
      };
    })
  };
};
