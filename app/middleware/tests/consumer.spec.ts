import { describe, expect, it, vi } from 'vitest';

let current: unknown = null;
const navigateTo = vi.fn((to: unknown) => to);
vi.stubGlobal('defineNuxtRouteMiddleware', (fn: unknown) => fn);
vi.stubGlobal('getCurrentUser', async () => current);
vi.stubGlobal('navigateTo', navigateTo);

const { default: middleware } = await import('../consumer');
const run = middleware as unknown as (to: { fullPath: string }) => Promise<unknown>;

describe('consumer middleware', () => {
  it('lets a signed-in user through', async () => {
    current = { uid: 'u1' };
    expect(await run({ fullPath: '/account' })).toBeUndefined();
  });

  it('sends a signed-out visitor to the login, remembering where they were going', async () => {
    current = null;
    expect(await run({ fullPath: '/account/settings?tab=1' })).toEqual({
      path: '/account/login',
      query: { redirect: '/account/settings?tab=1' }
    });
  });
});
