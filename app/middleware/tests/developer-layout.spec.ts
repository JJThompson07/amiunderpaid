import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { RouteLocationNormalized } from 'vue-router';

const setPageLayout = vi.fn();
let host = 'www.benchmarkmyrole.com';

vi.stubGlobal('defineNuxtRouteMiddleware', (fn: unknown) => fn);
vi.stubGlobal('setPageLayout', setPageLayout);
vi.stubGlobal('useRequestURL', () => ({ host }));

const { default: middleware } = await import('../developer-layout.global');
const run = middleware as unknown as (to: Partial<RouteLocationNormalized>) => void;

describe('developer-layout middleware', () => {
  beforeEach(() => {
    setPageLayout.mockClear();
  });

  it.each(['/', '/privacy-policy'])('uses the developer layout on benchmarkmyrole %s', (path) => {
    host = 'www.benchmarkmyrole.com';
    run({ path });
    expect(setPageLayout).toHaveBeenCalledWith('developer');
  });

  it.each([
    ['www.benchmarkmyrole.com', '/about'],
    ['www.amiunderpaid.co.uk', '/'],
    ['www.amiunderpaid.co.uk', '/privacy-policy'],
    ['www.amiunderpaid.com', '/']
  ])('keeps the default layout on %s%s', (requestHost, path) => {
    host = requestHost;
    run({ path });
    expect(setPageLayout).not.toHaveBeenCalled();
  });
});
