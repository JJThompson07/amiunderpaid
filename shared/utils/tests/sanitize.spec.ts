import { describe, expect, it } from 'vitest';
import { redactCredentials, sanitizeMarketData, sanitizeUrl } from '../sanitize';

describe('sanitizeMarketData', () => {
  it('returns primitive values as is', () => {
    expect(sanitizeMarketData(null)).toBe(null);
    expect(sanitizeMarketData('string')).toBe('string');
    expect(sanitizeMarketData(123)).toBe(123);
    expect(sanitizeMarketData(undefined)).toBe(undefined);
  });

  it('strips keys that both start AND end with __', () => {
    const input = {
      valid_key: 'value',
      __invalid__: 'bad',
      __proto__: 'hacked',
      __id__: 42
    };
    expect(sanitizeMarketData(input)).toEqual({ valid_key: 'value' });
  });

  it('keeps keys that only start with __ (not a Firestore reserved key)', () => {
    const input = { __starts: 1, valid: 2 };
    expect(sanitizeMarketData(input)).toEqual({ __starts: 1, valid: 2 });
  });

  it('keeps keys that only end with __ (not a Firestore reserved key)', () => {
    const input = { ends__: 1, valid: 2 };
    expect(sanitizeMarketData(input)).toEqual({ ends__: 1, valid: 2 });
  });

  it('recursively strips invalid keys from nested objects', () => {
    const input = {
      level1: {
        __bad__: 'bad',
        level2: {
          __worse__: 'worse',
          good: 'good'
        }
      }
    };
    expect(sanitizeMarketData(input)).toEqual({
      level1: { level2: { good: 'good' } }
    });
  });

  it('recursively processes elements in an array', () => {
    const input = ['string', { __bad__: 1, good: 2 }, [{ __nested_bad__: 3, nested_good: 4 }]];
    expect(sanitizeMarketData(input)).toEqual(['string', { good: 2 }, [{ nested_good: 4 }]]);
  });
});

describe('sanitizeUrl', () => {
  it('allows http and https URLs', () => {
    expect(sanitizeUrl('https://example.com')).toBe('https://example.com/');
    expect(sanitizeUrl('http://test.com/path')).toBe('http://test.com/path');
  });

  it('blocks javascript: URLs and returns #', () => {
    expect(sanitizeUrl('javascript:alert(1)')).toBe('#');
  });

  it('blocks other protocols and invalid URLs', () => {
    expect(sanitizeUrl('data:text/html,<html>')).toBe('#');
    expect(sanitizeUrl('ftp://server/file')).toBe('#');
    expect(sanitizeUrl('not-a-url')).toBe('#');
    expect(sanitizeUrl(undefined)).toBe('#');
    expect(sanitizeUrl('')).toBe('#');
  });
});

describe('redactCredentials', () => {
  it('redacts an Anthropic API key wherever it appears', () => {
    // cspell:disable-next-line
    const key = 'sk-ant-api03-Ab_cD-12xYz';
    const redacted = redactCredentials(`401 invalid api key ${key} (auth)`);
    expect(redacted).toBe('401 invalid api key sk-ant-REDACTED (auth)');
    expect(redacted).not.toContain('Ab_cD');
  });

  it.each(['app_id', 'app_key', 'api_key', 'apikey', 'key', 'registrationkey', 'token'])(
    'redacts the %s query param',
    (param) => {
      const message = `[GET] "https://api.example.com/v1/search?q=nurse&${param}=s3cr3t&page=1": 429`;

      const redacted = redactCredentials(message);

      expect(redacted).not.toContain('s3cr3t');
      expect(redacted).toContain(`${param}=REDACTED&page=1`);
    }
  );

  it('redacts a Jooble key in the URL path', () => {
    const message = '[POST] "https://jooble.org/api/abc-123-key": 403 Forbidden';

    expect(redactCredentials(message)).toBe(
      '[POST] "https://jooble.org/api/REDACTED": 403 Forbidden'
    );
  });

  it('redacts the key BLS echoes back in a rejection message', () => {
    // the real response to an invalid registrationkey (checked against api.bls.gov 2026-12-01)
    const message =
      'BLS request failed: REQUEST_NOT_PROCESSED The key:s3cr3t0123 provided by the User is invalid.';

    expect(redactCredentials(message)).toBe(
      'BLS request failed: REQUEST_NOT_PROCESSED The key:REDACTED provided by the User is invalid.'
    );
  });

  it('redacts every occurrence and matches the param name case-insensitively', () => {
    const message = 'first ?TOKEN=one then &token=two';

    expect(redactCredentials(message)).toBe('first ?TOKEN=REDACTED then &token=REDACTED');
  });

  it('leaves a message without credentials unchanged', () => {
    expect(redactCredentials('fetch failed: ECONNRESET')).toBe('fetch failed: ECONNRESET');
  });
});
