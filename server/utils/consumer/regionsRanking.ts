// "Where your job goes furthest" (openspec regions-ranking, Phase 9c): reads each GB region's
// typical pay for the saved job group and its average rent, and ranks them with
// `shared/utils/regionsRanking.ts`; for someone living in the US, each state's (openspec
// us-take-home-living). Official figures only (ASHE Table 15 through `getRegionalOccupationPay`,
// ONS rents; BLS OEWS and Census rents), never a live job board, and every input comes from the
// account, never the request.
//
// Unlike 9a's `typicalPayFor`, a region without a figure of its own is left without one: a
// ranking that stood the UK-wide figure in would compare national pay with local rent.
import { type ConsumerAccountProfile, homeCountryOf } from '../../../shared/utils/consumerAccount';
import { NORTHERN_IRELAND_GSS } from '../../../shared/utils/gbRegions';
import { placeContextOf } from '../../../shared/utils/moneyAndPlace';
import {
  computeRegionsRanking,
  computeUsRegionsRanking,
  RANKED_REGIONS,
  type RegionFigures,
  type RegionsRankingResponse
} from '../../../shared/utils/regionsRanking';
import { usAccountsActive } from '../../../shared/utils/usAccounts';
import { US_STATES } from '../../../shared/utils/usStates';
import { getGeoEconomics } from '../economics';
import { getRegionalOccupationPay, getUsOccupationPayByState } from '../engine/baselines';
import { getAllUsStateRents } from '../usEconomics';

const rentOf = async (regionName: string): Promise<number | null> =>
  (await getGeoEconomics(regionName))?.rent?.average ?? null;

/**
 * Living in the US: the 50 states and DC for the US job group (`homeSocCode` when they work in
 * the UK) and their confirmed dollar salary. Two batched reads, both cached for hours.
 */
const getUsRegionsRanking = async (
  stored: ConsumerAccountProfile
): Promise<RegionsRankingResponse> => {
  const account = {
    ...stored,
    socCode: stored.country === 'usa' ? stored.socCode : stored.homeSocCode,
    matchedRole: stored.country === 'usa' ? stored.matchedRole : stored.homeMatchedRole
  };
  const socCode = account.socCode;
  if (!(account.salary !== null && account.salary > 0) || !placeContextOf(account) || !socCode) {
    return computeUsRegionsRanking({ profile: account, states: [] });
  }
  const [pay, rents] = await Promise.all([
    getUsOccupationPayByState(socCode),
    getAllUsStateRents()
  ]);
  return computeUsRegionsRanking({
    profile: account,
    states: US_STATES.map((state) => ({
      code: state.code,
      typicalPay: pay.get(state.code) ?? null,
      rent: rents.get(state.code)?.average ?? null
    }))
  });
};

/**
 * The ranking for a stored account. A missing salary, place or job group answers before any read;
 * a read failure throws, and `defineConsumerHandler` answers it with an opaque 503.
 *
 * It ranks where they live (openspec us-accounts-profile): living in the US answers
 * `unsupported_country` while US accounts are off and ranks the states once they're on
 * (us-take-home-living); living in the UK but working in the US ranks with the UK job group they
 * matched for home (`homeSocCode`) and their confirmed gross in pounds.
 */
export const getConsumerRegionsRanking = async (
  stored: ConsumerAccountProfile
): Promise<RegionsRankingResponse> => {
  const country = homeCountryOf(stored);
  if (country === 'usa' && usAccountsActive(useRuntimeConfig().public)) {
    return getUsRegionsRanking(stored);
  }
  const account = {
    ...stored,
    // the UK job group and its name, so the page names the job it ranked
    socCode: stored.country === 'uk' ? stored.socCode : stored.homeSocCode,
    matchedRole: stored.country === 'uk' ? stored.matchedRole : stored.homeMatchedRole
  };
  const place = placeContextOf(account);
  const socCode = account.socCode;
  if (country !== 'uk' || !(account.salary !== null && account.salary > 0) || !place || !socCode) {
    // nothing to read: the pure calculation says which step is missing
    return computeRegionsRanking({ country, profile: account, regions: [], livingRent: null });
  }

  // all 11 at once; both reads are cached for hours, so a repeat visit costs no Firestore reads
  const [regions, northernIrelandRent] = await Promise.all([
    Promise.all(
      RANKED_REGIONS.map(async (region): Promise<RegionFigures> => {
        const [pay, rent] = await Promise.all([
          getRegionalOccupationPay(socCode, region.gss),
          rentOf(region.name)
        ]);
        const regional = pay.regionalBasis !== 'national' ? pay.microRegional : null;
        return {
          gss: region.gss,
          typicalPay: regional?.p50 ?? null,
          basis: pay.regionalBasis ?? 'national',
          rent
        };
      })
    ),
    // Northern Ireland isn't ranked, but someone living there keeps their own figure
    place.living.gss === NORTHERN_IRELAND_GSS ? rentOf(place.living.name) : Promise.resolve(null)
  ]);

  const livingRent =
    place.living.gss === NORTHERN_IRELAND_GSS
      ? northernIrelandRent
      : (regions.find((region) => region.gss === place.living.gss)?.rent ?? null);
  return computeRegionsRanking({ country, profile: account, regions, livingRent });
};
