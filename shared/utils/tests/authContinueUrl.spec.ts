import {
  buildContinueUrl,
  consumerOrigin,
  developerOrigin,
  validateContinueUrl
} from '../authContinueUrl';
import { describe, expect, it } from 'vitest';

describe('validateContinueUrl', () => {
  it.each([
    'https://www.amiunderpaid.co.uk/account',
    'https://www.amiunderpaid.co.uk/account/login',
    'https://www.benchmarkmyrole.com/dashboard'
  ])('allows %s', (url) => {
    expect(validateContinueUrl(url)).toBe(url);
  });

  it.each([
    undefined,
    42,
    'not a url',
    '/account',
    'https://evil.example/account',
    'https://www.amiunderpaid.co.uk.evil.example/account',
    'http://www.amiunderpaid.co.uk/account',
    'https://www.amiunderpaid.com/account',
    'https://amiunderpaid.co.uk/account',
    'javascript:alert(1)',
    'https://user:pass@www.amiunderpaid.co.uk/account',
    'https://www.amiunderpaid.co.uk/auth/action?mode=x',
    'https://www.amiunderpaid.co.uk/auth',
    'http://ami-uk.localhost:3000/account'
  ])('refuses %j in production', (url) => {
    expect(validateContinueUrl(url)).toBeNull();
  });

  it('allows the local sites only in dev', () => {
    for (const url of [
      'http://ami-uk.localhost:3000/account',
      'http://bmr.localhost:3000/dashboard',
      'http://localhost:3000/account',
      'http://127.0.0.1:3000/account'
    ]) {
      expect(validateContinueUrl(url, true)).toBe(url);
      expect(validateContinueUrl(url)).toBeNull();
    }
    expect(validateContinueUrl('https://www.benchmarkmyrole.com/dashboard', true)).not.toBeNull();
    expect(validateContinueUrl('http://evil.localhost:3000/x', true)).toBeNull();
  });
});

describe('buildContinueUrl and the site origins', () => {
  it('builds each site’s continue URL', () => {
    expect(buildContinueUrl(consumerOrigin(), '/account')).toBe(
      'https://www.amiunderpaid.co.uk/account'
    );
    expect(buildContinueUrl(developerOrigin(), '/dashboard')).toBe(
      'https://www.benchmarkmyrole.com/dashboard'
    );
    expect(buildContinueUrl(consumerOrigin(true), '/account', true)).toBe(
      'http://ami-uk.localhost:3000/account'
    );
    expect(developerOrigin(true)).toBe('http://bmr.localhost:3000');
  });

  it('uses and allows amiunderpaid.com only with US accounts on (openspec us-accounts-profile)', () => {
    expect(consumerOrigin(false, true)).toBe('https://www.amiunderpaid.com');
    expect(consumerOrigin(true, true)).toBe('http://ami-us.localhost:3000');
    expect(buildContinueUrl(consumerOrigin(false, true), '/account', false, true)).toBe(
      'https://www.amiunderpaid.com/account'
    );
    expect(buildContinueUrl('https://www.amiunderpaid.com', '/account')).toBeNull();
    expect(validateContinueUrl('http://ami-us.localhost:3000/account', false, true)).toBeNull();
    expect(validateContinueUrl('http://ami-us.localhost:3000/account', true, true)).toBe(
      'http://ami-us.localhost:3000/account'
    );
  });

  it('refuses a path that leaves the allowlist', () => {
    expect(buildContinueUrl(consumerOrigin(), '/auth/action')).toBeNull();
    expect(buildContinueUrl('https://evil.example', '/x')).toBeNull();
  });
});
