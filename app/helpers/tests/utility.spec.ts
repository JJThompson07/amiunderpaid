import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  buildConsumerJobsRoute,
  buildConsumerSalaryRoute,
  formatCurrency,
  formatShortDate,
  getDiff,
  getDiffPercentage,
  getPercentage,
  getRawDiffPercentage,
  getRawUncappedDiffPercentage,
  getUncappedPercentage,
  levenshteinDistance,
  readBrowserStorage,
  readStoredOption,
  slugify,
  writeBrowserStorage
} from '../utility';

describe('utility', () => {
  it('getPercentage', () => {
    expect(getPercentage(50, 100)).toBe(50);
    expect(getPercentage(50, 100, true)).toBe(50);
    expect(getPercentage(50, 0)).toBe(0);
    expect(getPercentage(200, 100)).toBe(100);
  });
  it('getUncappedPercentage', () => {
    expect(getUncappedPercentage(150, 100)).toBe(150);
    expect(getUncappedPercentage(150, 100, true)).toBe(150);
    expect(getUncappedPercentage(150, 0)).toBe(0);
  });
  it('getDiff', () => {
    expect(getDiff(10, 5)).toBe(5);
    expect(getDiff(5, 10)).toBe(5);
    expect(getDiff(5, 10, true)).toBe(-5);
    expect(getDiff(5, 0)).toBe(0);
  });
  it('getDiffPercentage', () => {
    expect(getDiffPercentage(150, 100)).toBe(50);
    expect(getDiffPercentage(150, 0)).toBe(0);
  });
  it('getRawDiffPercentage', () => {
    expect(getRawDiffPercentage(50, 100)).toBe(-50);
    expect(getRawDiffPercentage(150, 0)).toBe(0);
  });
  it('getRawUncappedDiffPercentage', () => {
    expect(getRawUncappedDiffPercentage(50, 100)).toBe(-50);
    expect(getRawUncappedDiffPercentage(150, 0)).toBe(0);
  });
  it('slugify', () => {
    expect(slugify('Hello World')).toBe('hello-world');
    expect(slugify('ui/ux')).toBe('ui-ux');
    expect(slugify('test\\path')).toBe('test-path');
  });
  it('levenshteinDistance', () => {
    expect(levenshteinDistance('kitten', 'sitting')).toBe(3);
    expect(levenshteinDistance('flitten', 'sitting')).toBe(4);
    expect(levenshteinDistance('nurse', 'nurs')).toBe(1);
    expect(levenshteinDistance('engineer', 'engineers')).toBe(1);
    expect(levenshteinDistance('', 'test')).toBe(4);
    expect(levenshteinDistance('test', '')).toBe(4);
    expect(levenshteinDistance('', '')).toBe(0);
  });

  describe('buildConsumerSalaryRoute', () => {
    const profile = {
      jobTitle: 'Programmers and software development professionals',
      socCode: '2134',
      matchedRole: 'Programmers and software development professionals',
      location: 'Leeds',
      salary: 58000,
      country: 'UK'
    };

    it('builds the result path and query for a complete profile', () => {
      expect(buildConsumerSalaryRoute(profile)).toEqual({
        path: '/salary/programmers-and-software-development-professionals/uk/leeds',
        query: {
          q: 'Programmers and software development professionals',
          gov_id: '2134'
        }
      });
    });

    it('leaves the location segment out without an area', () => {
      expect(buildConsumerSalaryRoute({ ...profile, location: '  ' })?.path).toBe(
        '/salary/programmers-and-software-development-professionals/uk'
      );
      expect(buildConsumerSalaryRoute({ ...profile, location: '!?' })?.path).toBe(
        '/salary/programmers-and-software-development-professionals/uk'
      );
      expect(buildConsumerSalaryRoute({ ...profile, location: null })?.path).toBe(
        '/salary/programmers-and-software-development-professionals/uk'
      );
    });

    it('drops gov_id without a SOC code', () => {
      expect(buildConsumerSalaryRoute({ ...profile, socCode: null })?.query).toEqual({
        q: 'Programmers and software development professionals'
      });
    });

    it('never puts the saved salary in the link', () => {
      expect(buildConsumerSalaryRoute(profile)?.query).not.toHaveProperty('compare');
    });

    it('uses the typed title, not the matched role, for the page and the search', () => {
      expect(
        buildConsumerSalaryRoute({ ...profile, jobTitle: 'Senior Platform Engineer' })
      ).toEqual({
        path: '/salary/senior-platform-engineer/uk/leeds',
        query: { q: 'Senior Platform Engineer', gov_id: '2134' }
      });
    });

    it('falls back to the matched role when the typed title cannot be slugged', () => {
      for (const jobTitle of [null, '   ', '!?', '工程师']) {
        expect(buildConsumerSalaryRoute({ ...profile, jobTitle })).toEqual({
          path: '/salary/programmers-and-software-development-professionals/uk/leeds',
          query: {
            q: 'Programmers and software development professionals',
            gov_id: '2134'
          }
        });
      }
    });

    it('returns null with neither a usable title nor a matched role', () => {
      expect(
        buildConsumerSalaryRoute({ ...profile, jobTitle: null, matchedRole: null })
      ).toBeNull();
      expect(
        buildConsumerSalaryRoute({ ...profile, jobTitle: '!?', matchedRole: '工程' })
      ).toBeNull();
      expect(
        buildConsumerSalaryRoute({
          jobTitle: '   ',
          socCode: '2134',
          location: 'Leeds',
          country: 'UK'
        })
      ).toBeNull();
    });
  });

  describe('buildConsumerJobsRoute', () => {
    const profile = {
      jobTitle: 'Senior Platform Engineer',
      matchedRole: 'Programmers and software development professionals',
      location: 'London',
      country: 'UK'
    };

    it('searches the typed title in the region where they work', () => {
      expect(buildConsumerJobsRoute(profile)).toBe('/jobs/senior-platform-engineer/uk/london');
    });

    it('slugs every region name an account can save', () => {
      expect(buildConsumerJobsRoute({ ...profile, location: 'East of England' })).toBe(
        '/jobs/senior-platform-engineer/uk/east-of-england'
      );
      expect(buildConsumerJobsRoute({ ...profile, location: 'Yorkshire and The Humber' })).toBe(
        '/jobs/senior-platform-engineer/uk/yorkshire-and-the-humber'
      );
      expect(buildConsumerJobsRoute({ ...profile, location: 'Northern Ireland' })).toBe(
        '/jobs/senior-platform-engineer/uk/northern-ireland'
      );
      expect(buildConsumerJobsRoute({ ...profile, location: 'Scotland' })).toBe(
        '/jobs/senior-platform-engineer/uk/scotland'
      );
      expect(buildConsumerJobsRoute({ ...profile, location: 'Wales' })).toBe(
        '/jobs/senior-platform-engineer/uk/wales'
      );
    });

    it('searches US jobs in the state where they work (us-job-comparisons)', () => {
      const us = { ...profile, country: 'usa', location: 'California' };
      expect(buildConsumerJobsRoute(us)).toBe('/jobs/senior-platform-engineer/usa/california');
      expect(buildConsumerJobsRoute({ ...us, location: 'District of Columbia' })).toBe(
        '/jobs/senior-platform-engineer/usa/district-of-columbia'
      );
    });

    it('falls back to the matched role, and leaves the region out without one', () => {
      expect(buildConsumerJobsRoute({ ...profile, jobTitle: '!?' })).toBe(
        '/jobs/programmers-and-software-development-professionals/uk/london'
      );
      expect(buildConsumerJobsRoute({ ...profile, location: null })).toBe(
        '/jobs/senior-platform-engineer/uk'
      );
      expect(buildConsumerJobsRoute({ ...profile, location: '  ' })).toBe(
        '/jobs/senior-platform-engineer/uk'
      );
    });

    it('returns null with neither a usable title nor a matched role', () => {
      expect(buildConsumerJobsRoute({ ...profile, jobTitle: null, matchedRole: null })).toBeNull();
    });
  });
});

describe('formatCurrency (openspec us-accounts-profile)', () => {
  it('formats by the currency, whole units by default', () => {
    expect(formatCurrency(142000, 'USD')).toBe('$142,000');
    expect(formatCurrency(74800.4, 'GBP')).toBe('£74,800');
    expect(formatCurrency(null, 'USD')).toBe('$0');
  });

  it('shows a rate to the digits asked for', () => {
    expect(formatCurrency(0.78277, 'GBP', 4)).toBe('£0.7828');
    expect(formatCurrency(1, 'USD', 0)).toBe('$1');
  });
});

describe('formatShortDate', () => {
  it('formats a stored time for the page locale', () => {
    expect(formatShortDate('2026-12-18T10:00:00.000Z', 'en-GB')).toBe('18 Dec 2026');
    expect(formatShortDate('2026-12-18T10:00:00.000Z', 'en-US')).toBe('Dec 18, 2026');
  });

  it('keeps a UTC boundary on its own day west of UTC', () => {
    const tz = process.env.TZ;
    process.env.TZ = 'America/New_York';
    try {
      const reset = '2027-01-01T00:00:00.000Z';
      expect(formatShortDate(reset, 'en-GB')).toBe('31 Dec 2026');
      expect(formatShortDate(reset, 'en-GB', { timeZone: 'UTC' })).toBe('1 Jan 2027');
    } finally {
      if (tz === undefined) {
        delete process.env.TZ;
      } else {
        process.env.TZ = tz;
      }
    }
  });

  it('is empty for a missing or unreadable time', () => {
    expect(formatShortDate('', 'en-GB')).toBe('');
    expect(formatShortDate('not a date', 'en-GB')).toBe('');
  });
});

describe('browser storage', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  const stubStorage = (store: Map<string, string>, blocked = false): void => {
    vi.stubGlobal('window', {
      localStorage: {
        getItem: (key: string) => {
          if (blocked) {
            throw new Error('blocked');
          }
          return store.get(key) ?? null;
        },
        setItem: (key: string, value: string) => {
          if (blocked) {
            throw new Error('blocked');
          }
          store.set(key, value);
        }
      }
    });
  };

  it('reads and writes a value', () => {
    const store = new Map<string, string>();
    stubStorage(store);
    expect(readBrowserStorage('k')).toBeNull();
    writeBrowserStorage('k', 'v');
    expect(store.get('k')).toBe('v');
    expect(readBrowserStorage('k')).toBe('v');
  });

  it('never throws when storage is blocked or missing', () => {
    stubStorage(new Map(), true);
    expect(readBrowserStorage('k')).toBeNull();
    expect(() => writeBrowserStorage('k', 'v')).not.toThrow();
    vi.stubGlobal('window', undefined);
    expect(readBrowserStorage('k')).toBeNull();
    expect(() => writeBrowserStorage('k', 'v')).not.toThrow();
  });

  it('reads a stored option only when it is allowed', () => {
    const store = new Map([['mode', 'list']]);
    stubStorage(store);
    expect(readStoredOption('mode', ['web', 'list'] as const, 'web')).toBe('list');
    store.set('mode', 'tree');
    expect(readStoredOption('mode', ['web', 'list'] as const, 'web')).toBe('web');
    expect(readStoredOption('missing', ['web', 'list'] as const, 'web')).toBe('web');
  });
});
