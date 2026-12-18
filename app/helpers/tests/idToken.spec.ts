import { describe, expect, it, vi } from 'vitest';
import type { IdTokenUser } from '../idToken';
import { freshIdToken } from '../idToken';

type FakeUser = {
  emailVerified: boolean;
  getIdToken: ReturnType<typeof vi.fn>;
  getIdTokenResult: ReturnType<typeof vi.fn>;
  asUser: IdTokenUser;
};

const fakeUser = (emailVerified: boolean, tokenSaysVerified: boolean | undefined): FakeUser => {
  const user = {
    emailVerified,
    getIdToken: vi.fn(async (force?: boolean) => (force ? 'fresh-token' : 'cached-token')),
    getIdTokenResult: vi.fn(async () => ({
      token: 'cached-token',
      claims: tokenSaysVerified === undefined ? {} : { email_verified: tokenSaysVerified }
    }))
  };
  return Object.assign(user, { asUser: user as unknown as IdTokenUser });
};

describe('freshIdToken', () => {
  it('mints a new token when the user is verified but the cached token still says unverified', async () => {
    const user = fakeUser(true, false);
    expect(await freshIdToken(user.asUser)).toBe('fresh-token');
    expect(user.getIdToken).toHaveBeenCalledWith(true);
  });

  it('mints a new token when the cached token has no verified claim at all', async () => {
    const user = fakeUser(true, undefined);
    expect(await freshIdToken(user.asUser)).toBe('fresh-token');
  });

  it('keeps the cached token when it already says verified', async () => {
    const user = fakeUser(true, true);
    expect(await freshIdToken(user.asUser)).toBe('cached-token');
    expect(user.getIdToken).not.toHaveBeenCalled();
  });

  it('keeps the cached token for an unverified user, without reading its claims', async () => {
    const user = fakeUser(false, false);
    expect(await freshIdToken(user.asUser)).toBe('cached-token');
    expect(user.getIdToken).toHaveBeenCalledWith(false);
    expect(user.getIdTokenResult).not.toHaveBeenCalled();
  });

  it('forces a refresh when asked, without reading the claims', async () => {
    const user = fakeUser(true, true);
    expect(await freshIdToken(user.asUser, true)).toBe('fresh-token');
    expect(user.getIdTokenResult).not.toHaveBeenCalled();
  });
});
