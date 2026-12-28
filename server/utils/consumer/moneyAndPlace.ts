// "How far your pay goes" (openspec money-and-place, Phase 9a; US in us-take-home-living): gathers
// the stored figures for a signed-in user and works them out with `shared/utils/moneyAndPlace.ts`.
// Official figures only: typical pay comes from ASHE through `getRegionalOccupationPay` (UK) or
// BLS OEWS through `getMicroBaselines` (US), neither of which calls a live job board (Reed), and
// every input comes from the account, never the request.
import {
  type ConsumerAccountProfile,
  type ConsumerCountry,
  homeCountryOf
} from '../../../shared/utils/consumerAccount';
import { ukRegionByGss } from '../../../shared/utils/gbRegions';
import {
  computeMoneyAndPlace,
  computeUsMoneyAndPlace,
  type MoneyAndPlaceInputs,
  type MoneyAndPlaceResponse,
  type PlaceContext,
  placeContextOf,
  takeHomeSettingsFor
} from '../../../shared/utils/moneyAndPlace';
import { usAccountsActive } from '../../../shared/utils/usAccounts';
import { getCpihSeries, getGeoEconomics } from '../economics';
import { getMicroBaselines, getRegionalOccupationPay } from '../engine/baselines';
import { getUsDivisionCpiSeries, getUsGeoEconomics } from '../usEconomics';
import { getSalaryHistory } from './salaryHistory';
import type { SalaryHistoryResponse } from '../../../shared/utils/salaryHistory';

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
 * BLS typical (median) pay for a US job group in a state: the state's figure, otherwise the US
 * figure, marked national. `getMicroBaselines` answers a read failure with no figures, so a
 * failure leaves the comparison out rather than failing the page.
 */
export const typicalPayForUs = async (
  socCode: string | null,
  stateName: string
): Promise<MoneyAndPlaceInputs['typicalPay']> => {
  if (!socCode) {
    return null;
  }
  const { microRegional, microNational } = await getMicroBaselines('USA', socCode, stateName);
  if (microRegional && microRegional.p50 > 0) {
    return { annualPay: microRegional.p50, national: false };
  }
  return microNational && microNational.p50 > 0
    ? { annualPay: microNational.p50, national: true }
    : null;
};

/**
 * Typical pay for several job groups where they work, in one country (openspec other-roles: the
 * groups on the card). Each through `typicalPayFor` or `typicalPayForUs`, in parallel, sharing
 * their caches; a group with no figure maps to null.
 */
export const typicalPaysFor = async (
  country: ConsumerCountry,
  work: { gss: string; name: string },
  socCodes: readonly string[]
): Promise<Map<string, MoneyAndPlaceInputs['typicalPay']>> => {
  const unique = [...new Set(socCodes)];
  const pays = await Promise.all(
    unique.map((soc) =>
      country === 'usa' ? typicalPayForUs(soc, work.name) : typicalPayFor(soc, work.gss)
    )
  );
  return new Map(unique.map((soc, index) => [soc, pays[index] ?? null]));
};

// pay against prices is worked out in the home currency: an entry saved in another currency
// counts at its converted figure, never its own (openspec us-accounts-profile)
const homeEntries = (history: SalaryHistoryResponse): MoneyAndPlaceInputs['entries'] =>
  history.entries.map((entry) => ({
    ...entry,
    amount: entry.homeAmount,
    currency: history.homeCurrency
  }));

/** Living in the US (us-take-home-living): the living state's figures, in dollars. */
const getUsMoneyAndPlace = async (
  uid: string,
  account: ConsumerAccountProfile,
  place: PlaceContext,
  now: number
): Promise<MoneyAndPlaceResponse> => {
  if (!(account.salary !== null && account.salary > 0)) {
    return computeUsMoneyAndPlace({
      profile: account,
      typicalPay: null,
      rent: null,
      homeValue: null,
      cpi: { series: [], latest: null },
      cpiScope: null,
      entries: []
    });
  }
  const living = place.living.gss;
  const [typicalPay, geo, cpi, history] = await Promise.all([
    // working in the UK: UK ASHE pounds never go into a dollar comparison
    account.country === 'usa'
      ? typicalPayForUs(account.socCode, place.work.name)
      : Promise.resolve(null),
    getUsGeoEconomics(living),
    getUsDivisionCpiSeries(living),
    getSalaryHistory(uid, { now })
  ]);
  return computeUsMoneyAndPlace({
    profile: account,
    typicalPay,
    rent: geo?.rent ?? null,
    homeValue: geo?.homeValue ?? null,
    cpi: { series: cpi?.series ?? [], latest: cpi?.latest ?? null },
    cpiScope: cpi?.latest
      ? { divisionId: cpi.divisionId, divisionName: cpi.divisionName, states: cpi.states }
      : null,
    entries: homeEntries(history)
  });
};

/**
 * The money-and-place reading for a stored account. A missing salary or work region answers
 * before any data read; a missing rent or house price figure is left out. A read failure throws,
 * and `defineConsumerHandler` answers it with an opaque, logged-and-redacted 503.
 */
export const getConsumerMoneyAndPlace = async (
  uid: string,
  account: ConsumerAccountProfile,
  options: Options = {}
): Promise<MoneyAndPlaceResponse> => {
  const result = await readMoneyAndPlace(uid, account, options);
  // the other country's take-home settings, from the whole profile, so a salary page there agrees
  // with the job cards (us-job-comparisons)
  if (result.status !== 'ready') {
    return result;
  }
  return result.country === 'uk'
    ? { ...result, abroadTakeHome: takeHomeSettingsFor(account, 'usa') }
    : { ...result, abroadTakeHome: takeHomeSettingsFor(account, 'uk') };
};

const readMoneyAndPlace = async (
  uid: string,
  account: ConsumerAccountProfile,
  { now = Date.now() }: Options
): Promise<MoneyAndPlaceResponse> => {
  const place = placeContextOf(account);
  // living in the US: no UK tax, rent or prices apply. While US accounts are off nothing is read
  // (openspec us-accounts-profile); once on, the US figures are (us-take-home-living)
  if (place && homeCountryOf(account) === 'usa') {
    return usAccountsActive(useRuntimeConfig().public)
      ? getUsMoneyAndPlace(uid, account, place, now)
      : { status: 'coming_soon', place };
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
    entries: homeEntries(history)
  });
};
