import { describe, expect, it } from 'vitest';
import {
  buildBenchmarkSample,
  compareToNational,
  defaultSampleRegion,
  explorerMapItems,
  explorerValueRange,
  isExplorerSoc
} from '../explorer';
import type { ExplorerRoleResponse } from '../explorer';

describe('isExplorerSoc', () => {
  it.each([
    ['2134', true],
    ['0000', true],
    ['213', false],
    ['21345', false],
    ['abcd', false],
    [' 2134', false],
    [2134, false],
    [null, false],
    [['2134'], false]
  ])('%j → %s', (value, expected) => {
    expect(isExplorerSoc(value)).toBe(expected);
  });
});

const role: ExplorerRoleResponse = {
  mode: 'role',
  soc: '2134',
  title: 'Programmers and software development professionals',
  dataYear: 2026,
  national: { median: 60000, p25: 45000, p75: 78000 },
  regions: [
    {
      gss: 'E12000002',
      name: 'North West',
      median: 52000,
      p25: null,
      p75: null,
      basis: 'regional-estimated'
    },
    { gss: 'E12000007', name: 'London', median: 78629, p25: 60000, p75: 98000, basis: 'regional' },
    { gss: 'S92000003', name: 'Scotland', median: null, p25: null, p75: null, basis: 'national' }
  ]
};

describe('explorerMapItems', () => {
  it('marks a role region estimated only when it has a figure that is not published regional pay', () => {
    expect(explorerMapItems(role)).toEqual([
      { gss: 'E12000002', value: 52000, estimated: true },
      { gss: 'E12000007', value: 78629, estimated: false },
      { gss: 'S92000003', value: null, estimated: false }
    ]);
  });

  it('maps all-roles areas, none estimated', () => {
    expect(
      explorerMapItems({
        mode: 'all',
        dataYear: 2026,
        nationalMedian: 39039,
        areas: { E06000001: 31000 }
      })
    ).toEqual([{ gss: 'E06000001', value: 31000, estimated: false }]);
  });
});

describe('explorerValueRange', () => {
  it('spans the values present', () => {
    expect(explorerValueRange(explorerMapItems(role))).toEqual({ min: 52000, max: 78629 });
  });

  it('is null with no values', () => {
    expect(explorerValueRange([{ gss: 'N92000002', value: null, estimated: false }])).toBeNull();
    expect(explorerValueRange([])).toBeNull();
  });
});

describe('buildBenchmarkSample', () => {
  it('builds the request and a response shaped like /v1/benchmark', () => {
    expect(buildBenchmarkSample(role, 'E12000007')).toEqual({
      url: 'https://api.benchmarkmyrole.com/v1/benchmark?soc=2134&location=London',
      body: {
        data: {
          role: { soc: '2134', title: 'Programmers and software development professionals' },
          location: { name: 'London', gss: 'E12000007', region: 'London' },
          pay: {
            national: { median: 60000, p25: 45000, p75: 78000 },
            regional: { p25: 60000, median: 78629, p75: 98000 },
            regionalBasis: 'regional'
          }
        },
        meta: { dataYear: 2026 }
      }
    });
  });

  it('has no regional block for a region without a figure, and encodes the place name', () => {
    const sample = buildBenchmarkSample(role, 'S92000003');
    expect(sample?.body).toMatchObject({
      data: { pay: { regional: null, regionalBasis: 'national' } }
    });
    expect(buildBenchmarkSample(role, 'E12000002')?.url).toContain('location=North+West');
  });

  it('is null for a region not in the response', () => {
    expect(buildBenchmarkSample(role, 'N92000002')).toBeNull();
  });
});

describe('defaultSampleRegion', () => {
  it('prefers London with a figure', () => {
    expect(defaultSampleRegion(role)).toBe('E12000007');
  });

  it('falls back to the first region with a figure, then the first region, then none', () => {
    const noLondon = { ...role, regions: role.regions.filter((r) => r.gss !== 'E12000007') };
    expect(defaultSampleRegion(noLondon)).toBe('E12000002');
    const empty = { ...role, regions: [role.regions[2]!] };
    expect(defaultSampleRegion(empty)).toBe('S92000003');
    expect(defaultSampleRegion({ ...role, regions: [] })).toBeNull();
  });
});

describe('compareToNational', () => {
  it('gives the whole-percent difference above or below the UK median', () => {
    expect(compareToNational(59000, 50000)).toEqual({ direction: 'above', percent: 18 });
    expect(compareToNational(44000, 50000)).toEqual({ direction: 'below', percent: 12 });
  });

  it('calls a difference that rounds to 0% the same', () => {
    expect(compareToNational(50200, 50000)).toEqual({ direction: 'same', percent: 0 });
    expect(compareToNational(49800, 50000)).toEqual({ direction: 'same', percent: 0 });
    expect(compareToNational(50000, 50000)).toEqual({ direction: 'same', percent: 0 });
  });
});
