// The US places a consumer can choose (openspec us-accounts-profile, Josh 2026-12-26): the 50
// states and the District of Columbia. BLS pay is held by state only (54 places in production,
// checked 2026-12-26); Puerto Rico, Guam and the US Virgin Islands are left out because they have
// their own tax systems and US rent and house price data usually doesn't cover them.
// Codes are `US-` plus the USPS abbreviation, so they can never collide with a UK GSS code.

export type UsState = {
  /** `US-` + USPS code, e.g. `US-CA`. */
  code: string;
  /** Display name, e.g. `California`; lower-cased it's the BLS `searchLocation`. */
  name: string;
  /** Two-digit Census FIPS code, e.g. `06`; the Census summary files key states by it. */
  fips: string;
};

const STATES: readonly (readonly [string, string, string])[] = [
  ['AL', 'Alabama', '01'],
  ['AK', 'Alaska', '02'],
  ['AZ', 'Arizona', '04'],
  ['AR', 'Arkansas', '05'],
  ['CA', 'California', '06'],
  ['CO', 'Colorado', '08'],
  ['CT', 'Connecticut', '09'],
  ['DE', 'Delaware', '10'],
  ['DC', 'District of Columbia', '11'],
  ['FL', 'Florida', '12'],
  ['GA', 'Georgia', '13'],
  ['HI', 'Hawaii', '15'],
  ['ID', 'Idaho', '16'],
  ['IL', 'Illinois', '17'],
  ['IN', 'Indiana', '18'],
  ['IA', 'Iowa', '19'],
  ['KS', 'Kansas', '20'],
  ['KY', 'Kentucky', '21'],
  ['LA', 'Louisiana', '22'],
  ['ME', 'Maine', '23'],
  ['MD', 'Maryland', '24'],
  ['MA', 'Massachusetts', '25'],
  ['MI', 'Michigan', '26'],
  ['MN', 'Minnesota', '27'],
  ['MS', 'Mississippi', '28'],
  ['MO', 'Missouri', '29'],
  ['MT', 'Montana', '30'],
  ['NE', 'Nebraska', '31'],
  ['NV', 'Nevada', '32'],
  ['NH', 'New Hampshire', '33'],
  ['NJ', 'New Jersey', '34'],
  ['NM', 'New Mexico', '35'],
  ['NY', 'New York', '36'],
  ['NC', 'North Carolina', '37'],
  ['ND', 'North Dakota', '38'],
  ['OH', 'Ohio', '39'],
  ['OK', 'Oklahoma', '40'],
  ['OR', 'Oregon', '41'],
  ['PA', 'Pennsylvania', '42'],
  ['RI', 'Rhode Island', '44'],
  ['SC', 'South Carolina', '45'],
  ['SD', 'South Dakota', '46'],
  ['TN', 'Tennessee', '47'],
  ['TX', 'Texas', '48'],
  ['UT', 'Utah', '49'],
  ['VT', 'Vermont', '50'],
  ['VA', 'Virginia', '51'],
  ['WA', 'Washington', '53'],
  ['WV', 'West Virginia', '54'],
  ['WI', 'Wisconsin', '55'],
  ['WY', 'Wyoming', '56']
];

/** The 50 states and DC, alphabetical by name. */
export const US_STATES: readonly UsState[] = STATES.map(([abbr, name, fips]) => ({
  code: `US-${abbr}`,
  name,
  fips
}));

export const US_STATE_BY_CODE: ReadonlyMap<string, UsState> = new Map(
  US_STATES.map((state) => [state.code, state])
);

const BY_FIPS: ReadonlyMap<string, UsState> = new Map(
  US_STATES.map((state) => [state.fips, state])
);

const BY_NAME: ReadonlyMap<string, UsState> = new Map(
  US_STATES.map((state) => [state.name.toLowerCase(), state])
);

/** Whether `value` is one of the 51 codes. */
export const isUsStateCode = (value: unknown): value is string =>
  typeof value === 'string' && US_STATE_BY_CODE.has(value);

export const usStateByCode = (code: string | null | undefined): UsState | null =>
  (code && US_STATE_BY_CODE.get(code)) || null;

/** A state by its name, any case, ignoring surrounding space (e.g. a salary page's location). */
export const usStateByName = (name: string | null | undefined): UsState | null =>
  (name && BY_NAME.get(name.trim().toLowerCase())) || null;

/**
 * A state by its USPS code, e.g. `CA` in a job advert's "Austin, TX" (openspec us-job-comparisons).
 * Upper case only, so words such as "in", "or" or "me" in an advert's place name never match.
 */
export const usStateByAbbr = (abbr: string | null | undefined): UsState | null => {
  const value = abbr?.trim() ?? '';
  return /^[A-Z]{2}$/.test(value) ? usStateByCode(`US-${value}`) : null;
};

/** A state by its two-digit FIPS code; Puerto Rico (`72`) and unknown codes give null. */
export const usStateByFips = (fips: string | null | undefined): UsState | null =>
  (fips && BY_FIPS.get(fips)) || null;
