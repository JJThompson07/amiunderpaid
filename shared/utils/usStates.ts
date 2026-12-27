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
};

const STATES: readonly (readonly [string, string])[] = [
  ['AL', 'Alabama'],
  ['AK', 'Alaska'],
  ['AZ', 'Arizona'],
  ['AR', 'Arkansas'],
  ['CA', 'California'],
  ['CO', 'Colorado'],
  ['CT', 'Connecticut'],
  ['DE', 'Delaware'],
  ['DC', 'District of Columbia'],
  ['FL', 'Florida'],
  ['GA', 'Georgia'],
  ['HI', 'Hawaii'],
  ['ID', 'Idaho'],
  ['IL', 'Illinois'],
  ['IN', 'Indiana'],
  ['IA', 'Iowa'],
  ['KS', 'Kansas'],
  ['KY', 'Kentucky'],
  ['LA', 'Louisiana'],
  ['ME', 'Maine'],
  ['MD', 'Maryland'],
  ['MA', 'Massachusetts'],
  ['MI', 'Michigan'],
  ['MN', 'Minnesota'],
  ['MS', 'Mississippi'],
  ['MO', 'Missouri'],
  ['MT', 'Montana'],
  ['NE', 'Nebraska'],
  ['NV', 'Nevada'],
  ['NH', 'New Hampshire'],
  ['NJ', 'New Jersey'],
  ['NM', 'New Mexico'],
  ['NY', 'New York'],
  ['NC', 'North Carolina'],
  ['ND', 'North Dakota'],
  ['OH', 'Ohio'],
  ['OK', 'Oklahoma'],
  ['OR', 'Oregon'],
  ['PA', 'Pennsylvania'],
  ['RI', 'Rhode Island'],
  ['SC', 'South Carolina'],
  ['SD', 'South Dakota'],
  ['TN', 'Tennessee'],
  ['TX', 'Texas'],
  ['UT', 'Utah'],
  ['VT', 'Vermont'],
  ['VA', 'Virginia'],
  ['WA', 'Washington'],
  ['WV', 'West Virginia'],
  ['WI', 'Wisconsin'],
  ['WY', 'Wyoming']
];

/** The 50 states and DC, alphabetical by name. */
export const US_STATES: readonly UsState[] = STATES.map(([abbr, name]) => ({
  code: `US-${abbr}`,
  name
}));

export const US_STATE_BY_CODE: ReadonlyMap<string, UsState> = new Map(
  US_STATES.map((state) => [state.code, state])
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
