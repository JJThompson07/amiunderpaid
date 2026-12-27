// The nine Census divisions and their BLS CPI-U series (openspec us-take-home-living, design §1.1;
// series checked against the BLS API 2026-12-27, pre-flight 0.3). US inflation is shown for the
// division a state is in: BLS publishes no CPI for single states, and the division is the closest
// it gets. Every series is all items, not seasonally adjusted, Dec 2017 = 100.

import { US_STATE_BY_CODE } from './usStates';

export type UsDivision = {
  /** The BLS series id, e.g. `CUUR0490SA0`; also the division's id here. */
  id: string;
  name: string;
  /** `US-` state codes in the division, alphabetical by USPS code. */
  states: readonly string[];
};

const DIVISIONS: readonly (readonly [string, string, string])[] = [
  ['CUUR0110SA0', 'New England', 'CT ME MA NH RI VT'],
  ['CUUR0120SA0', 'Middle Atlantic', 'NJ NY PA'],
  ['CUUR0230SA0', 'East North Central', 'IL IN MI OH WI'],
  ['CUUR0240SA0', 'West North Central', 'IA KS MN MO NE ND SD'],
  ['CUUR0350SA0', 'South Atlantic', 'DE DC FL GA MD NC SC VA WV'],
  ['CUUR0360SA0', 'East South Central', 'AL KY MS TN'],
  ['CUUR0370SA0', 'West South Central', 'AR LA OK TX'],
  ['CUUR0480SA0', 'Mountain', 'AZ CO ID MT NV NM UT WY'],
  ['CUUR0490SA0', 'Pacific', 'AK CA HI OR WA']
];

export const US_DIVISIONS: readonly UsDivision[] = DIVISIONS.map(([id, name, abbrs]) => ({
  id,
  name,
  states: abbrs
    .split(' ')
    .map((abbr) => `US-${abbr}`)
    .sort()
}));

const BY_ID: ReadonlyMap<string, UsDivision> = new Map(US_DIVISIONS.map((d) => [d.id, d]));
const BY_STATE: ReadonlyMap<string, UsDivision> = new Map(
  US_DIVISIONS.flatMap((d) => d.states.map((state) => [state, d] as const))
);

/** The division a `US-` state code is in, or null for anything else. */
export const divisionForState = (stateCode: string | null | undefined): UsDivision | null =>
  (stateCode && BY_STATE.get(stateCode)) || null;

export const divisionById = (id: string | null | undefined): UsDivision | null =>
  (id && BY_ID.get(id)) || null;

/** The division's state names, e.g. `Alaska, California, Hawaii, Oregon and Washington`. */
export const divisionStateNames = (division: UsDivision): string[] =>
  division.states.map((code) => US_STATE_BY_CODE.get(code)!.name);
