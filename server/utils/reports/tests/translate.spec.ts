import { describe, expect, it } from 'vitest';
import { serverTranslate, serverTranslateFor } from '../translate';

describe('serverTranslate', () => {
  it('reads the en-GB account strings and fills in named values', () => {
    expect(
      serverTranslate('account.reports.pdf.prepared-for', { name: 'Sam', date: '1 Jan 2027' })
    ).toBe('Prepared for Sam · 1 Jan 2027');
  });

  it('leaves a value it was not given in place', () => {
    expect(serverTranslate('account.reports.pdf.prepared-for', { name: 'Sam' })).toBe(
      'Prepared for Sam · {date}'
    );
  });

  it('picks the plural form by count, like vue-i18n', () => {
    const key = 'account.cv-score.highlights.skills_matched';
    expect(serverTranslate(key, { count: 1 }, 1)).toContain('1 skill that');
    expect(serverTranslate(key, { count: 3 }, 3)).toContain('3 skills that');
    expect(serverTranslate(key, { count: 3 })).toContain('skill that');
  });

  it('answers an unknown or non-text key with the key itself', () => {
    expect(serverTranslate('account.reports.nope')).toBe('account.reports.nope');
    expect(serverTranslate('account.reports.pdf')).toBe('account.reports.pdf');
    expect(serverTranslate('account.reports.brand.deeper')).toBe('account.reports.brand.deeper');
  });

  it('reads the en-US strings for a US account, and en-GB for a UK one', () => {
    expect(serverTranslateFor('usa')('account.reports.path.pdf.requirement')).toContain('license');
    expect(serverTranslateFor('uk')('account.reports.path.pdf.requirement')).toContain('licence');
    expect(serverTranslateFor('usa')('account.reports.pdf.footer-summary')).toContain('.com');
    expect(serverTranslate('account.reports.pdf.footer-summary')).toContain('.co.uk');
  });
});
