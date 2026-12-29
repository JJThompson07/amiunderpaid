import { describe, expect, it } from 'vitest';
import {
  carryOverKey,
  formatGain,
  formatPayChange,
  PATH_SHADES,
  pathReasonText,
  RATING_CLASSES,
  routeSummary
} from '../pathsView';

const t = (key: string, params?: Record<string, unknown>): string =>
  params ? `${key}(${JSON.stringify(params)})` : key;

describe('pathsView', () => {
  it('has a shade for every level and a class for every rating', () => {
    expect(PATH_SHADES).toHaveLength(5);
    expect(PATH_SHADES[4]!.box).toContain('bg-primary-800');
    expect(Object.keys(RATING_CLASSES)).toEqual(['strong', 'good', 'possible']);
  });

  it('says how well skills carry over by the weakest move', () => {
    expect(carryOverKey(0.3)).toBe('well');
    expect(carryOverKey(0.2)).toBe('carry');
    expect(carryOverKey(0.19)).toBe('some');
  });

  it('builds the reason line from the skills and the pay against theirs', () => {
    expect(pathReasonText({ weakestOverlap: 0.32, gainOverUserPct: 0.64 }, t)).toBe(
      'account.paths.reason.well · account.paths.reason.pay-up({"pct":64})'
    );
    expect(pathReasonText({ weakestOverlap: 0.25, gainOverUserPct: -0.1 }, t)).toBe(
      'account.paths.reason.carry · account.paths.reason.pay-down({"pct":10})'
    );
    expect(pathReasonText({ weakestOverlap: 0.1, gainOverUserPct: 0.001 }, t)).toBe(
      'account.paths.reason.some · account.paths.reason.pay-same'
    );
    expect(pathReasonText({ weakestOverlap: 0.1, gainOverUserPct: null }, t)).toBe(
      'account.paths.reason.some'
    );
  });

  it('formats a step change and the end gain, rounded, with the same pay as same', () => {
    expect(formatPayChange(4520, 'GBP', t)).toBe('+£4,500');
    expect(formatPayChange(-1230, 'USD', t)).toBe('−$1,200');
    expect(formatPayChange(300, 'GBP', t)).toBe('account.paths.step.same');
    expect(formatPayChange(null, 'GBP', t)).toBe('');
    expect(formatGain(58000, 46000, 'GBP', t)).toBe('+£12,000');
    expect(formatGain(40000, 46000, 'GBP', t)).toBe('−£6,000');
    expect(formatGain(46200, 46000, 'GBP', t)).toBe('account.paths.row.about-same');
    expect(formatGain(null, 46000, 'GBP', t)).toBe('');
    expect(formatGain(50000, null, 'GBP', t)).toBe('');
  });

  it('shortens a route of more than three moves to the first, a count and the end', () => {
    const steps = ['A', 'B', 'C', 'D', 'E'].map((title) => ({ title }));
    expect(routeSummary(steps)).toEqual([
      { kind: 'step', title: 'A', end: false },
      { kind: 'more', count: 3 },
      { kind: 'step', title: 'E', end: true }
    ]);
    expect(routeSummary(steps.slice(0, 2))).toEqual([
      { kind: 'step', title: 'A', end: false },
      { kind: 'step', title: 'B', end: true }
    ]);
  });
});
