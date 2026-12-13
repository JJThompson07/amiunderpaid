// The consumer account's shared shape and input rules (openspec consumer-auth), used by the
// /account pages and the /api/account routes alike.

export const CONSUMER_DISPLAY_NAME_MIN = 2;
export const CONSUMER_DISPLAY_NAME_MAX = 50;

/** UK only at launch (Platform decision 7); the field exists so US can come without a migration. */
export type ConsumerCountry = 'uk';

export type ConsumerAccountProfile = {
  uid: string;
  /** null until set: a login made on BenchmarkMyRole has none on its first sign-in here */
  displayName: string | null;
  country: ConsumerCountry;
  createdAt: string;
  updatedAt: string;
};

// eslint-disable-next-line no-control-regex -- matching control characters is the point
const CONTROL = /[\u0000-\u001F\u007F-\u009F]/;

/**
 * A display name ready to store: trimmed, inner runs of spaces collapsed, 2 to 50 characters
 * (letters in any script), or null when it isn't one. Not unique, and only ever shown back to its
 * owner as plain text (design D3).
 */
export const normalizeDisplayName = (value: unknown): string | null => {
  if (typeof value !== 'string' || CONTROL.test(value)) {
    return null;
  }
  const name = value.trim().replace(/\s+/g, ' ');
  const length = [...name].length;
  return length >= CONSUMER_DISPLAY_NAME_MIN && length <= CONSUMER_DISPLAY_NAME_MAX ? name : null;
};

const AUTH_PAGES = /^\/account\/(?:login|signup)(?:[/?#]|$)/;

/**
 * Where to go after signing in: `value` when it's a path on this site, otherwise `fallback`.
 * Refuses anything a browser could read as another site (`//x`, `/\x`, with tabs or newlines in
 * between), and the login and sign-up pages themselves.
 */
export const safeAccountRedirect = (value: unknown, fallback = '/account'): string => {
  if (typeof value !== 'string' || !value.startsWith('/') || CONTROL.test(value)) {
    return fallback;
  }
  if (value.includes('\\') || value.startsWith('//') || AUTH_PAGES.test(value)) {
    return fallback;
  }
  return value;
};
