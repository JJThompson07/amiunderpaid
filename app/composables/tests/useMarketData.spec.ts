import { beforeEach, describe, expect, it, vi } from 'vitest';
import { useMarketData } from '../useMarketData';

let stateCache: Record<string, { value: unknown }> = {};
vi.stubGlobal('useState', <T>(key: string, init: () => T) => {
  if (!stateCache[key]) {
    stateCache[key] = { value: init ? init() : null };
  }
  return stateCache[key];
});

describe('useMarketData', () => {
  beforeEach(() => {
    stateCache = {};
  });

  it('provides empty identity state by default', () => {
    const { resolving, matchedTitle, matchedIdCode, ambiguousMatches, isGenericFallback } =
      useMarketData();
    expect(resolving.value).toBe(false);
    expect(matchedTitle.value).toBe('');
    expect(matchedIdCode.value).toBeUndefined();
    expect(ambiguousMatches.value).toEqual([]);
    expect(isGenericFallback.value).toBe(false);
  });

  it('shares identity state between callers on the same page', () => {
    const first = useMarketData();
    first.matchedTitle.value = 'Programmers and software development professionals';
    first.matchedIdCode.value = '2134';

    const second = useMarketData();
    expect(second.matchedTitle.value).toBe('Programmers and software development professionals');
    expect(second.matchedIdCode.value).toBe('2134');
  });
});
