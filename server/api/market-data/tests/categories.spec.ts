import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { H3Event } from 'h3';

type CategoriesResponse = { results: { tag: string; label: string }[] };
type CategoriesHandler = (event: H3Event) => CategoriesResponse;

vi.stubGlobal('defineEventHandler', <T>(fn: T): T => fn);

let mockQuery: Record<string, string>;
vi.stubGlobal('getQuery', () => mockQuery);

const mockFetch = vi.fn();
vi.stubGlobal('$fetch', mockFetch);

describe('market-data categories endpoint', () => {
  let handler: CategoriesHandler;
  const event = {} as unknown as H3Event;

  beforeEach(async (): Promise<void> => {
    vi.clearAllMocks();
    const mod = await import('../categories');
    handler = mod.default as unknown as CategoriesHandler;
    mockQuery = {};
  });

  it('defaults to the 19 UK industries as { tag, label } only', () => {
    const res = handler(event);

    expect(res.results).toHaveLength(19);
    expect(res.results[0]).toEqual({ tag: 'it-jobs', label: 'IT & Communications' });
    expect(Object.keys(res.results[0]!)).toEqual(['tag', 'label']);
    expect(res.results.map((r) => r.tag)).toContain('property-jobs');
  });

  it.each(['usa', 'us', 'USA'])('returns the 16 US industries for country=%s', (country) => {
    mockQuery = { country };

    const res = handler(event);

    expect(res.results).toHaveLength(16);
    expect(res.results.map((r) => r.tag)).not.toContain('property-jobs');
  });

  it('falls back to the UK list for an unrecognised country', () => {
    mockQuery = { country: 'fr' };

    expect(handler(event).results).toHaveLength(19);
  });

  it('never calls an external provider', () => {
    handler(event);
    mockQuery = { country: 'us' };
    handler(event);

    expect(mockFetch).not.toHaveBeenCalled();
  });
});
