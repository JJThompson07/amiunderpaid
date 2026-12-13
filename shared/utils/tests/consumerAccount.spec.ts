// cspell:ignore Siobhán loginhelp
import {
  CONSUMER_DISPLAY_NAME_MAX,
  CONSUMER_DISPLAY_NAME_MIN,
  normalizeDisplayName,
  safeAccountRedirect
} from '../consumerAccount';
import { describe, expect, it } from 'vitest';

describe('normalizeDisplayName', () => {
  it('trims and collapses inner spaces', () => {
    expect(normalizeDisplayName('  Alex   Dev  ')).toBe('Alex Dev');
  });

  it('accepts letters in any script', () => {
    expect(normalizeDisplayName('Zoë')).toBe('Zoë');
    expect(normalizeDisplayName('Siobhán')).toBe('Siobhán');
    expect(normalizeDisplayName('李雷')).toBe('李雷');
  });

  it('holds 2 to 50 characters after trimming', () => {
    expect(CONSUMER_DISPLAY_NAME_MIN).toBe(2);
    expect(CONSUMER_DISPLAY_NAME_MAX).toBe(50);
    expect(normalizeDisplayName('A')).toBeNull();
    expect(normalizeDisplayName(' A ')).toBeNull();
    expect(normalizeDisplayName('Al')).toBe('Al');
    expect(normalizeDisplayName('a'.repeat(50))).toBe('a'.repeat(50));
    expect(normalizeDisplayName('a'.repeat(51))).toBeNull();
  });

  it('counts characters, not UTF-16 units', () => {
    expect(normalizeDisplayName('😀'.repeat(50))).toBe('😀'.repeat(50));
  });

  it.each([undefined, null, 42, {}, '', '   ', 'Al\u0000ex', 'Al\nex', 'Al\u0085ex'])(
    'refuses %j',
    (value) => {
      expect(normalizeDisplayName(value)).toBeNull();
    }
  );
});

describe('safeAccountRedirect', () => {
  it.each(['/account', '/account/settings', '/salary/nurse/uk?compare=1', '/'])(
    'keeps the same-site path %s',
    (path) => {
      expect(safeAccountRedirect(path)).toBe(path);
    }
  );

  it.each([
    undefined,
    42,
    '',
    'account',
    'https://evil.example/x',
    '//evil.example/x',
    '/\\evil.example',
    '/\t/evil.example',
    '/\n/evil.example',
    '/account/login',
    '/account/login?redirect=/account',
    '/account/signup',
    '/account/signup/'
  ])('falls back for %j', (value) => {
    expect(safeAccountRedirect(value)).toBe('/account');
  });

  it('uses the given fallback', () => {
    expect(safeAccountRedirect('//x', '/account/settings')).toBe('/account/settings');
  });

  it('keeps paths that only start like the auth pages', () => {
    expect(safeAccountRedirect('/account/loginhelp')).toBe('/account/loginhelp');
  });
});
