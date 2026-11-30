import { describe, expect, it } from 'vitest';
import { isServableMarketCacheDoc, marketCacheExpiry } from '../marketCachePolicy';
import type { MarketCacheDoc } from '../marketCachePolicy';

const NOW = Date.UTC(2026, 10, 29, 12);
const at = (ms: number): { toMillis: () => number } => ({ toMillis: () => ms });
const doc = (provider: string, overrides: Partial<MarketCacheDoc> = {}): MarketCacheDoc => ({
  expiresAt: at(NOW + 1000),
  data: { provider, mean: 50000, count: 12 },
  ...overrides
});

describe('marketCacheExpiry', () => {
  it('keeps a response with listings for the primary TTL (default 7 days)', () => {
    expect(marketCacheExpiry(5, {}, NOW).getTime()).toBe(NOW + 7 * 86_400_000);
  });

  it('keeps an empty response for the fallback TTL (default 24 hours)', () => {
    expect(marketCacheExpiry(0, {}, NOW).getTime()).toBe(NOW + 24 * 3_600_000);
    expect(marketCacheExpiry(undefined, {}, NOW).getTime()).toBe(NOW + 24 * 3_600_000);
  });

  it('uses the configured TTLs, including numeric strings from env vars', () => {
    const ttls = { liveCachePrimaryTtlDays: '3', liveCacheFallbackTtlHours: 6 };

    expect(marketCacheExpiry(1, ttls, NOW).getTime()).toBe(NOW + 3 * 86_400_000);
    expect(marketCacheExpiry(0, ttls, NOW).getTime()).toBe(NOW + 6 * 3_600_000);
  });

  it('ignores zero, negative or non-numeric TTLs', () => {
    const ttls = { liveCachePrimaryTtlDays: 0, liveCacheFallbackTtlHours: 'abc' };

    expect(marketCacheExpiry(1, ttls, NOW).getTime()).toBe(NOW + 7 * 86_400_000);
    expect(marketCacheExpiry(0, { liveCacheFallbackTtlHours: -2 }, NOW).getTime()).toBe(
      NOW + 24 * 3_600_000
    );
    expect(marketCacheExpiry(0, ttls, NOW).getTime()).toBe(NOW + 24 * 3_600_000);
  });

  it('defaults now to the current time', () => {
    const before = Date.now();
    const expiry = marketCacheExpiry(0, {}).getTime();

    expect(expiry).toBeGreaterThanOrEqual(before + 24 * 3_600_000);
  });
});

describe('isServableMarketCacheDoc', () => {
  it('serves a fresh Reed doc for the UK and a fresh Jooble doc for the US', () => {
    expect(isServableMarketCacheDoc(doc('reed'), 'gb', { now: NOW })).toBe(true);
    expect(isServableMarketCacheDoc(doc('jooble'), 'us', { now: NOW })).toBe(true);
  });

  it('treats any Adzuna doc as a miss', () => {
    expect(isServableMarketCacheDoc(doc('adzuna'), 'us', { now: NOW })).toBe(false);
    expect(isServableMarketCacheDoc(doc('adzuna'), 'gb', { now: NOW })).toBe(false);
  });

  it('treats a UK doc from anything but Reed as a miss', () => {
    expect(isServableMarketCacheDoc(doc('jooble'), 'gb', { now: NOW })).toBe(false);
  });

  it('treats a missing doc, provider, data or expiresAt as a miss', () => {
    expect(isServableMarketCacheDoc(undefined, 'gb', { now: NOW })).toBe(false);
    expect(isServableMarketCacheDoc(doc('reed', { expiresAt: null }), 'gb', { now: NOW })).toBe(
      false
    );
    expect(isServableMarketCacheDoc(doc('reed', { data: null }), 'gb', { now: NOW })).toBe(false);
    expect(isServableMarketCacheDoc({ expiresAt: at(NOW + 1), data: {} }, 'us', { now: NOW })).toBe(
      false
    );
  });

  it('treats an expired doc as a miss', () => {
    expect(isServableMarketCacheDoc(doc('reed', { expiresAt: at(NOW) }), 'gb', { now: NOW })).toBe(
      false
    );
  });

  it('requires numeric mean and count only when asked', () => {
    const histogramOnly = doc('jooble', { data: { provider: 'jooble' } });

    expect(isServableMarketCacheDoc(histogramOnly, 'us', { now: NOW })).toBe(true);
    expect(isServableMarketCacheDoc(histogramOnly, 'us', { now: NOW, requireStats: true })).toBe(
      false
    );
    expect(
      isServableMarketCacheDoc(doc('jooble', { data: { provider: 'jooble', mean: 1 } }), 'us', {
        now: NOW,
        requireStats: true
      })
    ).toBe(false);
    expect(isServableMarketCacheDoc(doc('jooble'), 'us', { now: NOW, requireStats: true })).toBe(
      true
    );
  });

  it('defaults now to the current time', () => {
    expect(
      isServableMarketCacheDoc(doc('reed', { expiresAt: at(Date.now() + 60_000) }), 'gb')
    ).toBe(true);
  });

  it('serves an expired doc only with allowExpired, still checking the provider', () => {
    const expired = doc('reed', { expiresAt: at(NOW - 1) });

    expect(isServableMarketCacheDoc(expired, 'gb', { now: NOW, allowExpired: true })).toBe(true);
    expect(
      isServableMarketCacheDoc(doc('adzuna', { expiresAt: at(NOW - 1) }), 'gb', {
        now: NOW,
        allowExpired: true
      })
    ).toBe(false);
  });
});
