import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { H3Error, H3Event } from 'h3';

vi.stubGlobal('defineEventHandler', <T>(fn: T): T => fn);
const getQueryMock = vi.fn();
vi.stubGlobal('getQuery', getQueryMock);
class StubH3Error extends Error {
  statusCode?: number;
}
vi.stubGlobal('createError', (err: Partial<H3Error>) => {
  const e = new StubH3Error(err.statusMessage);
  e.statusCode = err.statusCode;
  return e;
});
vi.stubGlobal('isError', (value: unknown) => value instanceof StubH3Error);

const computeBenchmark = vi.fn();
vi.mock('../../../utils/engine/computeBenchmark', () => ({ computeBenchmark }));
// the site-request check has its own tests (server/utils/tests/siteRequest.spec.ts)
const requireSiteRequest = vi.hoisted(() => vi.fn());
vi.mock('../../../utils/siteRequest', () => ({ requireSiteRequest }));

type Handler = (event: H3Event) => Promise<unknown>;
const { default: handler } = (await import('../benchmark.get')) as unknown as { default: Handler };
const event = { path: '/api/engine/benchmark' } as unknown as H3Event;

const call = (query: Record<string, unknown>): Promise<unknown> => {
  getQueryMock.mockReturnValue(query);
  return handler(event);
};

describe('GET /api/engine/benchmark', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    computeBenchmark.mockResolvedValue({ resolution: {}, baselines: {}, live: null, score: null });
  });

  afterEach(() => {
    delete process.env.E2E;
  });

  it('answers only the website: a refused request reaches no engine', async () => {
    requireSiteRequest.mockImplementationOnce(() => {
      throw Object.assign(new Error('Forbidden'), { statusCode: 403 });
    });
    await expect(call({ country: 'UK', title: 'Dev' })).rejects.toMatchObject({ statusCode: 403 });
    expect(computeBenchmark).not.toHaveBeenCalled();
  });

  it.each([
    [{ title: 'Dev' }],
    [{ title: 'Dev', country: 'France' }],
    [{ country: 'UK' }],
    [{ country: 'UK', title: '   ', soc: '' }]
  ])('rejects %j with an opaque 400', async (query) => {
    await expect(call(query)).rejects.toMatchObject({
      statusCode: 400,
      message: 'Invalid benchmark request.'
    });
    expect(computeBenchmark).not.toHaveBeenCalled();
  });

  it('passes a normalised request to the engine and returns its output', async () => {
    const output = {
      resolution: { soc: '2134' },
      baselines: {},
      basis: 'regional',
      // the live block's cascade fields reach the client unchanged
      live: {
        basis: 'national-scaled',
        sampleSize: 80,
        stale: false,
        percentiles: { p10: 1, p25: 2, p50: 3, p75: 4, p90: 5 }
      },
      score: null
    };
    computeBenchmark.mockResolvedValue(output);

    await expect(
      call({
        country: 'uk',
        title: ' Software Engineer ',
        location: 'London',
        salary: '45000',
        schedule: 'full-time',
        contract: 'permanent',
        category: 'it-jobs',
        devProvider: 'jooble'
      })
    ).resolves.toBe(output);

    expect(computeBenchmark).toHaveBeenCalledWith(event, {
      country: 'UK',
      title: 'Software Engineer',
      soc: null,
      location: 'London',
      salary: 45000,
      jobType: 'full-time',
      contractType: 'permanent',
      category: 'it-jobs',
      // not dev or e2e: the override is dropped
      devProvider: null,
      // the results page's path-only living-costs block
      includeEconomics: true
    });
  });

  it('accepts a code without a title', async () => {
    await call({ country: 'USA', soc: '15-1252' });
    expect(computeBenchmark).toHaveBeenCalledWith(
      event,
      expect.objectContaining({ country: 'USA', soc: '15-1252', title: null, location: null })
    );
  });

  it.each([
    ['0', null],
    ['-100', null],
    ['abc', null],
    ['Infinity', null],
    [undefined, null],
    ['52000.5', 52000.5]
  ])('treats salary %s as %s', async (salary, expected) => {
    await call({ country: 'UK', title: 'Dev', salary });
    expect(computeBenchmark.mock.calls[0]![1].salary).toBe(expected);
  });

  it('forwards the provider override under e2e', async () => {
    process.env.E2E = 'true';
    await call({ country: 'UK', title: 'Dev', devProvider: 'jooble' });
    expect(computeBenchmark.mock.calls[0]![1].devProvider).toBe('jooble');
  });

  it('propagates a misconfiguration 500 unchanged', async () => {
    const misconfigured = new StubH3Error(
      'Server configuration error: Invalid Firebase credentials.'
    );
    misconfigured.statusCode = 500;
    computeBenchmark.mockRejectedValue(misconfigured);

    await expect(call({ country: 'UK', title: 'Dev' })).rejects.toBe(misconfigured);
  });

  it('turns an unexpected failure into an opaque 500', async () => {
    computeBenchmark.mockRejectedValue(new Error('Cannot read properties of undefined (algolia)'));
    await expect(call({ country: 'UK', title: 'Dev' })).rejects.toMatchObject({
      statusCode: 500,
      message: 'Benchmark temporarily unavailable.'
    });
  });
});
