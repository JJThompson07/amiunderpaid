import { compareByEmployment, socEmployment } from '../socEmployment';
import type * as EmploymentData from '../socEmployment.data';
import { describe, expect, it, vi } from 'vitest';

vi.mock('../socEmployment.data', () => ({
  UK_SOC_EMPLOYMENT: { '1137': 156696, '2134': 515847, '9999': 515847 },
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
