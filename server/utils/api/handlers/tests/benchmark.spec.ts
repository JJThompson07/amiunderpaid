import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { H3Event } from 'h3';

// --- globals over a fake event --------------------------------------------------------------
type FakeEvent = {
  query: Record<string, unknown>;
  status: number;
  headers: Record<string, string>;
  waitUntil: (promise: Promise<unknown>) => void;
};
// work the handler keeps alive past its response (Nitro's event.waitUntil)
const keptAlive: Promise<unknown>[] = [];
const fakeEvent = (query: Record<string, unknown>): FakeEvent => ({
  query,
  status: 200,
  headers: {},
  waitUntil: (promise): void => {
    keptAlive.push(promise);
  }
});
const asEvent = (e: FakeEvent): H3Event => e as unknown as H3Event;

vi.stubGlobal('setResponseStatus', (e: FakeEvent, status: number) => {
  e.status = status;
});
vi.stubGlobal('setResponseHeader', (e: FakeEvent, name: string, value: string) => {
  e.headers[name] = value;
});
const config = { apiLiveDataEnabled: false };
vi.stubGlobal('useRuntimeConfig', () => config);

const computeBenchmark = vi.fn();
vi.mock('../../../engine/computeBenchmark', () => ({ computeBenchmark }));
const getGeoEconomics = vi.fn();
vi.mock('../../../economics', () => ({ getGeoEconomics }));
const recordSuggestion = vi.fn();
vi.mock('../../../suggestions', () => ({ recordSuggestion }));

const { benchmarkHandler, parseBenchmarkQuery, SOURCES } = await import('../benchmark');

const context = {
  requestId: 'req_0123456789abcdef',
  uid: 'u1',
  plan: 'free' as const,
  account: {} as never,
  params: {}
};
const call = (e: FakeEvent): ReturnType<typeof benchmarkHandler> =>
  benchmarkHandler(asEvent(e), { ...context, params: e.query });

const pay = (p50: number): Record<string, number | null> => ({
  mean: Math.round(p50 * 1.1),
  p10: p50 * 0.6,
  p25: p50 * 0.8,
  p50,
  p75: p50 * 1.2,
  p90: null
});

const engineOutput = (overrides: Record<string, unknown> = {}): Record<string, unknown> => ({
  resolution: {
    soc: '2134',
    title: 'Programmers and software development professionals',
    method: 'fuzzy',
    confidence: 0.6,
    alternatives: [
      { soc: '2135', title: 'IT business analysts', group: 'IT business analysts' },
      { soc: '2136', title: 'Web developers', group: null }
    ],
    industry: null
  },
  baselines: {
    macroNational: pay(37000),
    macroRegional: pay(33300),
    microNational: pay(50000),
    microRegional: pay(46000),
    officialTitle: 'Programmers and software development professionals',
    dataYear: 2025
  },
  basis: 'regional',
  live: {
    histogram: { 50000: 12 },
    buckets: [],
    provider: 'reed',
    count: 12,
    mean: 51000,
    percentiles: { p10: 40000, p25: 45000, p50: 50000, p75: 55000, p90: 60000 },
    sampleSize: 12,
    stale: false,
    basis: 'exact'
  },
  score: {
    score: 61,
    confidenceScore: 8,
    breakdown: {
      modifier: 0.9,
      normalizedSalary: 57777,
      macroPercentile: 70,
      microPercentile: 55,
      livePercentile: null
    }
  },
  ...overrides
});

const economics = {
  location: {},
  cpih: { month: '2026-10', index: 140.1, annualChangePct: 3.1 },
  rent: {
    month: '2026-09',
    average: 1150,
    annualChangePct: 6.2,
    gss: 'E08000003',
    name: 'Manchester',
    level: 'lad'
  },
  sources: []
};

beforeEach(() => {
  vi.clearAllMocks();
  config.apiLiveDataEnabled = false;
  computeBenchmark.mockResolvedValue(engineOutput());
  getGeoEconomics.mockResolvedValue(economics);
  recordSuggestion.mockResolvedValue(true);
});

describe('parseBenchmarkQuery', () => {
  it.each([
    [{ role: 'nurse' }, 'location'],
    [{ role: 'nurse', location: 'x'.repeat(101) }, 'location'],
    [{ location: 'Leeds' }, 'role'],
    [{ soc: '21', location: 'Leeds' }, 'soc'],
    [{ soc: 'abcd', location: 'Leeds' }, 'soc'],
    [{ role: 'x'.repeat(101), location: 'Leeds' }, 'role'],
    [{ role: 'nurse', location: 'Leeds', salary: '0' }, 'salary'],
    [{ role: 'nurse', location: 'Leeds', salary: '-5' }, 'salary'],
    [{ role: 'nurse', location: 'Leeds', salary: 'lots' }, 'salary'],
    [{ role: 'nurse', location: 'Leeds', salary: '20000000' }, 'salary'],
    [{ role: 'nurse', location: 'Leeds', strict: 'yes' }, 'strict'],
    [{ role: 'nurse', location: 'Leeds', student_loan: 'plan2,plan3' }, 'student_loan'],
    [{ role: 'nurse', location: 'Leeds', tax_region: 'wales' }, 'tax_region'],
    [{ role: 'nurse', location: 'Leeds', pension: '-1' }, 'pension'],
    [{ role: 'nurse', location: 'Leeds', pension: '101' }, 'pension'],
    [{ role: 'nurse', location: 'Leeds', pension: 'abc' }, 'pension'],
    [{ role: 'nurse', location: 'Leeds', pension: '5', pension_method: 'cash' }, 'pension_method'],
    [{ role: 'nurse', location: 'Leeds', pension: ['5', '6'] }, 'pension'],
    // repeated parameters arrive as arrays, and would otherwise be read as absent
    [{ role: 'nurse', location: 'Leeds', strict: ['true', 'true'] }, 'strict'],
    [{ role: 'nurse', location: 'Leeds', student_loan: ['plan1', 'plan2'] }, 'student_loan'],
    [{ role: ['nurse', 'doctor'], location: 'Leeds' }, 'role'],
    [{ role: 'nurse', location: ['Leeds', 'York'] }, 'location']
  ])('rejects %o on %s', (query, param) => {
    const result = parseBenchmarkQuery(query);
    expect(result.ok).toBe(false);
    expect(result.ok ? null : result.invalid.param).toBe(param);
  });

  it('parses every optional parameter', () => {
    expect(
      parseBenchmarkQuery({
        soc: '2134',
        role: ' Developer ',
        location: ' M1 ',
        salary: '52000',
        strict: 'TRUE',
        student_loan: 'Plan2, postgraduate',
        tax_region: 'Scotland',
        pension: '7.5',
        pension_method: 'Relief_At_Source'
      })
    ).toEqual({
      ok: true,
      value: {
        soc: '2134',
        role: 'Developer',
        location: 'M1',
        salary: 52000,
        strict: true,
        studentLoans: ['plan2', 'postgraduate'],
        taxRegion: 'scotland',
        pensionPct: 7.5,
        pensionMethod: 'relief_at_source'
      }
    });
  });

  it('defaults the optional parameters', () => {
    expect(parseBenchmarkQuery({ role: 'nurse', location: 'Leeds', salary: '' })).toEqual({
      ok: true,
      value: {
        soc: null,
        role: 'nurse',
        location: 'Leeds',
        salary: null,
        strict: false,
        studentLoans: [],
        taxRegion: null,
        pensionPct: 0,
        pensionMethod: 'salary_sacrifice'
      }
    });
    expect(
      parseBenchmarkQuery({ role: 'nurse', location: 'Leeds', tax_region: 'rUK' })
    ).toMatchObject({
      value: { taxRegion: 'rUK' }
    });
  });
});

describe('benchmarkHandler', () => {
  it('400s an invalid request with the parameter in the details, doing no work', async () => {
    const event = fakeEvent({ role: 'nurse' });
    expect(await call(event)).toEqual({
      error: {
        code: 'invalid_request',
        message: expect.any(String),
        requestId: context.requestId,
        details: { param: 'location', reason: expect.any(String) }
      }
    });
    expect(event.status).toBe(400);
    expect(computeBenchmark).not.toHaveBeenCalled();
  });

  it('422s a location outside the UK', async () => {
    const event = fakeEvent({ role: 'nurse', location: 'Paris' });
    expect(await call(event)).toMatchObject({
      error: { code: 'unsupported_country' }
    });
    expect(event.status).toBe(422);
    expect(computeBenchmark).not.toHaveBeenCalled();
  });

  it('answers a free-text role with salary: resolution, regional pay, score and take-home', async () => {
    const event = fakeEvent({ role: 'software developer', location: 'M1', salary: '52000' });
    const body = (await call(event)) as {
      data: Record<string, unknown>;
      meta: Record<string, unknown>;
    };

    expect(event.status).toBe(200);
    expect(computeBenchmark).toHaveBeenCalledWith(event, {
      country: 'UK',
      soc: null,
      title: 'software developer',
      location: 'M1',
      salary: 52000,
      includeLive: false
    });
    expect(body.data).toMatchObject({
      role: {
        soc: '2134',
        resolution: {
          method: 'fuzzy',
          confidence: 0.6,
          alternatives: [
            { soc: '2135', title: 'IT business analysts' },
            { soc: '2136', title: 'Web developers' }
          ]
        }
      },
      location: { name: 'Manchester', gss: 'E08000003', region: 'North West' },
      pay: {
        national: { median: 50000, p90: null, mean: 55000 },
        regional: { median: 46000, p25: 36800 },
        regionalBasis: 'regional',
        regionalModifier: 0.9
      },
      economics: {
        cpih: { month: '2026-10', annualChangePct: 3.1 },
        rent: { month: '2026-09', monthlyAverage: 1150, area: 'Manchester', annualChangePct: 6.2 },
        rentToMedianPayRatio: 0.3
      },
      score: { mca: 61, confidence: 8, breakdown: { macroPercentile: 70 } },
      takeHome: { taxRegion: 'rUK', gross: 52000 }
    });
    expect((body.data.takeHome as { net: number }).net).toBeGreaterThan(0);
    expect('live' in body.data).toBe(false);
    expect(body.meta).toMatchObject({
      requestId: context.requestId,
      dataYear: 2025,
      sources: [SOURCES.ashe, SOURCES.cpih, SOURCES.rents, SOURCES.tax]
    });
  });

  it('records a fuzzy free-text resolution for admin review', async () => {
    await call(fakeEvent({ role: 'devops wizard', location: 'Leeds' }));
    expect(recordSuggestion).toHaveBeenCalledWith({
      term: 'devops wizard',
      code: '2134',
      title: 'Programmers and software development professionals',
      country: 'UK',
      source: 'api'
    });
    // kept alive past the response rather than left to a frozen instance
    expect(keptAlive.length).toBeGreaterThan(0);
  });

  it('never fails the request over a failed suggestion write', async () => {
    recordSuggestion.mockRejectedValue(new Error('down'));
    const event = fakeEvent({ role: 'devops wizard', location: 'Leeds' });
    await expect(call(event)).resolves.toHaveProperty('data');
  });

  it('records nothing for a code or synonym resolution', async () => {
    computeBenchmark.mockResolvedValue(
      engineOutput({
        resolution: {
          ...(engineOutput().resolution as object),
          method: 'synonym',
          confidence: 0.95
        }
      })
    );
    await call(fakeEvent({ role: 'developer', location: 'Leeds' }));
    expect(recordSuggestion).not.toHaveBeenCalled();
  });

  it('omits score and take-home without a salary', async () => {
    const body = (await call(fakeEvent({ soc: '2134', location: 'Leeds' }))) as {
      data: Record<string, unknown>;
      meta: { sources: unknown[] };
    };
    expect('score' in body.data).toBe(false);
    expect('takeHome' in body.data).toBe(false);
    expect(body.meta.sources).not.toContainEqual(SOURCES.tax);
  });

  it('reports a null score when the engine could not score', async () => {
    computeBenchmark.mockResolvedValue(engineOutput({ score: null, basis: undefined }));
    const body = (await call(fakeEvent({ role: 'x', location: 'Leeds', salary: '30000' }))) as {
      data: { score: unknown; pay: { regionalBasis: string } };
    };
    expect(body.data.score).toBeNull();
    expect(body.data.pay.regionalBasis).toBe('national');
  });

  it('applies a pension, defaulting to salary sacrifice', async () => {
    type Body = {
      data: {
        takeHome: {
          pensionMethod: string;
          pension: number;
          pensionContribution: number;
          pensionReliefClaimable: number;
          netMonthly: number;
        };
      };
    };
    const query = { role: 'x', location: 'Leeds', salary: '65000', student_loan: 'plan1' };
    const sacrifice = (await call(fakeEvent({ ...query, pension: '5' }))) as Body;
    expect(sacrifice.data.takeHome).toMatchObject({
      pensionMethod: 'salary_sacrifice',
      pension: 3250,
      pensionContribution: 3250,
      pensionReliefClaimable: 0
    });
    expect(Math.round(sacrifice.data.takeHome.netMonthly)).toBe(3603);

    const netPay = (await call(
      fakeEvent({ ...query, pension: '5', pension_method: 'net_pay' })
    )) as Body;
    expect(Math.round(netPay.data.takeHome.netMonthly)).toBe(3573);

    const ras = (await call(
      fakeEvent({ ...query, pension: '5', pension_method: 'relief_at_source' })
    )) as Body;
    expect(ras.data.takeHome).toMatchObject({ pension: 2600, pensionReliefClaimable: 650 });

    // a method on its own changes nothing
    const methodOnly = (await call(fakeEvent({ ...query, pension_method: 'net_pay' }))) as Body;
    expect(methodOnly.data.takeHome.pension).toBe(0);
  });

  it('uses Scottish tax for a Scottish location unless overridden', async () => {
    const scottish = (await call(
      fakeEvent({ role: 'x', location: 'Edinburgh', salary: '40000' })
    )) as { data: { takeHome: { taxRegion: string } } };
    expect(scottish.data.takeHome.taxRegion).toBe('scotland');

    const overridden = (await call(
      fakeEvent({
        role: 'x',
        location: 'Edinburgh',
        salary: '40000',
        tax_region: 'ruk',
        student_loan: 'plan4'
      })
    )) as { data: { takeHome: { taxRegion: string; studentLoan: number } } };
    expect(overridden.data.takeHome.taxRegion).toBe('rUK');
    expect(overridden.data.takeHome.studentLoan).toBeGreaterThan(0);
  });

  describe('strict mode', () => {
    it('422s a fuzzy resolution with up to 5 alternatives, best first', async () => {
      const alternatives = Array.from({ length: 6 }, (_, i) => ({
        soc: `30${i}0`,
        title: `Alt ${i}`,
        group: null
      }));
      computeBenchmark.mockResolvedValue(
        engineOutput({
          resolution: { ...(engineOutput().resolution as object), alternatives }
        })
      );
      const event = fakeEvent({ role: 'devops wizard', location: 'Leeds', strict: 'true' });
      const body = (await call(event)) as {
        error: { code: string; details: { alternatives: { soc: string }[] } };
      };
      expect(event.status).toBe(422);
      expect(body.error.code).toBe('role_unresolved');
      expect(body.error.details.alternatives.map((a) => a.soc)).toEqual([
        '2134',
        '3000',
        '3010',
        '3020',
        '3030'
      ]);
      expect(recordSuggestion).not.toHaveBeenCalled();
    });

    it('422s a generic resolution with no alternatives', async () => {
      computeBenchmark.mockResolvedValue(
        engineOutput({
          resolution: {
            soc: null,
            title: 'All employees',
            method: 'generic',
            confidence: 0,
            alternatives: [],
            industry: null
          }
        })
      );
      const body = (await call(fakeEvent({ role: 'zzz', location: 'Leeds', strict: 'true' }))) as {
        error: { details: { alternatives: unknown[] } };
      };
      expect(body.error.details.alternatives).toEqual([]);
    });

    it('answers a code resolution normally', async () => {
      computeBenchmark.mockResolvedValue(
        engineOutput({
          resolution: { ...(engineOutput().resolution as object), method: 'soc', confidence: 1 }
        })
      );
      const event = fakeEvent({ soc: '2134', location: 'Leeds', strict: 'true' });
      expect(await call(event)).toHaveProperty('data');
      expect(event.status).toBe(200);
    });
  });

  describe('live data', () => {
    it('is absent and never requested while the flag is off', async () => {
      const body = (await call(fakeEvent({ role: 'x', location: 'Leeds' }))) as {
        data: Record<string, unknown>;
      };
      expect(computeBenchmark.mock.calls[0]![1]).toMatchObject({ includeLive: false });
      expect('live' in body.data).toBe(false);
    });

    it('is included, with its source, when the flag is on', async () => {
      config.apiLiveDataEnabled = true;
      const body = (await call(fakeEvent({ role: 'x', location: 'Leeds' }))) as {
        data: { live: unknown };
        meta: { sources: unknown[] };
      };
      expect(computeBenchmark.mock.calls[0]![1]).toMatchObject({ includeLive: true });
      expect(body.data.live).toEqual({
        basis: 'exact',
        sampleSize: 12,
        mean: 51000,
        percentiles: { p10: 40000, p25: 45000, p50: 50000, p75: 55000, p90: 60000 },
        stale: false
      });
      expect(body.meta.sources).toContainEqual(SOURCES.live);
    });

    it('is null when the flag is on but there was no live data', async () => {
      config.apiLiveDataEnabled = true;
      computeBenchmark.mockResolvedValue(engineOutput({ live: null }));
      const body = (await call(fakeEvent({ role: 'x', location: 'Leeds' }))) as {
        data: { live: unknown };
        meta: { sources: unknown[] };
      };
      expect(body.data.live).toBeNull();
      expect(body.meta.sources).not.toContainEqual(SOURCES.live);
    });
  });

  describe('economics', () => {
    it('is null, with a logged warning, when its read fails', async () => {
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
      getGeoEconomics.mockRejectedValue(new Error('down'));
      const body = (await call(fakeEvent({ role: 'x', location: 'Leeds' }))) as {
        data: { economics: unknown };
        meta: { sources: unknown[] };
      };
      expect(body.data.economics).toBeNull();
      expect(body.meta.sources).toEqual([SOURCES.ashe]);
      expect(warn).toHaveBeenCalledWith('API economics unavailable:', 'down');
      warn.mockRestore();
    });

    it('handles missing CPIH, rent and pay', async () => {
      getGeoEconomics.mockResolvedValue({ ...economics, cpih: null, rent: null });
      computeBenchmark.mockResolvedValue(
        engineOutput({
          baselines: {
            macroNational: null,
            macroRegional: null,
            microNational: null,
            microRegional: null,
            officialTitle: null,
            dataYear: null
          }
        })
      );
      const body = (await call(fakeEvent({ role: 'x', location: 'Leeds' }))) as {
        data: { economics: unknown; pay: unknown };
        meta: { dataYear: unknown };
      };
      expect(body.data.economics).toEqual({ cpih: null, rent: null, rentToMedianPayRatio: null });
      expect(body.data.pay).toEqual({
        national: null,
        regional: null,
        regionalBasis: 'regional',
        regionalModifier: 1
      });
      expect(body.meta.dataYear).toBeNull();
    });
  });

  it('lets an engine failure propagate to the pipeline (which answers 503)', async () => {
    computeBenchmark.mockRejectedValue(new Error('baselines down'));
    await expect(call(fakeEvent({ role: 'x', location: 'Leeds' }))).rejects.toThrow(
      'baselines down'
    );
  });
});
