import { beforeEach, describe, expect, it, vi } from 'vitest';

let enabled: unknown = true;
const abortNavigation = vi.fn((error: unknown) => error);
vi.stubGlobal('defineNuxtRouteMiddleware', (fn: unknown) => fn);
vi.stubGlobal('useRuntimeConfig', () => ({ public: { consumerAccountsEnabled: enabled } }));
vi.stubGlobal('abortNavigation', abortNavigation);
vi.stubGlobal('createError', (input: Record<string, unknown>) => input);

const { default: middleware } = await import('../consumer-enabled');
const run = middleware as unknown as () => unknown;

describe('consumer-enabled middleware', () => {
  beforeEach(() => {
    abortNavigation.mockClear();
  });

  it('lets the page load while the switch is on', () => {
    enabled = true;
    expect(run()).toBeUndefined();
    expect(abortNavigation).not.toHaveBeenCalled();
  });

  it.each([false, undefined, 'true'])('aborts with a fatal 404 when it is %j', (value) => {
    enabled = value;
    expect(run()).toEqual({ statusCode: 404, statusMessage: 'Page not found', fatal: true });
  });
});
