import {
  type ConsumerAccountProfile,
  defaultCurrencyForCountry,
  homeCountryOf,
  homeCurrencyOf
} from '../../shared/utils/consumerAccount';
import { convertCurrency, type RateUsed } from '../../shared/utils/exchangeRate';
import {
  type AdvertComparison,
  type AdvertPlace,
  computeAdvertComparison,
  type TypicalPayFigure
} from '../../shared/utils/jobComparison';
import type { SalaryPeriod } from '../../shared/utils/market-data';
import { placeContextOf, takeHomeSettingsFor } from '../../shared/utils/moneyAndPlace';
import { isUsStateCode } from '../../shared/utils/usStates';

// The job-comparison endpoint's answer for e2e (openspec jobs-and-salary-pages, us-job-comparisons),
// worked out with the real shared calculation the way `compareJobsForAccount` gathers its inputs:
// the advert places, rents and typical pay are fixed figures passed in, since the server's place
// resolver and Firestore reads don't run under Playwright. Nothing here calls Reed or Jooble.

export type ComparisonItem = {
  id: string;
  locationName: string;
  salaryMin: number | null;
  salaryMax: number | null;
  salaryPeriod?: SalaryPeriod | null;
  contractTime?: string | null;
};

export type ComparisonBody = {
  country: 'UK' | 'USA';
  title: string;
  soc: string | null;
  socResolved: boolean;
  overrideSalary: number | null;
  items: ComparisonItem[];
};

export type ComparisonFigures = {
  /** Where the server would place each advert's place name; anything else is unplaced. */
  places: Record<string, AdvertPlace>;
  /** Monthly rent by place code, in that place's currency. */
  rent: Record<string, number>;
  /** Typical pay by place code in the advert's currency; `NATIONAL` for the country-wide figure. */
  typical: Record<string, TypicalPayFigure>;
  /** Today's rate, for an advert in the other currency. */
  rate: RateUsed;
};

/** The typical-pay key for the country-wide figure, as the server's. */
export const NATIONAL = '__national__';

export type ComparedProfile = Pick<
  ConsumerAccountProfile,
  | 'country'
  | 'salary'
  | 'location'
  | 'locationGss'
  | 'homeLocation'
  | 'homeLocationGss'
  | 'liveWhereYouWork'
  | 'studentLoan'
  | 'pensionPct'
  | 'pensionMethod'
  | 'filingStatus'
  | 'retirement401kPct'
>;

export type ComparisonAnswer = {
  supported: true;
  status: 'ready';
  resolvedSoc: string;
  comparisons: Record<string, AdvertComparison | null>;
  you: {
    salary: number;
    currency: 'GBP' | 'USD';
    advertCurrency: 'GBP' | 'USD';
    rate: RateUsed | null;
    workRegion: string;
    livingRegion: string | null;
  };
};

export const answerComparisons = (
  profile: ComparedProfile,
  body: Pick<ComparisonBody, 'country' | 'overrideSalary' | 'items'>,
  figures: ComparisonFigures,
  resolvedSoc: string
): ComparisonAnswer => {
  const homeCountry = homeCountryOf(profile);
  const homeCurrency = homeCurrencyOf(profile);
  const advertCountry = body.country === 'USA' ? 'usa' : 'uk';
  const advertCurrency = defaultCurrencyForCountry(advertCountry);
  const rate = homeCurrency === advertCurrency ? null : figures.rate;
  const typed = body.overrideSalary;
  const salary =
    typed === null
      ? profile.salary!
      : rate
        ? convertCurrency(typed, advertCurrency, homeCurrency, rate.usdPerGbp)
        : typed;
  const place = placeContextOf(profile)!;
  const inAdvertCountry = (gss: string): boolean =>
    isUsStateCode(gss) === (advertCountry === 'usa');
  const remoteTypicalKey = inAdvertCountry(place.work.gss)
    ? place.work.gss
    : inAdvertCountry(place.living.gss)
      ? place.living.gss
      : NATIONAL;
  const baseline = {
    salary,
    place,
    homeCountry,
    homeCurrency,
    takeHome: {
      uk: takeHomeSettingsFor(profile, 'uk'),
      usa: takeHomeSettingsFor(profile, 'usa')
    }
  };
  const comparisons = Object.fromEntries(
    body.items.map((item) => {
      const isHourly = item.salaryPeriod === 'hour';
      const fullTime = isHourly && item.contractTime === 'part-time' ? 2 : 1;
      return [
        item.id,
        computeAdvertComparison(baseline, {
          salaryMin: item.salaryMin === null ? null : item.salaryMin * fullTime,
          salaryMax: item.salaryMax === null ? null : item.salaryMax * fullTime,
          place: figures.places[item.locationName] ?? { kind: 'unresolved' },
          advertCountry,
          advertCurrency,
          usdPerGbp: rate?.usdPerGbp ?? null,
          isHourly,
          rentByRegion: figures.rent,
          typicalByRegion: figures.typical,
          remoteTypicalKey,
          socMatched: true
        })
      ];
    })
  );
  return {
    supported: true,
    status: 'ready',
    resolvedSoc,
    comparisons,
    you: {
      salary,
      currency: homeCurrency,
      advertCurrency,
      rate,
      workRegion: place.work.name,
      livingRegion: place.placeMode === 'both' ? place.living.name : null
    }
  };
};

/** As a card shows a difference: `+£310`, `−$140` (a true minus), `£0`. */
export const signedMoney = (value: number, currency: 'GBP' | 'USD' = 'GBP'): string => {
  const rounded = Math.round(value) + 0;
  const amount =
    currency === 'USD'
      ? `$${Math.abs(rounded).toLocaleString('en-US')}`
      : `£${Math.abs(rounded).toLocaleString('en-GB')}`;
  return rounded > 0 ? `+${amount}` : rounded < 0 ? `\u2212${amount}` : amount;
};
