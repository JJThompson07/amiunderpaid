import { beforeEach, describe, expect, it, vi } from 'vitest';

const config: { redisRestUrl?: string; redisRestToken?: string } = {};
vi.stubGlobal('useRuntimeConfig', () => config);

const redisCtor = vi.fn();
vi.mock('@upstash/redis', () => ({ Redis: redisCtor }));

const { getRedis, REDIS_TIMEOUT_MS, resetRedis } = await import('../redis');

describe('getRedis', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    resetRedis();
    delete config.redisRestUrl;
    delete config.redisRestToken;
  });

  it('is null when the store is not configured', () => {
    expect(getRedis()).toBeNull();
    config.redisRestUrl = 'https://example.upstash.io';
    resetRedis();
    expect(getRedis()).toBeNull();
    expect(redisCtor).not.toHaveBeenCalled();
  });

  it('builds one client with a quick retry and a per-request timeout', () => {
    config.redisRestUrl = 'https://example.upstash.io';
    config.redisRestToken = 'token';
    const first = getRedis();
    expect(getRedis()).toBe(first);
    expect(redisCtor).toHaveBeenCalledTimes(1);

    const options = redisCtor.mock.calls[0]![0] as {
      url: string;
      token: string;
      retry: { retries: number; backoff: () => number };
      signal: () => AbortSignal;
      enableTelemetry: boolean;
    };
    expect(options).toMatchObject({ url: 'https://example.upstash.io', token: 'token' });
    expect(options.retry.retries).toBe(1);
    expect(options.retry.backoff()).toBe(50);
    expect(options.signal()).toBeInstanceOf(AbortSignal);
    expect(options.enableTelemetry).toBe(false);
    expect(REDIS_TIMEOUT_MS).toBe(1000);
  });
});
