import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { H3Event } from 'h3';
import type { MicroBaselines } from '../../../utils/engine/types';

type Handler = (event: H3Event) => Promise<unknown>;
type CacheOptions = {
  name: string;
  maxAge: number;
  getKey: (event: H3Event) => string;
  shouldBypassCache: (event: H3Event) => boolean;
};

let cacheOptions: CacheOptions;
vi.stubGlobal('defineCachedEventHandler', (fn: Handler, options: CacheOptions): Handler => {
  cacheOptions = options;
  return fn;
});
let query: Record<string, unknown> = {};
vi.stubGlobal('getQuery', () => query);
vi.stubGlobal('createError', (input: { statusCode: number; statusMessage: string }) =>
  Object.assign(new Error(input.statusMessage), input)
);

const { getAllRolesByArea, getMacroBaselines, getRegionalOccupationPay } = vi.hoisted(() => ({
  getAllRolesByArea: vi.fn(),
  getMacroBaselines: vi.fn(),
  getRegionalOccupationPay: vi.fn()
}));
vi.mock('../../../utils/engine/baselines', () => ({
  getAllRolesByArea,
  getMacroBaselines,
  getRegionalOccupationPay
}));

const handler = (await import('../regions.get')).default as Handler;
const event = {} as H3Event;

const national = { mean: 66000, p10: 30000, p25: 45000, p50: 60000, p75: 78000, p90: 96000 };
const micro = (overrides: Partial<MicroBaselines>): MicroBaselines => ({
  microNational: national,
  microRegional: null,
  regionalBasis: 'national',
  officialTitle: 'Programmers and software development professionals',
  dataYear: 2026,
  ...overrides
});

describe('GET /api/explorer/regions', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    query = {};
  });

  it('is cached for 24 hours, keyed by soc', () => {
    expect(cacheOptions.maxAge).toBe(86400);
    query = { soc: '2134' };
    expect(cacheOptions.getKey(event)).toBe('soc-2134');
    expect(cacheOptions.shouldBypassCache(event)).toBe(false);
    query = {};
    expect(cacheOptions.getKey(event)).toBe('all');
    expect(cacheOptions.shouldBypassCache(event)).toBe(false);
  });

  it("never caches an invalid soc, so ?soc=all can't share the all-roles entry", () => {
    query = { soc: 'all' };
    expect(cacheOptions.getKey(event)).not.toBe('all');
    expect(cacheOptions.shouldBypassCache(event)).toBe(true);
  });

  describe('with a soc', () => {
    beforeEach(() => {
      query = { soc: '2134' };
      getRegionalOccupationPay.mockImplementation(async (_soc: string, gss: string) => {
        if (gss === 'E12000007') {
          return micro({
            microRegional: { ...national, p25: 60000, p50: 78629, p75: 98000 },
            regionalBasis: 'regional'
          });
        }
        if (gss === 'E12000002') {
          return micro({
            microRegional: { ...national, p25: null, p50: 52000, p75: null },
            regionalBasis: 'regional-estimated'
          });
        }
        return micro({});
      });
    });

    it('returns every GB region with its basis, and Northern Ireland as no data', async () => {
      const result = (await handler(event)) as {
        regions: { gss: string; median: number | null; basis: string }[];
      };

      expect(getRegionalOccupationPay).toHaveBeenCalledTimes(11);
      expect(result).toMatchObject({
        mode: 'role',
        soc: '2134',
        title: 'Programmers and software development professionals',
        dataYear: 2026,
        national: { median: 60000, p25: 45000, p75: 78000 }
      });
      expect(result.regions).toHaveLength(12);
      expect(result.regions).toContainEqual({
        gss: 'E12000007',
        name: 'London',
        median: 78629,
        p25: 60000,
        p75: 98000,
        basis: 'regional'
      });
      expect(result.regions).toContainEqual(
        expect.objectContaining({ gss: 'E12000002', median: 52000, basis: 'regional-estimated' })
      );
      // a GB region with no Table 15 figure has no regional value of its own
      expect(result.regions).toContainEqual(
        expect.objectContaining({ gss: 'S92000003', median: null, basis: 'national' })
      );
      expect(result.regions.at(-1)).toEqual({
        gss: 'N92000002',
        name: 'Northern Ireland',
        median: null,
        p25: null,
        p75: null,
        basis: 'national'
      });
    });

    it('treats a missing basis as national and falls back to the code for a missing title', async () => {
      getRegionalOccupationPay.mockResolvedValue(
        micro({ regionalBasis: undefined, officialTitle: null, dataYear: null })
      );
      await expect(handler(event)).resolves.toMatchObject({
        title: '2134',
        dataYear: null,
        regions: expect.arrayContaining([expect.objectContaining({ basis: 'national' })])
      });
    });

    it('404s a code with no national record', async () => {
      getRegionalOccupationPay.mockResolvedValue(micro({ microNational: null }));
      await expect(handler(event)).rejects.toMatchObject({
        statusCode: 404,
        statusMessage: 'No pay data for this role.'
      });
    });

    it('503s with an opaque message when the data read fails', async () => {
      getRegionalOccupationPay.mockRejectedValue(
        new Error('uk_regional_occupation_benchmarks down')
      );
      await expect(handler(event)).rejects.toMatchObject({
        statusCode: 503,
        statusMessage: 'Pay data temporarily unavailable.'
      });
    });
  });

  it.each([['abc'], ['213'], ['21345'], ['2134; drop'], [['2134', '2135']]])(
    'rejects a malformed soc %j with an opaque 400',
    async (soc) => {
      query = { soc };
      await expect(handler(event)).rejects.toMatchObject({
        statusCode: 400,
        statusMessage: 'Invalid explorer request.'
      });
      expect(getRegionalOccupationPay).not.toHaveBeenCalled();
    }
  );

  describe('without a soc', () => {
    it('returns all-roles medians for counties and unitary authorities only', async () => {
      getAllRolesByArea.mockResolvedValue({
        areas: {
          E06000001: 31000, // Hartlepool, a unitary
          E10000003: 36000, // Cambridgeshire, a county
          E07000008: 40000, // Cambridge, a district
          E12000007: 48000, // London, a region
          K02000001: 37000 // UK
        },
        dataYear: 2026
      });
      getMacroBaselines.mockResolvedValue({ macroNational: { ...national, p50: 39039 } });

      await expect(handler(event)).resolves.toEqual({
        mode: 'all',
        dataYear: 2026,
        nationalMedian: 39039,
        areas: { E06000001: 31000, E10000003: 36000 }
      });
      expect(getMacroBaselines).toHaveBeenCalledWith('UK');
    });

    it('has no national median when the national read returned nothing', async () => {
      query = { soc: '' };
      getAllRolesByArea.mockResolvedValue({ areas: {}, dataYear: null });
      getMacroBaselines.mockResolvedValue({ macroNational: null });
      await expect(handler(event)).resolves.toMatchObject({ nationalMedian: null, areas: {} });
    });

    it('503s when the area read fails', async () => {
      getAllRolesByArea.mockRejectedValue(new Error('down'));
      getMacroBaselines.mockResolvedValue({ macroNational: null });
      await expect(handler(event)).rejects.toMatchObject({ statusCode: 503 });
    });
  });
});
