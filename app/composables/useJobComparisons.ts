// Job adverts compared with the signed-in user (openspec jobs-and-salary-pages, design 1 and 5; US
// searches in us-job-comparisons, behind the US switch), for /jobs and the job cards on salary pages. Browser only, after sign-in: the server render and
// anyone signed out see the adverts as they are today, so nothing personal reaches a cached page.
//
// The searched title is matched to a job once per page: the first answer (`resolvedSoc`) goes back
// as `soc` on every later call, so a page makes at most one Algolia search (none when the jobs
// response already carried a code). The saved salary never goes in the URL; a figure typed on a
// salary page is sent as `overrideSalary` for that visit only.
import type { ComputedRef, Ref } from 'vue';
import { useCurrentUser, useFirebaseAuth } from 'vuefire';
import { freshIdToken } from '~/helpers/idToken';
import { isValidSocCode } from '~~/shared/utils/consumerAccount';
import type { Currency, RateUsed } from '~~/shared/utils/exchangeRate';
import {
  type AdvertComparison,
  type ComparedListing,
  type JobComparisonSummary,
  matchesJobFilter,
  type SignedInJobFilter,
  type SignedInJobSortMode,
  sortComparedListings,
  summariseJobComparisons
} from '~~/shared/utils/jobComparison';
import type { JobListing } from '~~/shared/utils/market-data';
import { usAccountsActive } from '~~/shared/utils/usAccounts';

/** What the adverts were compared with: the salary and places, for the summary's subtitle. */
export type JobComparisonBaseline = {
  /** Their salary in `currency`, the currency of where they live. */
  salary: number;
  currency: Currency;
  /** The currency the adverts pay in. */
  advertCurrency: Currency;
  /** The ECB rate the adverts were converted at; null when nothing was converted. */
  rate: RateUsed | null;
  workRegion: string;
  livingRegion: string | null;
};

type ComparisonResponse =
  | { supported: false }
  | { supported: true; status: 'missing_salary' | 'missing_place' }
  | {
      supported: true;
      status: 'ready';
      resolvedSoc: string | null;
      comparisons: Record<string, AdvertComparison | null>;
      you: JobComparisonBaseline;
    };

/**
 * `off`: signed out, switched off (a US search needs the US switch too), or no salary saved: the
 * page looks as it does today.
 */
export type JobComparisonStatus = 'off' | 'loading' | 'ready' | 'error';

export type JobComparisonsOptions = {
  /** The route's country, `UK` or `USA`. */
  country: () => string;
  /** The searched title. */
  title: () => string;
  /** A SOC code the page already has for the search (the jobs response's), if any. */
  soc?: () => string | undefined;
  exact: () => JobListing[];
  similar?: () => JobListing[];
  /** A figure typed on a salary page for this visit; null for the saved salary. */
  overrideSalary?: () => number | null;
};

export type JobComparisonsApi = {
  status: Ref<JobComparisonStatus>;
  /** True once comparisons are in: the page shows the signed-in view. */
  active: ComputedRef<boolean>;
  sortMode: Ref<SignedInJobSortMode>;
  filter: Ref<SignedInJobFilter>;
  /** Each tier filtered and sorted on its own, so the groups stay apart. */
  exact: ComputedRef<ComparedListing<JobListing>[]>;
  similar: ComputedRef<ComparedListing<JobListing>[]>;
  /** Null until comparisons are in. */
  baseline: Ref<JobComparisonBaseline | null>;
  /** Over both tiers, unfiltered. */
  summary: ComputedRef<JobComparisonSummary<JobListing>>;
  /** An advert's comparison, or null (no salary on it, or not active). */
  comparisonFor: (listing: JobListing) => AdvertComparison | null;
  reload: () => Promise<void>;
};

// the endpoint's limits: one advert outside them would get the whole page's request refused, so an
// absurd salary counts as none and a long place name is cut short
const MAX_ADVERT_SALARY = 10_000_000;
const MAX_PLACE_LENGTH = 200;
const advertSalary = (value: number | undefined): number | null =>
  typeof value === 'number' && Number.isFinite(value) && value > 0 && value <= MAX_ADVERT_SALARY
    ? value
    : null;

export const useJobComparisons = (options: JobComparisonsOptions): JobComparisonsApi => {
  const auth = useFirebaseAuth();
  const user = useCurrentUser();
  const config = useRuntimeConfig();
  // empty in the browser, where this runs; kept so the §9.9 caller check sees the header passed
  const siteHeaders = useSiteFetchHeaders();

  const status = ref<JobComparisonStatus>('off');
  const sortMode = ref<SignedInJobSortMode>('relevance');
  const filter = ref<SignedInJobFilter>('all');
  const comparisons = ref<Record<string, AdvertComparison | null>>({});
  const baseline = ref<JobComparisonBaseline | null>(null);
  const countryOf = (): string => options.country().toUpperCase();
  // the page's job match, keyed by the country, the title and the page's own code it was made for,
  // so picking another occupation ("Not the best match?") on the same title matches again
  let match: {
    country: string;
    title: string;
    inputSoc: string | null;
    soc: string | null;
  } | null = null;
  const pageSocOf = (): string | null => {
    const pageSoc = options.soc?.();
    return pageSoc && isValidSocCode(pageSoc, countryOf() === 'USA' ? 'usa' : 'uk')
      ? pageSoc
      : null;
  };
  let latest = 0;

  const similarOf = (): JobListing[] => options.similar?.() ?? [];
  const eligible = (): boolean => {
    const country = countryOf();
    const switchedOn =
      country === 'UK'
        ? config.public.consumerAccountsEnabled === true
        : country === 'USA' && usAccountsActive(config.public);
    return switchedOn && !!user.value;
  };

  // off or failed: the figures go too, so nothing stale shows on the next load
  const stop = (next: 'off' | 'error'): void => {
    status.value = next;
    comparisons.value = {};
    baseline.value = null;
  };

  const reload = async (): Promise<void> => {
    const request = ++latest;
    if (!eligible()) {
      stop('off');
      return;
    }
    const seen = new Set<string>();
    const items = [...options.exact(), ...similarOf()].flatMap((listing) => {
      const id = String(listing.id);
      if (seen.has(id)) {
        return [];
      }
      seen.add(id);
      return [
        {
          id,
          locationName: (listing.location?.display_name ?? '').slice(0, MAX_PLACE_LENGTH),
          salaryMin: advertSalary(listing.salary_min),
          salaryMax: advertSalary(listing.salary_max),
          // an hourly advert is compared as full-time pay, and its card says so
          salaryPeriod: listing.salary_period ?? null,
          contractTime: listing.contract_time || null
        }
      ];
    });
    if (!items.length) {
      stop('off');
      return;
    }
    status.value = 'loading';
    try {
      await auth?.authStateReady();
      if (!user.value) {
        stop('off');
        return;
      }
      const idToken = await freshIdToken(user.value);
      const title = options.title().trim();
      const inputSoc = pageSocOf();
      const country = countryOf();
      const known =
        match && match.country === country && match.title === title && match.inputSoc === inputSoc
          ? match
          : null;
      const body = {
        country,
        title,
        soc: known ? known.soc : inputSoc,
        socResolved: !!known,
        overrideSalary: options.overrideSalary?.() ?? null,
        items
      };
      // a plain string and an unknown result: comparing Nitro's typed routes with the response
      // type overflows
      const result: unknown = await $fetch('/api/account/job-comparisons' as string, {
        method: 'POST',
        headers: { ...siteHeaders, Authorization: `Bearer ${idToken}` },
        body
      });
      if (request !== latest) {
        return; // a newer search or figure has taken over
      }
      const data = result as ComparisonResponse;
      if (!data.supported || data.status !== 'ready') {
        stop('off');
        return;
      }
      match = { country, title, inputSoc, soc: data.resolvedSoc };
      comparisons.value = data.comparisons;
      baseline.value = data.you;
      status.value = 'ready';
    } catch {
      // the adverts still show as they do signed out; nothing about them is logged
      if (request === latest) {
        stop('error');
      }
    }
  };

  if (import.meta.client) {
    // a new search, sign-in or typed figure asks again
    watch(
      () => [
        user.value?.uid,
        options.exact(),
        similarOf(),
        options.overrideSalary?.() ?? null,
        options.title(),
        countryOf(),
        pageSocOf()
      ],
      () => void reload(),
      { immediate: true }
    );
  }

  // a new figure or search keeps the last figures on the cards until the answer comes, rather
  // than flashing the signed-out cards in between
  const active = computed(
    () => status.value === 'ready' || (status.value === 'loading' && baseline.value !== null)
  );
  const compared = (list: JobListing[]): ComparedListing<JobListing>[] =>
    list.map((listing) => ({
      listing,
      comparison: comparisons.value[String(listing.id)] ?? null,
      postedAt: listing.posted_at
    }));
  const view = (list: JobListing[]): ComparedListing<JobListing>[] =>
    sortComparedListings(
      compared(list).filter((item) => matchesJobFilter(item.comparison, filter.value)),
      sortMode.value
    );

  return {
    status,
    active,
    sortMode,
    filter,
    baseline,
    exact: computed(() => view(options.exact())),
    similar: computed(() => view(similarOf())),
    summary: computed(() =>
      summariseJobComparisons(compared([...options.exact(), ...similarOf()]))
    ),
    comparisonFor: (listing) =>
      active.value ? (comparisons.value[String(listing.id)] ?? null) : null,
    reload
  };
};
