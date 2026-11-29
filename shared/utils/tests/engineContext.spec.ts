import { describe, expect, it } from 'vitest';
import { buildEngineContext } from '../engineContext';
import type { ContextBaselines, LiveInputs } from '../engineContext';
import type { PercentileData } from '../types';

const percentiles = (p50: number): PercentileData => ({
  mean: p50,
  p10: null,
  p25: null,
  p50,
  p75: null,
  p90: null
});

const baselines: ContextBaselines = {
  macroNational: percentiles(40911),
  macroRegional: percentiles(53132),
  microNational: percentiles(59863),
  microRegional: null,
  officialTitle: 'Programmers and software development professionals'
};
const live: LiveInputs = { buckets: [{ value: 40000, count: 6 }], count: 140, mean: 52000 };
const noLive: LiveInputs = { buckets: [], count: 0, mean: 0 };

describe('buildEngineContext', () => {
  it('maps baselines and live inputs onto the scorer context', () => {
    expect(buildEngineContext(45000, baselines, live)).toEqual({
      userSalary: 45000,
      macroNationalData: baselines.macroNational,
      macroRegionalData: baselines.macroRegional,
      microNationalData: baselines.microNational,
      microRegionalData: null,
      microNationalOfficialTitle: 'Programmers and software development professionals',
      regionalMedianAllRoles: 53132,
      nationalMedianAllRoles: 40911,
      liveBuckets: live.buckets,
      totalLiveJobs: 140,
      meanLiveSalary: 52000
    });
  });

  it('passes null medians and an empty official title when they are missing', () => {
    const context = buildEngineContext(
      45000,
      { ...baselines, macroNational: percentiles(0), macroRegional: null, officialTitle: null },
      noLive
    );
    expect(context).toMatchObject({
      regionalMedianAllRoles: null,
      nationalMedianAllRoles: null,
      microNationalOfficialTitle: ''
    });
  });

  it('is null without the national all-roles baseline', () => {
    expect(buildEngineContext(45000, { ...baselines, macroNational: null }, live)).toBeNull();
  });

  it('scores from a live histogram alone', () => {
    expect(buildEngineContext(45000, { ...baselines, microNational: null }, live)).not.toBeNull();
  });

  it('is null with neither occupation data nor a live histogram', () => {
    const noMicro = { ...baselines, microNational: null };
    expect(buildEngineContext(45000, noMicro, noLive)).toBeNull();
    // a job count without a histogram isn't live data
    expect(buildEngineContext(45000, noMicro, { ...noLive, count: 140 })).toBeNull();
    expect(
      buildEngineContext(45000, noMicro, { ...noLive, buckets: [{ value: 1, count: 0 }] })
    ).toBeNull();
  });
});
