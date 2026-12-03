import {
  compareByEmployment,
  compareSynonymGroups,
  groupNamesTitle,
  socEmployment
} from '../socEmployment';
import type * as EmploymentData from '../socEmployment.data';
import { describe, expect, it, vi } from 'vitest';

vi.mock('../socEmployment.data', () => ({
  UK_SOC_EMPLOYMENT: {
    '1137': 156696,
    '2134': 515847,
    '2421': 205845,
    '4122': 415938,
    '9999': 515847
  },
  US_SOC_EMPLOYMENT: { '15-1252': 1687890, '11-3021': 670600 }
}));

describe('socEmployment', () => {
  it('looks a code up in its own country', () => {
    expect(socEmployment('UK', '2134')).toBe(515847);
    expect(socEmployment('USA', '15-1252')).toBe(1687890);
    expect(socEmployment('USA', '2134')).toBeNull();
  });

  it('returns null for a code with no counted employment', () => {
    expect(socEmployment('UK', '0000')).toBeNull();
    expect(socEmployment('UK', 'toString')).toBeNull();
    expect(socEmployment('USA', 'constructor')).toBeNull();
  });
});

describe('compareByEmployment', () => {
  it('puts the most employed code first', () => {
    expect(['1137', '2134'].sort(compareByEmployment('UK'))).toEqual(['2134', '1137']);
    expect(['11-3021', '15-1252'].sort(compareByEmployment('USA'))).toEqual(['15-1252', '11-3021']);
  });

  it('puts codes without a figure last, whatever their code', () => {
    expect(['0001', '1137'].sort(compareByEmployment('UK'))).toEqual(['1137', '0001']);
    expect(['1137', '0001'].sort(compareByEmployment('UK'))).toEqual(['1137', '0001']);
  });

  it('orders equal figures, and two missing ones, by code', () => {
    expect(['9999', '2134'].sort(compareByEmployment('UK'))).toEqual(['2134', '9999']);
    expect(['0002', '0001'].sort(compareByEmployment('UK'))).toEqual(['0001', '0002']);
  });
});

describe('groupNamesTitle', () => {
  it('matches every word of the title against the name, ignoring plurals and case', () => {
    expect(groupNamesTitle('Chartered and certified accountants', 'accountant')).toBe(true);
    expect(groupNamesTitle('Medical secretaries', 'medical secretary')).toBe(true);
    expect(groupNamesTitle('Other nursing professionals', 'nurse')).toBe(true);
    expect(groupNamesTitle('Secondary education teaching professionals', 'teacher')).toBe(true);
  });

  it('does not let short words match the letters of "n.e.c."', () => {
    expect(groupNamesTitle('Nursing professionals n.e.c.', 'er nurse')).toBe(false);
    expect(groupNamesTitle('Information technology directors n.e.c.', 'er')).toBe(false);
    expect(groupNamesTitle('Children nursing professionals n.e.c.', "children's nurse")).toBe(
      false
    );
  });

  it('needs every word, and at least one', () => {
    expect(
      groupNamesTitle('Programmers and software development professionals', 'software engineer')
    ).toBe(false);
    expect(groupNamesTitle('Book-keepers, payroll managers and wages clerks', 'accountant')).toBe(
      false
    );
    expect(groupNamesTitle('Artists', ' - ')).toBe(false);
  });
});

describe('compareSynonymGroups', () => {
  it('puts a group named after the title before a more employed one', () => {
    const groups = [
      { code: '4122', name: 'Book-keepers, payroll managers and wages clerks' },
      { code: '2421', name: 'Chartered and certified accountants' }
    ];
    expect(groups.sort(compareSynonymGroups('UK', 'accountant')).map(({ code }) => code)).toEqual([
      '2421',
      '4122'
    ]);
  });

  it('falls back to employment when no group, or several, are named after the title', () => {
    const groups = [
      { code: '1137', name: 'IT directors' },
      { code: '2134', name: 'Programmers' }
    ];
    expect(
      groups.sort(compareSynonymGroups('UK', 'software engineer')).map(({ code }) => code)
    ).toEqual(['2134', '1137']);
    const named = [
      { code: '1137', name: 'Engineers' },
      { code: '2134', name: 'Engineers' }
    ];
    expect(named.sort(compareSynonymGroups('UK', 'engineer')).map(({ code }) => code)).toEqual([
      '2134',
      '1137'
    ]);
  });
});

describe('the generated table', () => {
  it('ranks programmers (2134) above IT directors (1137) and covers every UK unit group', async () => {
    const real = await vi.importActual<typeof EmploymentData>('../socEmployment.data');
    expect(real.UK_SOC_EMPLOYMENT['2134']!).toBeGreaterThan(real.UK_SOC_EMPLOYMENT['1137']!);
    expect(Object.keys(real.UK_SOC_EMPLOYMENT).filter((code) => code.length === 4)).toHaveLength(
      412
    );
    expect(real.US_SOC_EMPLOYMENT['15-1252']).toBe(1687890);
  });
});
