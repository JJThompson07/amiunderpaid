import { describe, expect, it, vi } from 'vitest';
import type { H3Event } from 'h3';

const setResponseHeader = vi.fn();
vi.stubGlobal('defineEventHandler', (fn: (event: H3Event) => unknown) => fn);
vi.stubGlobal('setResponseHeader', setResponseHeader);

const { default: handler } = await import('../openapi.json.get');

describe('GET /openapi.json', () => {
  it('returns the OpenAPI 3.1 document with a short public cache', () => {
    const event = {} as H3Event;
    const body = handler(event) as { openapi: string; servers: { url: string }[] };
    expect(body.openapi).toBe('3.1.0');
    expect(body.servers[0]?.url).toBe('https://api.benchmarkmyrole.com');
    expect(setResponseHeader).toHaveBeenCalledWith(event, 'Cache-Control', 'public, max-age=300');
  });
});
