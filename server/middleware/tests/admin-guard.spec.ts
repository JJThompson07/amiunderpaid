// cspell:ignore dmin Fadmin
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { H3Event } from 'h3';
import { verifyAdmin } from '../../utils/firebase';
import type AdminGuardHandler from '../admin-guard';

vi.stubGlobal(
  'defineEventHandler',
  (fn: (event: H3Event) => Promise<void>): ((event: H3Event) => Promise<void>) => fn
);
vi.stubGlobal('getRequestURL', (event: H3Event) => new URL(event.path, 'http://localhost'));
vi.stubGlobal('createError', (err: { statusCode: number; statusMessage: string }) =>
  Object.assign(new Error(err.statusMessage), err)
);

vi.mock('../../utils/firebase', () => ({
  verifyAdmin: vi.fn()
}));

describe('Admin Guard Middleware', () => {
  let handler: typeof AdminGuardHandler;

  beforeEach(async () => {
    vi.clearAllMocks();
    const mod = await import('../admin-guard');
    handler = mod.default;
  });

  it('should call verifyAdmin for /api/admin/ routes', async () => {
    const event = { path: '/api/admin/users' } as unknown as H3Event;

    await handler(event);

    expect(verifyAdmin).toHaveBeenCalledWith(event);
  });

  // codebase audit C1: the router decodes before dispatching, so the guard must too
  it.each([
    '/api/%61dmin/grant-admin',
    '/api/%61%64%6D%69%6E/suggestions',
    '/api//admin/suggestions',
    '/api%2Fadmin/suggestions',
    '/%61pi/admin/suggestions',
    '/api/admin'
  ])('should call verifyAdmin for %s', async (path) => {
    const event = { path } as unknown as H3Event;

    await handler(event);

    expect(verifyAdmin).toHaveBeenCalledWith(event);
  });

  it('refuses a malformed escape with a 400 instead of guessing', async () => {
    const event = { path: '/api/%E0%A4%A/grant-admin' } as unknown as H3Event;

    await expect(handler(event)).rejects.toMatchObject({ statusCode: 400 });
    expect(verifyAdmin).not.toHaveBeenCalled();
  });

  it.each(['/salary/100%', '/jobs/%E0%A4%A/x'])(
    'lets %s through to the router: a stray % off /api is not the guard’s to refuse',
    async (path) => {
      await expect(handler({ path } as unknown as H3Event)).resolves.toBeUndefined();
      expect(verifyAdmin).not.toHaveBeenCalled();
    }
  );

  it('should NOT call verifyAdmin for non-admin routes', async () => {
    const event = { path: '/api/user/profile' } as unknown as H3Event;

    await handler(event);

    expect(verifyAdmin).not.toHaveBeenCalled();
  });

  it('should NOT call verifyAdmin for non-api routes', async () => {
    const event = { path: '/admin/dashboard' } as unknown as H3Event;

    await handler(event);

    expect(verifyAdmin).not.toHaveBeenCalled();
  });

  it('should throw if verifyAdmin throws', async () => {
    const event = { path: '/api/admin/settings' } as unknown as H3Event;

    const error = new Error('Forbidden');
    vi.mocked(verifyAdmin).mockRejectedValueOnce(error);

    await expect(handler(event)).rejects.toThrow('Forbidden');
  });
});
