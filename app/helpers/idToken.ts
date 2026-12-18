// The ID token to send to our own API. The server reads `email_verified` from the token, not from
// the user record, and Firebase only puts the new value in a newly minted token. After the
// verification link, Firebase's start-up reload marks the user verified but keeps the cached token,
// which still says unverified for up to an hour, so the portal offered a key the server then refused.
// A user who is verified but whose token says otherwise gets a fresh token.
import type { User } from 'firebase/auth';

export type IdTokenUser = Pick<User, 'emailVerified' | 'getIdToken' | 'getIdTokenResult'>;

export const freshIdToken = async (user: IdTokenUser, forceRefresh = false): Promise<string> => {
  if (forceRefresh || !user.emailVerified) {
    return user.getIdToken(forceRefresh);
  }
  const current = await user.getIdTokenResult();
  if (current.claims.email_verified === true) {
    return current.token;
  }
  return user.getIdToken(true);
};
