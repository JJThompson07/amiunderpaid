import { describe, expect, it } from 'vitest';
import { generateCacheKey } from '../marketCacheKey';

describe('generateCacheKey', () => {
  it('generates a v2-prefixed lowercase dash-separated key', () => {
    const key = generateCacheKey('Software Developer', 'London', 'gb');
    expect(key).toBe('v2-gb-london-software-developer');
  });

  it('handles empty or missing location', () => {
    const key = generateCacheKey('Software Developer', '', 'gb');
    expect(key).toBe('v2-gb--software-developer');
  });

  it('preserves +, #, and . for specific programming languages', () => {
    const key1 = generateCacheKey('C++ Developer', 'London', 'us');
    const key2 = generateCacheKey('C# Engineer', 'Remote', 'gb');
    const key3 = generateCacheKey('.NET Developer', 'UK', 'gb');

    expect(key1).toBe('v2-us-london-c++-developer');
    expect(key2).toBe('v2-gb-remote-c#-engineer');
    expect(key3).toBe('v2-gb-uk-.net-developer');
  });

  it('replaces all other special characters with dashes and trims them', () => {
    const key = generateCacheKey('Developer (Backend) & DevOps!', 'New York, NY', 'us');
    expect(key).toBe('v2-us-new-york-ny-developer-backend-devops-');
  });

  it('truncates and hashes keys longer than 200 characters to prevent Firestore overflow', () => {
    const longTitle = 'a'.repeat(150);
    const longLocation = 'b'.repeat(100);
    const key = generateCacheKey(longTitle, longLocation, 'gb');

    expect(key.length).toBeLessThanOrEqual(200);
    expect(key.length).toBe(197); // 180 chars + '-' + 16 char hash
    expect(key.startsWith(`v2-gb-${'b'.repeat(100)}-${'a'.repeat(73)}`)).toBe(true);
    expect(key).toMatch(/-[a-f0-9]{16}$/); // ends with dash and 16 char hex hash
  });

  it('generates a distinct key when a category is provided', () => {
    const withCategory = generateCacheKey('Software Developer', 'London', 'gb', 'it-jobs');
    const withoutCategory = generateCacheKey('Software Developer', 'London', 'gb');

    expect(withCategory).toBe('v2-gb-london-software-developer-cat-it-jobs');
    expect(withCategory).not.toBe(withoutCategory);
  });

  it('treats an empty or undefined category the same as omitting it', () => {
    const undefinedCategory = generateCacheKey('Software Developer', 'London', 'gb', undefined);
    const emptyCategory = generateCacheKey('Software Developer', 'London', 'gb', '');
    const omitted = generateCacheKey('Software Developer', 'London', 'gb');

    expect(undefinedCategory).toBe(omitted);
    expect(emptyCategory).toBe(omitted);
  });

  it('lowercases and sanitizes the category the same way as title/location', () => {
    const key = generateCacheKey('Developer', 'London', 'gb', 'IT & Software Jobs');
    expect(key).toBe('v2-gb-london-developer-cat-it-software-jobs');
  });
});
