import { describe, expect, it } from 'vitest';
import {
  buildConsumerSalaryRoute,
  formatPounds,
  formatShortDate,
  getDiff,
  getDiffPercentage,
  getPercentage,
  getRawDiffPercentage,
  getRawUncappedDiffPercentage,
  getUncappedPercentage,
  levenshteinDistance,
  slugify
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
          gov_id: '2134',
          compare: '58000'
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

    it('drops gov_id and compare when there is no SOC code or salary', () => {
      expect(buildConsumerSalaryRoute({ ...profile, socCode: null, salary: null })?.query).toEqual({
        q: 'Programmers and software development professionals'
      });
      expect(buildConsumerSalaryRoute({ ...profile, salary: 0 })?.query.compare).toBeUndefined();
    });

    it('uses the typed title, not the matched role, for the page and the search', () => {
      expect(
        buildConsumerSalaryRoute({ ...profile, jobTitle: 'Senior Platform Engineer' })
      ).toEqual({
        path: '/salary/senior-platform-engineer/uk/leeds',
        query: { q: 'Senior Platform Engineer', gov_id: '2134', compare: '58000' }
      });
    });

    it('falls back to the matched role when the typed title cannot be slugged', () => {
      for (const jobTitle of [null, '   ', '!?', '工程师']) {
        expect(buildConsumerSalaryRoute({ ...profile, jobTitle })).toEqual({
          path: '/salary/programmers-and-software-development-professionals/uk/leeds',
          query: {
            q: 'Programmers and software development professionals',
            gov_id: '2134',
            compare: '58000'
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
          salary: 58000,
          country: 'UK'
        })
      ).toBeNull();
    });
  });
});

describe('formatPounds', () => {
  it('shows whole pounds, and nothing as £0', () => {
    expect(formatPounds(58000)).toBe('£58,000');
    expect(formatPounds(4400.6)).toBe('£4,401');
    expect(formatPounds(null)).toBe('£0');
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
