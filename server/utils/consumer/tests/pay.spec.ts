import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { H3Event } from 'h3';
import type { PercentileData } from '../../../../shared/utils/types';

vi.stubGlobal('createError', (input: { statusCode: number; statusMessage: string }) =>
  Object.assign(new Error(input.statusMessage), input)
);

const computeBenchmark = vi.fn();
vi.mock('../../engine/computeBenchmark', () => ({ computeBenchmark }));

const { getConsumerPaySummary } = await import('../pay');

const EVENT = {} as H3Event;
const ACCOUNT = {
  salary: 58000,
  jobTitle: 'Senior Platform Engineer',
  socCode: '2134',
  matchedRole: 'Programmers and software development professionals',
  location: 'Leeds'
};
const percentiles = (p50: number): PercentileData => ({
  mean: p50,
  p10: null,
  p25: p50 - 10000,
  p50,
  p75: p50 + 15000,
  p90: null
});
type FakeEngine = Record<string, unknown> & { baselines: Record<string, unknown> };
const engine = (overrides: Record<string, unknown> = {}): FakeEngine => ({
  resolution: { soc: '2134', title: 'Programmers', method: 'soc' },
  baselines: {
    microNational: percentiles(60000),
    microRegional: percentiles(62400),
    officialTitle: 'Programmers (official)',
    dataYear: 2025
  },
  basis: 'regional',
  live: null,
  score: null,
  ...overrides
});

beforeEach(() => {
  vi.clearAllMocks();
  computeBenchmark.mockResolvedValue(engine());
});

describe('getConsumerPaySummary', () => {
  it('asks for a salary before anything else', async () => {
    for (const salary of [null, 0, -1]) {
      await expect(getConsumerPaySummary(EVENT, { ...ACCOUNT, salary })).resolves.toEqual({
        status: 'missing_salary'
      });
    }
    expect(computeBenchmark).not.toHaveBeenCalled();
  });

  it('asks for a job group when none is saved', async () => {
    await expect(getConsumerPaySummary(EVENT, { ...ACCOUNT, socCode: null })).resolves.toEqual({
      status: 'missing_job_group',
      salary: 58000
    });
    expect(computeBenchmark).not.toHaveBeenCalled();
  });

  it('compares against the regional figure with no live job-board call', async () => {
    await expect(getConsumerPaySummary(EVENT, ACCOUNT)).resolves.toEqual({
      status: 'ready',
      salary: 58000,
      typicalPay: 62400,
      lowerQuarter: 52400,
      upperQuarter: 77400,
      difference: -4400,
      jobGroupName: 'Programmers and software development professionals',
      areaName: 'Yorkshire and The Humber',
      accountLocation: 'Leeds',
      basis: 'regional',
      dataYear: 2025
    });
    expect(computeBenchmark).toHaveBeenCalledWith(EVENT, {
      country: 'UK',
      soc: '2134',
      title: 'Senior Platform Engineer',
      location: 'Leeds',
      salary: 58000,
      includeLive: false
    });
  });

  it('keeps an estimated regional basis', async () => {
    computeBenchmark.mockResolvedValue(engine({ basis: 'regional-estimated' }));
    await expect(getConsumerPaySummary(EVENT, ACCOUNT)).resolves.toMatchObject({
      basis: 'regional-estimated',
      areaName: 'Yorkshire and The Humber'
    });
  });

  it('falls back to the national figure, labelled, where there is no regional one', async () => {
    computeBenchmark.mockResolvedValue(
      engine({
        basis: 'national',
        baselines: { ...engine().baselines, microRegional: null }
      })
    );
    await expect(
      getConsumerPaySummary(EVENT, { ...ACCOUNT, location: 'Belfast' })
    ).resolves.toMatchObject({
      typicalPay: 60000,
      areaName: 'UK',
      accountLocation: 'Belfast',
      basis: 'national'
    });
  });

  it('uses the national figure when the area is unknown or missing', async () => {
    for (const location of [null, 'Nowhere-on-the-map']) {
      await expect(getConsumerPaySummary(EVENT, { ...ACCOUNT, location })).resolves.toMatchObject({
        typicalPay: 60000,
        areaName: 'UK',
        basis: 'national'
      });
    }
    computeBenchmark.mockResolvedValue(engine({ basis: undefined }));
    await expect(getConsumerPaySummary(EVENT, ACCOUNT)).resolves.toMatchObject({
      basis: 'national'
    });
  });

  it('names the job group from the official title when the account has none', async () => {
    await expect(
      getConsumerPaySummary(EVENT, { ...ACCOUNT, matchedRole: null })
    ).resolves.toMatchObject({ jobGroupName: 'Programmers (official)' });
    computeBenchmark.mockResolvedValue(
      engine({ baselines: { ...engine().baselines, officialTitle: null } })
    );
    await expect(
      getConsumerPaySummary(EVENT, { ...ACCOUNT, matchedRole: null })
    ).resolves.toMatchObject({ jobGroupName: 'Programmers' });
  });

  it('answers an opaque 503 when the official figures come back empty', async () => {
    computeBenchmark.mockResolvedValue(
      engine({
        basis: 'national',
        baselines: { microNational: null, microRegional: null, officialTitle: null, dataYear: null }
      })
    );
    await expect(getConsumerPaySummary(EVENT, ACCOUNT)).rejects.toMatchObject({
      statusCode: 503,
      statusMessage: 'Pay data temporarily unavailable.'
    });
    computeBenchmark.mockResolvedValue(
      engine({
        baselines: { ...engine().baselines, microRegional: null, microNational: percentiles(0) }
      })
    );
    await expect(getConsumerPaySummary(EVENT, ACCOUNT)).rejects.toMatchObject({
      statusCode: 503
    });
  });

  it('lets an engine failure through for the handler to make opaque', async () => {
    computeBenchmark.mockRejectedValue(new Error('firestore down'));
    await expect(getConsumerPaySummary(EVENT, ACCOUNT)).rejects.toThrow('firestore down');
  });
});
