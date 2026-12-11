import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { H3Event } from 'h3';

const setResponseStatus = vi.fn();
const setResponseHeader = vi.fn();

vi.stubGlobal('defineEventHandler', (fn: (event: H3Event) => unknown) => fn);
vi.stubGlobal('getRequestURL', (event: H3Event) => new URL(event.path));
vi.stubGlobal('setResponseStatus', setResponseStatus);
vi.stubGlobal('setResponseHeader', setResponseHeader);

const { createApiHostGate, default: productionGate } = await import('../api-host');

const event = (url: string, method = 'GET'): H3Event =>
  ({ path: url, method }) as unknown as H3Event;

describe('API host gate', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it.each([
    'https://www.amiunderpaid.co.uk/v1/benchmark?role=actuary&location=leeds',
    'https://www.amiunderpaid.com/v1/roles/search?q=nurse',
    'https://www.benchmarkmyrole.com/v1',
    'https://www.benchmarkmyrole.com/openapi.json',
    // codebase audit C1: the router decodes, so encoded API paths are caught too
    'https://www.amiunderpaid.co.uk/%761/benchmark?role=actuary',
    'https://www.amiunderpaid.com/%2F%761/roles/search?q=nurse',
    // a stray % elsewhere in the path doesn't hide the API path
    'https://www.amiunderpaid.co.uk/%761/benchmark/100%'
  ])('answers %s with the JSON 404', (url) => {
    const body = productionGate(event(url));
    expect(body).toEqual({
      error: {
        code: 'not_found',
        message: expect.stringContaining('/docs'),
        requestId: expect.stringMatching(/^req_[0-9a-f]{16}$/)
      }
    });
    expect(setResponseStatus).toHaveBeenCalledWith(expect.anything(), 404);
  });

  it.each([
    'https://api.benchmarkmyrole.com/v1/benchmark',
    'https://api.benchmarkmyrole.com/openapi.json',
    // previews and plain localhost can call the API
    'https://amiunderpaid-git-x.vercel.app/v1/benchmark',
    'http://localhost:3000/v1/benchmark',
    // not an API path
    'https://www.amiunderpaid.co.uk/salary/actuary/uk',
    'https://www.amiunderpaid.co.uk/api/v1/benchmark',
    // a stray % is the router's to answer, not a 400 from here
    'https://www.amiunderpaid.co.uk/salary/100%',
    // dev hosts only count in dev
    'http://ami-uk.localhost:3000/v1/benchmark'
  ])('passes %s', (url) => {
    expect(productionGate(event(url))).toBeUndefined();
    expect(setResponseStatus).not.toHaveBeenCalled();
  });

  it.each(['POST', 'PUT', 'DELETE', 'PATCH'])(
    'answers %s on an API path with the JSON 404, even on the API host',
    (method) => {
      expect(
        productionGate(event('https://api.benchmarkmyrole.com/v1/benchmark', method))?.error.code
      ).toBe('not_found');
    }
  );

  it.each(['https://api.benchmarkmyrole.com/v1', 'https://api.benchmarkmyrole.com/v1/'])(
    'answers the bare API root %s with the JSON 404 on the API host',
    (url) => {
      expect(productionGate(event(url))?.error.code).toBe('not_found');
    }
  );

  it('passes HEAD on the API host', () => {
    expect(
      productionGate(event('https://api.benchmarkmyrole.com/v1/benchmark', 'HEAD'))
    ).toBeUndefined();
  });

  it('leaves a POST to a non-API path alone', () => {
    expect(
      productionGate(event('https://www.benchmarkmyrole.com/api/developer/keys', 'POST'))
    ).toBeUndefined();
  });

  it('blocks the dev site hosts in dev', () => {
    const devGate = createApiHostGate(true);
    expect(devGate(event('http://ami-uk.localhost:3000/v1/benchmark'))?.error.code).toBe(
      'not_found'
    );
    expect(devGate(event('http://api.localhost:3000/v1/benchmark'))).toBeUndefined();
  });
});
