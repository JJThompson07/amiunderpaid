// "How far your pay goes" (openspec money-and-place, Phase 9a): gathers the stored figures for a
// signed-in user and works them out with `shared/utils/moneyAndPlace.ts`. Official figures only:
// typical pay comes from ASHE through `getRegionalOccupationPay`, which never calls a live job
// board (Reed), and every input comes from the account, never the request.
import { type ConsumerAccountProfile, homeCountryOf } from '../../../shared/utils/consumerAccount';
import { ukRegionByGss } from '../../../shared/utils/gbRegions';
import {
  computeMoneyAndPlace,
  type MoneyAndPlaceInputs,
  type MoneyAndPlaceResponse,
  placeContextOf
} from '../../../shared/utils/moneyAndPlace';
import { getCpihSeries, getGeoEconomics } from '../economics';
import { getRegionalOccupationPay } from '../engine/baselines';
import { getSalaryHistory } from './salaryHistory';

type Options = { now?: number };

/**
 * Typical (median) pay for the saved job group where they work: the region's figure when ASHE
 * publishes one (or one estimated from its parent group), otherwise the UK figure, marked national.
 * Job adverts (openspec jobs-and-salary-pages) use it for the searched job in each advert's region,
 * so the two features agree.
 */
export const typicalPayFor = async (
  socCode: string | null,
  workRegionGss: string
): Promise<MoneyAndPlaceInputs['typicalPay']> => {
  if (!socCode) {
    return null;
  }
  const { microRegional, microNational, regionalBasis } = await getRegionalOccupationPay(
    socCode,
    workRegionGss
  );
  if (regionalBasis !== 'national' && microRegional && microRegional.p50 > 0) {
    return { annualPay: microRegional.p50, national: false };
  }
  return microNational && microNational.p50 > 0
    ? { annualPay: microNational.p50, national: true }
    : null;
};

/**
 * The money-and-place reading for a stored account. A missing salary or work region answers
 * before any data read; a missing rent or house price figure is left out. A read failure throws,
 * and `defineConsumerHandler` answers it with an opaque, logged-and-redacted 503.
 */
export const getConsumerMoneyAndPlace = async (
  uid: string,
  account: ConsumerAccountProfile,
  { now = Date.now() }: Options = {}
): Promise<MoneyAndPlaceResponse> => {
  const place = placeContextOf(account);
  // living in the US: no UK tax, rent or prices apply, and US ones come in 10b
  // (openspec us-accounts-profile), so nothing is read
  if (place && homeCountryOf(account) === 'usa') {
    return { status: 'coming_soon', place };
  }
  if (!(account.salary !== null && account.salary > 0) || !place) {
    // no figures to read: the pure calculation says which step is missing
    return computeMoneyAndPlace({
      profile: account,
      typicalPay: null,
      rent: null,
      housePrice: null,
      cpih: { series: [], latest: null },
      entries: []
    });
  }

  // every region name resolves to the region itself (checked for all 12), so living costs are
  // the region's own figures
  const livingName = ukRegionByGss(place.living.gss)?.name ?? null;
  const [typicalPay, geo, cpih, history] = await Promise.all([
    // working in the US: a US job group and state never go into the UK ASHE figures
    account.country === 'usa'
      ? Promise.resolve(null)
      : typicalPayFor(account.socCode, place.work.gss),
    livingName ? getGeoEconomics(livingName) : Promise.resolve(null),
    getCpihSeries(),
    getSalaryHistory(uid, { now })
  ]);
  return computeMoneyAndPlace({
    profile: account,
    typicalPay,
    rent: geo?.rent ? { average: geo.rent.average, month: geo.rent.month } : null,
    housePrice: geo?.housePrice
      ? { average: geo.housePrice.average, month: geo.housePrice.month }
      : null,
    cpih,
    // pay against prices is worked out in the home currency: an entry saved in another currency
    // counts at its converted figure, never its own (openspec us-accounts-profile)
    entries: history.entries.map((entry) => ({
      ...entry,
      amount: entry.homeAmount,
      currency: history.homeCurrency
    }))
  });
};
