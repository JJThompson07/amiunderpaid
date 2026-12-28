// cspell:ignore DENOM COMPL XUDLUSS
import { describe, expect, it } from 'vitest';
import {
  addDays,
  convertCurrency,
  daysBetween,
  formatCurrency,
  isCurrency,
  parseCsvLine,
  parseEcbCsv,
  rateForDisplay,
  rateOnOrBefore
} from '../exchangeRate';

const HEADER =
  'KEY,FREQ,CURRENCY,CURRENCY_DENOM,EXR_TYPE,EXR_SUFFIX,TIME_PERIOD,OBS_VALUE,OBS_STATUS,TITLE_COMPL';
const row = (currency: string, date: string, value: string): string =>
  `EXR.D.${currency}.EUR.SP00.A,D,${currency},EUR,SP00,A,${date},${value},A,"ECB reference exchange rate, ${currency}/Euro, 2.15 pm (C.E.T.)"`;

describe('parseCsvLine', () => {
  it('keeps commas and escaped quotes inside quoted fields', () => {
    expect(parseCsvLine('a,"b, c","say ""hi""",')).toEqual(['a', 'b, c', 'say "hi"', '']);
  });
});

describe('parseEcbCsv', () => {
  it('derives dollars per pound for each date with both currencies, oldest first', () => {
    const csv = [
      HEADER,
      row('GBP', '2026-12-24', '0.83718'),
      row('USD', '2026-12-24', '1.0695'),
      row('GBP', '2026-12-23', '0.8367'),
      row('USD', '2026-12-23', '1.0678'),
      ''
    ].join('\r\n');
    const rates = parseEcbCsv(csv);
    expect(rates.map((r) => r.date)).toEqual(['2026-12-23', '2026-12-24']);
    expect(rates[0]).toEqual({
      date: '2026-12-23',
      usdPerEur: 1.0678,
      gbpPerEur: 0.8367,
      usdPerGbp: 1.0678 / 0.8367
    });
  });

  it('skips a date with only one currency, unknown series and bad values', () => {
    const csv = [
      HEADER,
      row('USD', '2026-12-22', '1.069'),
      row('JPY', '2026-12-23', '160'),
      row('USD', '2026-12-23', 'NaN'),
      row('GBP', '2026-12-23', '0.8367'),
      row('USD', '23 Dec 2026', '1.0678'),
      row('GBP', '2026-12-24', '-1'),
      row('USD', '2026-12-24', '1.0695')
    ].join('\n');
    expect(parseEcbCsv(csv)).toEqual([]);
  });

  it('refuses a response without the columns it reads', () => {
    expect(() => parseEcbCsv('DATE,XUDLUSS\n23 Dec 2026,1.2737')).toThrow();
    expect(() => parseEcbCsv('')).toThrow();
  });
});

describe('conversion', () => {
  it('converts both ways and leaves same-currency amounts alone', () => {
    expect(convertCurrency(95000, 'USD', 'GBP', 1.25)).toBe(76000);
    expect(convertCurrency(76000, 'GBP', 'USD', 1.25)).toBe(95000);
    expect(convertCurrency(500, 'GBP', 'GBP', 1.25)).toBe(500);
  });

  it('gives the per-unit rate for display', () => {
    expect(rateForDisplay('USD', 'GBP', 1.25)).toBe(0.8);
    expect(rateForDisplay('GBP', 'USD', 1.25)).toBe(1.25);
  });

  it('recognises the two currencies', () => {
    expect(isCurrency('USD')).toBe(true);
    expect(isCurrency('EUR')).toBe(false);
    expect(isCurrency(null)).toBe(false);
  });
});

describe('dates', () => {
  const rates = [{ date: '2026-12-22' }, { date: '2026-12-24' }, { date: '2026-12-23' }];

  it('finds the latest rate on or before a date (weekends and holidays fall back)', () => {
    expect(rateOnOrBefore(rates, '2026-12-26')?.date).toBe('2026-12-24');
    expect(rateOnOrBefore(rates, '2026-12-23')?.date).toBe('2026-12-23');
    expect(rateOnOrBefore(rates, '2026-12-01')).toBeNull();
  });

  it('adds days and counts the days between', () => {
    expect(addDays('2026-12-30', 3)).toBe('2027-01-02');
    expect(addDays('2026-12-26', -7)).toBe('2026-12-19');
    expect(daysBetween('2026-12-19', '2026-12-26')).toBe(7);
  });
});

describe('formatCurrency (openspec us-credits)', () => {
  it('formats each currency by its own locale, in whole units by default', () => {
    expect(formatCurrency(142000, 'USD')).toBe('$142,000');
    expect(formatCurrency(58000, 'GBP')).toBe('£58,000');
    expect(formatCurrency(null, 'GBP')).toBe('£0');
  });

  it('shows pence and cents when asked', () => {
    expect(formatCurrency(6.99, 'USD', 2)).toBe('$6.99');
    expect(formatCurrency(5, 'GBP', 2)).toBe('£5.00');
  });
});
