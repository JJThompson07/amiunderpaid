// The dashboard's "Your pay" card (openspec dashboard): the shape `GET /api/account/pay` returns
// and the range bar's maths. Official figures only, worked out on the server from the account.

/** How the figure was found: the engine's `RegionalBasis`, kept here so the client can import it. */
export type ConsumerPayBasis = 'regional' | 'regional-estimated' | 'regional-parent' | 'national';

export type ConsumerPayReady = {
  status: 'ready';
  salary: number;
  typicalPay: number;
  lowerQuarter: number | null;
  upperQuarter: number | null;
  /** `salary - typicalPay`: above typical pay when positive. */
  difference: number;
  jobGroupName: string;
  /** The UK region's name, or `'UK'` for a national figure. */
  areaName: string;
  /** The area saved on the account, for "no regional figure for {area}". */
  accountLocation: string | null;
  basis: ConsumerPayBasis;
  dataYear: number | null;
};

export type ConsumerPayMissingSalary = { status: 'missing_salary' };
export type ConsumerPayMissingJobGroup = { status: 'missing_job_group'; salary: number };

export type ConsumerPayResponse =
  ConsumerPayReady | ConsumerPayMissingSalary | ConsumerPayMissingJobGroup;
export type ConsumerPayStatus = ConsumerPayResponse['status'];

const clampPercent = (value: number): number => Math.min(100, Math.max(0, value));

/**
 * Where the user's dot sits on a lower-quarter to upper-quarter bar, as a percentage, with typical
 * pay always at 50%: each half is scaled on its own, so the dot is on the true side of "Typical"
 * even when the quarters are uneven. Null when the quarters can't draw a bar.
 */
export const payBarPosition = (
  salary: number,
  lowerQuarter: number | null,
  typicalPay: number,
  upperQuarter: number | null
): number | null => {
  if (
    lowerQuarter === null ||
    upperQuarter === null ||
    !(lowerQuarter < typicalPay && typicalPay < upperQuarter)
  ) {
    return null;
  }
  if (salary <= typicalPay) {
    return clampPercent(((salary - lowerQuarter) / (typicalPay - lowerQuarter)) * 50);
  }
  return clampPercent(50 + ((salary - typicalPay) / (upperQuarter - typicalPay)) * 50);
};
