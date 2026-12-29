// Display helpers for Define Your Path (openspec define-your-path, Phase 6b): the pay shading of
// each step, the rating pill, the reason line and a long route's short form. The server returns
// exact figures; money is rounded here for display only.
import type { CareerPathStepView, CareerPathView, PathRatingLabel } from '~~/shared/utils/skills';
import { formatMoney } from './moneyAndPlaceView';

type Translate = (key: string, params?: Record<string, unknown>) => string;
type Currency = 'GBP' | 'USD';

/** Within this of the pay before, a step reads as the same pay. */
export const SAME_PAY = 500;

/**
 * Each pay shade (`payShadeLevel`) as static classes, so Tailwind sees them: the step's box, its
 * muted text, and its marker on the closed row. Plain for the same pay or less, darkest primary at
 * the best-paid step among the free paths (the approved mock-up).
 */
export const PATH_SHADES: readonly { box: string; muted: string; mark: string }[] = [
  {
    box: 'border-slate-200 bg-white text-slate-900',
    muted: 'text-slate-500',
    mark: 'bg-slate-200'
  },
  {
    box: 'border-primary-100 bg-primary-50 text-slate-900',
    muted: 'text-primary-700',
    mark: 'bg-primary-100'
  },
  {
    box: 'border-primary-200 bg-primary-100 text-slate-900',
    muted: 'text-primary-800',
    mark: 'bg-primary-300'
  },
  // primary-700, not 600: white and primary-100 text on 600 fall below WCAG AA (4.35:1)
  {
    box: 'border-primary-700 bg-primary-700 text-white',
    muted: 'text-primary-100',
    mark: 'bg-primary-600'
  },
  {
    box: 'border-primary-800 bg-primary-800 text-white',
    muted: 'text-primary-200',
    mark: 'bg-primary-800'
  }
];

export const RATING_CLASSES: Record<PathRatingLabel, string> = {
  strong: 'bg-positive-100 text-positive-700',
  good: 'bg-secondary-100 text-secondary-700',
  possible: 'bg-warning-100 text-warning-800'
};

/** How well the weakest move's skills carry over, as the reason line's first half. */
export const carryOverKey = (weakestOverlap: number): 'well' | 'carry' | 'some' =>
  weakestOverlap >= 0.3 ? 'well' : weakestOverlap >= 0.2 ? 'carry' : 'some';

/** "Skills carry over well · pay up 64%": the skills, then the end pay against theirs. */
export const pathReasonText = (
  path: Pick<CareerPathView, 'weakestOverlap' | 'gainOverUserPct'>,
  t: Translate
): string => {
  const skills = t(`account.paths.reason.${carryOverKey(path.weakestOverlap)}`);
  const gain = path.gainOverUserPct;
  if (gain === null) {
    return skills;
  }
  const pct = Math.round(Math.abs(gain) * 100);
  const pay =
    pct === 0
      ? t('account.paths.reason.pay-same')
      : t(`account.paths.reason.${gain > 0 ? 'pay-up' : 'pay-down'}`, { pct });
  return `${skills} · ${pay}`;
};

/** A change in pay: "+£4,500", "−£1,200", or "same" within `SAME_PAY`; empty with no figure. */
export const formatPayChange = (
  change: number | null,
  currency: Currency,
  t: Translate
): string => {
  if (change === null) {
    return '';
  }
  if (Math.abs(change) < SAME_PAY) {
    return t('account.paths.step.same');
  }
  return `${change > 0 ? '+' : '−'}${formatMoney(Math.abs(change), 100, currency)}`;
};

/** End pay against their own pay, for the closed row: "+£12,000" or "about the same". */
export const formatGain = (
  endPay: number | null,
  userPay: number | null,
  currency: Currency,
  t: Translate
): string => {
  if (endPay === null || userPay === null) {
    return '';
  }
  const gain = endPay - userPay;
  return Math.abs(gain) < SAME_PAY
    ? t('account.paths.row.about-same')
    : `${gain > 0 ? '+' : '−'}${formatMoney(Math.abs(gain), 100, currency)}`;
};

export type RoutePart =
  { kind: 'step'; title: string; end: boolean } | { kind: 'more'; count: number };

/** A closed row's route: every step, or for more than three moves the first, "+N more" and the end. */
export const routeSummary = (steps: readonly Pick<CareerPathStepView, 'title'>[]): RoutePart[] => {
  const last = steps.length - 1;
  if (steps.length > 3) {
    return [
      { kind: 'step', title: steps[0]!.title, end: false },
      { kind: 'more', count: steps.length - 2 },
      { kind: 'step', title: steps[last]!.title, end: true }
    ];
  }
  return steps.map((step, index) => ({ kind: 'step', title: step.title, end: index === last }));
};
