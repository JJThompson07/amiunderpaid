import { describe, expect, it } from 'vitest';
import type { AdvertComparison } from '../../../shared/utils/jobComparison';
import { advertCardFigures, formatSignedPounds, parseTypedSalary } from '../jobComparisonView';

// the key and its params, so each test can see exactly what was asked for
const t = (key: string, params?: Record<string, unknown>): string =>
  params ? `${key}${JSON.stringify(params)}` : key;

const comparison = (overrides: Partial<AdvertComparison> = {}): AdvertComparison => ({
  placeKind: 'region',
  regionGss: 'E12000002',
  regionName: 'North West',
  isMove: true,
  advertPay: 62000,
  takeHomeDiffMonthly: 186.4,
  payDiffAnnual: 4000,
  afterRentDiffMonthly: 1426.2,
  afterRentReason: null,
  typicalAnnual: 48000,
  typicalNational: false,
  typicalRegionName: 'North West',
  typicalDiffAnnual: 14000,
  typicalReason: null,
  ...overrides
});

describe('formatSignedPounds', () => {
  it('shows a sign, a true minus and no "-£0"', () => {
    expect(formatSignedPounds(310.4)).toBe('+£310');
    expect(formatSignedPounds(-1400)).toBe('\u2212£1,400');
    expect(formatSignedPounds(0.3)).toBe('£0');
    expect(formatSignedPounds(-0.3)).toBe('£0');
  });
});

describe('advertCardFigures', () => {
  it('builds the band and three rows for a move', () => {
    const figures = advertCardFigures(comparison(), t);
    expect(figures.band).toEqual({
      value: '+£186',
      unit: 'card.role.compare.take-home',
      tone: 'positive'
    });
    expect(figures.rows).toEqual([
      {
        key: 'pay',
        label: 'card.role.compare.pay',
        value: '+£4,000',
        unit: 'card.role.compare.per-year',
        note: 'card.role.compare.pay-note{"salary":"£58,000"}',
        tone: 'positive'
      },
      {
        key: 'after-rent',
        label: 'card.role.compare.after-rent',
        value: '+£1,426',
        unit: 'card.role.compare.per-month',
        note: 'card.role.compare.after-rent-move{"region":"North West"}',
        tone: 'positive'
      },
      {
        key: 'typical',
        label: 'card.role.compare.typical',
        value: '+£14,000',
        unit: 'card.role.compare.per-year',
        note: 'card.role.compare.typical-in{"amount":"£48,000","region":"North West"}',
        tone: 'positive'
      }
    ]);
  });

  it('colours a pay cut red and says "same rent" when there is no move', () => {
    const figures = advertCardFigures(
      comparison({
        isMove: false,
        takeHomeDiffMonthly: -140,
        payDiffAnnual: -2000,
        afterRentDiffMonthly: -140
      }),
      t
    );
    expect(figures.band.tone).toBe('negative');
    expect(figures.rows[0]).toMatchObject({ value: '\u2212£2,000', tone: 'negative' });
    expect(figures.rows[1]).toMatchObject({ note: 'card.role.compare.after-rent-same' });
  });

  it('shows a neutral band and "Same as typical" for equal pay', () => {
    const figures = advertCardFigures(
      comparison({ takeHomeDiffMonthly: 0.2, payDiffAnnual: 0, typicalDiffAnnual: 0 }),
      t
    );
    expect(figures.band).toMatchObject({ value: '£0', tone: 'neutral' });
    expect(figures.rows[0]).toMatchObject({ value: '£0', tone: 'neutral' });
    expect(figures.rows[2]).toMatchObject({
      value: 'card.role.compare.same-typical',
      unit: '',
      tone: 'neutral'
    });
  });

  it('labels the UK-wide typical figure', () => {
    const figures = advertCardFigures(
      comparison({ typicalNational: true, typicalRegionName: null, typicalAnnual: 52000 }),
      t
    );
    expect(figures.rows[2]!.note).toBe('card.role.compare.typical-uk{"amount":"£52,000"}');
  });

  it('shows "–" with the reason for each missing figure', () => {
    const figures = advertCardFigures(
      comparison({
        placeKind: 'unresolved',
        isMove: null,
        afterRentDiffMonthly: null,
        afterRentReason: 'unplaced',
        typicalAnnual: null,
        typicalDiffAnnual: null,
        typicalReason: 'no_match'
      }),
      t
    );
    expect(figures.rows[1]).toMatchObject({
      value: '–',
      unit: '',
      tone: 'missing',
      note: 'card.role.compare.reason.unplaced'
    });
    expect(figures.rows[2]).toMatchObject({
      value: '–',
      note: 'card.role.compare.reason.no_match'
    });
  });

  it('falls back to the no-figure reason when none is given', () => {
    const figures = advertCardFigures(
      comparison({ typicalAnnual: null, typicalDiffAnnual: null, typicalReason: null }),
      t
    );
    expect(figures.rows[2]!.note).toBe('card.role.compare.reason.no_figure');
  });
});

describe('parseTypedSalary', () => {
  it.each([
    ['65000', 65000],
    ['£65,000', 65000],
    ['$200,000', 200000],
    ['$95k', 95000],
    [' 65k ', 65000],
    ['52.5K', 52500],
    ['41000.4', 41000]
  ])('reads %j as %d', (input, expected) => {
    expect(parseTypedSalary(input)).toBe(expected);
  });

  it.each(['', '£', 'abc', '0', '-5000', '20000000', 'k'])('refuses %j', (input) => {
    expect(parseTypedSalary(input)).toBeNull();
  });
});
