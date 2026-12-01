/**
 * Shared data sanitization utilities for market data API responses.
 *
 * These utilities are consumed on both the client (useJobs composable)
 * and the server (market-data endpoints) to ensure consistent behaviour.
 */

/**
 * Recursively cleans a data object before saving to Firestore or passing
 * to client state. Strips keys that both start AND end with `__` since
 * these are reserved by Firestore and can cause write errors.
 */
export const sanitizeMarketData = <T>(data: T): T => {
  if (Array.isArray(data)) {
    return (data as unknown[]).map((item) => sanitizeMarketData(item)) as T;
  }
  if (data !== null && typeof data === 'object') {
    const obj = data as Record<string, unknown>;
    const result: Record<string, unknown> = {};
    for (const key of Object.keys(obj)) {
      // Remove keys that start AND end with '__' (reserved by Firestore).
      // Uses || so that a key only needs to fail ONE side to be kept.
      if (!key.startsWith('__') || !key.endsWith('__')) {
        result[key] = sanitizeMarketData(obj[key]);
      }
    }
    return result as T;
  }
  return data;
};

/**
 * Sanitizes URLs to prevent javascript: execution (XSS)
 * by strictly allowing only http: and https: protocols.
 */
export const sanitizeUrl = (url: string | undefined): string => {
  if (!url) {
    return '#';
  }
  try {
    const parsed = new URL(url);
    if (['http:', 'https:'].includes(parsed.protocol)) {
      return parsed.toString();
    }
  } catch {
    // Invalid URL format
  }
  return '#';
};

const CREDENTIAL_PARAMS = /\b(app_id|app_key|api_key|apikey|key|registrationkey|token)=[^&\s"']+/gi;
// Jooble takes its key as a path segment: https://jooble.org/api/<key>
const JOOBLE_KEY_PATH = /(jooble\.org\/api\/)[^/?#\s"']+/gi;
// BLS echoes a rejected key in its message: "The key:<key> provided by the User is invalid"
const ECHOED_KEY = /\b(key:)\s*[^\s"']+/gi;

/**
 * Strips credentials out of a third-party error message before it is logged, emailed, returned
 * by an admin endpoint or stored (CODE_STANDARDS.md §9.6): `$fetch` errors embed the full request
 * URL, including any key sent as a query param or path segment.
 */
export const redactCredentials = (message: string): string =>
  message
    .replace(CREDENTIAL_PARAMS, '$1=REDACTED')
    .replace(JOOBLE_KEY_PATH, '$1REDACTED')
    .replace(ECHOED_KEY, '$1REDACTED');
