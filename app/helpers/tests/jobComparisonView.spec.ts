import { describe, expect, it } from 'vitest';
import type { AdvertComparison } from '../../../shared/utils/jobComparison';
import { advertCardFigures, formatSignedCurrency, parseTypedSalary } from '../jobComparisonView';

// the key and its params, so each test can see exactly what was asked for
const t = (key: string, params?: Record<string, unknown>): string =>
  params ? `${key}${JSON.stringify(params)}` : key;

const comparison = (overrides: Partial<AdvertComparison> = {}): AdvertComparison => ({
  placeKind: 'region',
  advertCountry: 'uk',
  homeCurrency: 'GBP',
  advertCurrency: 'GBP',
  regionGss: 'E12000002',
  regionName: 'North West',
  isMove: true,
  hourlyRate: null,
  takeHomeReason: null,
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

describe('formatSignedCurrency', () => {
  it('shows a sign, a true minus and no "-£0", in pounds or dollars', () => {
    expect(formatSignedCurrency(310.4, 'GBP')).toBe('+£310');
    expect(formatSignedCurrency(-1400, 'GBP')).toBe('\u2212£1,400');
    expect(formatSignedCurrency(0.3, 'GBP')).toBe('£0');
    expect(formatSignedCurrency(-0.3, 'GBP')).toBe('£0');
    expect(formatSignedCurrency(2600.6, 'USD')).toBe('+$2,601');
    expect(formatSignedCurrency(-260, 'USD')).toBe('\u2212$260');
  });
});

describe('advertCardFigures', () => {
  it('builds the band and three rows for a move', () => {
    const figures = advertCardFigures(comparison(), t);
    expect(figures.band).toEqual({
      value: '+£186',
      unit: 'card.role.compare.take-home',
      tone: 'positive',
      reason: null
    });
    expect(figures.hourlyNote).toBeNull();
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

describe('advertCardFigures in dollars and across countries (us-job-comparisons)', () => {
  const us = (overrides: Partial<AdvertComparison> = {}): AdvertComparison =>
    comparison({
      advertCountry: 'usa',
      homeCurrency: 'USD',
      advertCurrency: 'USD',
      regionGss: 'US-TX',
      regionName: 'Texas',
      advertPay: 150000,
      payDiffAnnual: 8000,
      takeHomeDiffMonthly: 612.5,
      afterRentDiffMonthly: 1200,
      typicalAnnual: 130000,
      typicalRegionName: 'Texas',
      typicalDiffAnnual: 20000,
      ...overrides
    });

  it('formats every figure in dollars for someone in the US', () => {
    const figures = advertCardFigures(us(), t);
    expect(figures.band).toMatchObject({ value: '+$613', tone: 'positive' });
    expect(figures.rows[0]).toMatchObject({
      value: '+$8,000',
      note: 'card.role.compare.pay-note{"salary":"$142,000"}'
    });
    expect(figures.rows[2]!.note).toBe(
      'card.role.compare.typical-in{"amount":"$130,000","region":"Texas"}'
    );
  });

  it('labels the US-wide typical figure', () => {
    const figures = advertCardFigures(us({ typicalNational: true, typicalRegionName: null }), t);
    expect(figures.rows[2]!.note).toBe('card.role.compare.typical-us{"amount":"$130,000"}');
  });

  it('shows a US advert in pounds for someone in the UK, with the hourly rate in dollars', () => {
    const figures = advertCardFigures(
      us({ homeCurrency: 'GBP', advertPay: 99840, payDiffAnnual: 41840, hourlyRate: 60 }),
      t
    );
    expect(figures.rows[0]).toMatchObject({
      value: '+£41,840',
      note: 'card.role.compare.pay-note{"salary":"£58,000"}'
    });
    expect(figures.hourlyNote).toBe('card.role.compare.hourly-note{"rate":"$60"}');
    expect(advertCardFigures(us({ hourlyRate: 25.5 }), t).hourlyNote).toBe(
      'card.role.compare.hourly-note{"rate":"$25.50"}'
    );
    expect(advertCardFigures(comparison({ hourlyRate: 14.999 }), t).hourlyNote).toBe(
      'card.role.compare.hourly-note{"rate":"£15"}'
    );
  });

  it('shows "–" with the US reason when an other-country advert has no place', () => {
    const figures = advertCardFigures(
      us({
        homeCurrency: 'GBP',
        placeKind: 'unresolved',
        isMove: null,
        takeHomeDiffMonthly: null,
        takeHomeReason: 'unplaced',
        afterRentDiffMonthly: null,
        afterRentReason: 'unplaced'
      }),
      t
    );
    expect(figures.band).toEqual({
      value: '–',
      unit: 'card.role.compare.take-home',
      tone: 'missing',
      reason: 'card.role.compare.reason.unplaced_us'
    });
    expect(figures.rows[1]!.note).toBe('card.role.compare.reason.unplaced_us');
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
