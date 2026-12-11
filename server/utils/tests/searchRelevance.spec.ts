import { describe, expect, it } from 'vitest';
import {
  ALL_SENIORITY_WORDS,
  calculateTitleRelevanceScore,
  extractSearchAnchorPhrase,
  filterAndRankJobsByRelevance,
  SCOPE_MODIFIERS,
  tokenize
} from '../searchRelevance';

describe('searchRelevance', () => {
  describe('calculateTitleRelevanceScore', () => {
    it('scores an exact title match as 1.0', () => {
      expect(calculateTitleRelevanceScore('Group Head of Finance', 'Group Head of Finance')).toBe(
        1
      );
    });

    it('scores partial overlap proportionally', () => {
      // search tokens (after stop-word strip): group, head, finance (3 tokens)
      // candidate "Head of Finance" tokens: head, finance -> overlap 2/3
      expect(calculateTitleRelevanceScore('Head of Finance', 'Group Head of Finance')).toBeCloseTo(
        2 / 3
      );
    });

    it('scores completely unrelated titles as 0', () => {
      expect(calculateTitleRelevanceScore('Sales Executive', 'Group Head of Finance')).toBe(0);
    });

    it('applies domain stemming so financial/finance and accounting/accountant match', () => {
      expect(calculateTitleRelevanceScore('Financial Director', 'Finance Director')).toBe(1);
      expect(calculateTitleRelevanceScore('Accountant', 'Accounting')).toBe(1);
    });

    it('does not score a plain "C" listing as a full match for a "C#" search', () => {
      // Regression guard: before tokenize retained # as a token character, "c#"
      // and "c" both collapsed to the same token and this scored 1.0.
      expect(calculateTitleRelevanceScore('C Developer', 'C# Developer')).toBeLessThan(1);
    });
  });

  describe('tokenize', () => {
    it('strips stop words and punctuation', () => {
      expect(tokenize('Head of Finance & Corporate Accounting')).toEqual([
        'head',
        'finance',
        'corporate',
        'accountant'
      ]);
    });

    it('retains # and + as token characters so C# and C++ do not collapse to C', () => {
      expect(tokenize('C# Developer')).toEqual(['c#', 'developer']);
      expect(tokenize('C++ Developer')).toEqual(['c++', 'developer']);
    });
  });

  describe('filterAndRankJobsByRelevance', () => {
    it('rejects mid-level roles on a leadership search', () => {
      const jobs = [
        { title: 'Group Head of Finance' },
        { title: 'Group Financial Accountant' },
        { title: 'Finance Analyst' },
        { title: 'Finance Assistant' }
      ];

      const result = filterAndRankJobsByRelevance(jobs, 'Group Head of Finance');

      expect(result.map((j) => j.title)).toEqual(['Group Head of Finance']);
    });

    it('preserves qualified leadership variations', () => {
      const jobs = [
        { title: 'Head of Finance & Corporate Accounting' },
        { title: 'Director of Group Finance' }
      ];

      const result = filterAndRankJobsByRelevance(jobs, 'Group Head of Finance');

      expect(result.map((j) => j.title)).toEqual([
        'Head of Finance & Corporate Accounting',
        'Director of Group Finance'
      ]);
    });

    it('requires 100% token overlap for a 1-2 word query', () => {
      const jobs = [{ title: 'Senior Developer' }, { title: 'Developer Relations Lead' }];

      const result = filterAndRankJobsByRelevance(jobs, 'Developer');

      // "Senior Developer" contains "developer" -> 100% overlap, passes.
      // "Developer Relations Lead" also contains "developer" -> passes too,
      // but is a Manager/Lead-tier title, still >= Mid/Core tier of "Developer".
      expect(result.map((j) => j.title)).toEqual(['Senior Developer', 'Developer Relations Lead']);
    });

    it('requires >= 66% token overlap for a 3+ word query', () => {
      const jobs = [
        { title: 'Group Head of Finance' }, // 3/3 overlap
        { title: 'Head of Finance' }, // 2/3 overlap (>= 66%)
        { title: 'Head' } // 1/3 overlap (< 66%), also fails on missing "finance" domain relevance
      ];

      const result = filterAndRankJobsByRelevance(jobs, 'Group Head of Finance');

      expect(result.map((j) => j.title)).toEqual(['Group Head of Finance', 'Head of Finance']);
    });

    it('sorts results by relevance score descending', () => {
      const jobs = [{ title: 'Head of Finance' }, { title: 'Group Head of Finance' }];

      const result = filterAndRankJobsByRelevance(jobs, 'Group Head of Finance');

      expect(result.map((j) => j.title)).toEqual(['Group Head of Finance', 'Head of Finance']);
    });

    it('returns jobs unchanged when the search title has no meaningful tokens', () => {
      const jobs = [{ title: 'Anything' }];

      expect(filterAndRankJobsByRelevance(jobs, 'of the')).toEqual(jobs);
    });

    it('rejects 3+-word listings missing a domain-specific token despite matching hierarchy-level and role-noun tokens', () => {
      const jobs = [
        { title: 'Lead Mechanical Engineer' },
        { title: 'Lead Electrical Engineer' },
        { title: 'RF Lead Engineer' }
      ];

      const result = filterAndRankJobsByRelevance(jobs, 'Lead Software Engineer');

      expect(result).toEqual([]);
    });

    it('accepts a 3+-word listing that matches every domain token and satisfies hierarchy compatibility', () => {
      const jobs = [{ title: 'Lead Software & Cloud Engineer' }];

      const result = filterAndRankJobsByRelevance(jobs, 'Lead Software Engineer');

      expect(result.map((j) => j.title)).toEqual(['Lead Software & Cloud Engineer']);
    });

    it('rejects a listing that substitutes one mid_core role-noun for another, even when other tokens match', () => {
      // "developer" is a distinct mid_core profession token from "engineer" --
      // not a literal or DOMAIN_STEMS match -- so it is not treated as
      // interchangeable just because both are mid_core.
      const jobs = [{ title: 'Lead Software Developer' }];

      const result = filterAndRankJobsByRelevance(jobs, 'Lead Software Engineer');

      expect(result).toEqual([]);
    });

    it('accepts a listing that omits an optional scope-modifier token', () => {
      const jobs = [{ title: 'Financial Analyst' }];

      const result = filterAndRankJobsByRelevance(jobs, 'Senior Financial Analyst');

      expect(result.map((j) => j.title)).toEqual(['Financial Analyst']);
    });

    it('accepts a listing that substitutes a same-tier hierarchy-level word', () => {
      const jobs = [{ title: 'Director of Operations' }];

      const result = filterAndRankJobsByRelevance(jobs, 'Head of Operations');

      expect(result.map((j) => j.title)).toEqual(['Director of Operations']);
    });

    it('rejects a listing whose only shared tokens are cross-profession mid_core role-nouns at the same rank', () => {
      // "nurse" and "engineer" are both mid_core (same tier rank), but they
      // are different professions -- tier-rank compatibility alone must not
      // substitute for the domain-token match requirement.
      const jobs = [{ title: 'Senior Nurse' }];

      const result = filterAndRankJobsByRelevance(jobs, 'Senior Engineer');

      expect(result).toEqual([]);
    });

    it('rejects non-IT multi-word roles missing the domain-specific token', () => {
      const jobs = [{ title: 'Lead Dental Nurse' }];

      const result = filterAndRankJobsByRelevance(jobs, 'Lead Veterinary Nurse');

      expect(result).toEqual([]);
    });
  });

  describe('extractSearchAnchorPhrase', () => {
    it('strips a recognized leading modifier', () => {
      expect(extractSearchAnchorPhrase('Group Head of Finance')).toBe('Head of Finance');
    });

    it('is a no-op on an already-minimal title', () => {
      expect(extractSearchAnchorPhrase('Head of Finance')).toBe('Head of Finance');
    });

    it('is a no-op when a pre-token is not a recognized modifier', () => {
      expect(extractSearchAnchorPhrase('Finance Director')).toBe('Finance Director');
    });

    it('is a conservative no-op when a non-modifier sits between the modifier and the anchor', () => {
      expect(extractSearchAnchorPhrase('Group Finance Director')).toBe('Group Finance Director');
    });

    it('is a no-op when no seniority-tier token exists at all', () => {
      expect(extractSearchAnchorPhrase('Data Pipeline')).toBe('Data Pipeline');
    });

    it('strips multiple stacked recognized modifiers', () => {
      expect(extractSearchAnchorPhrase('UK Group Head of Finance')).toBe('Head of Finance');
    });
  });

  describe('regression guard', () => {
    it('never lets SCOPE_MODIFIERS overlap with seniority-tier vocabulary', () => {
      const overlap = ALL_SENIORITY_WORDS.filter((word) => SCOPE_MODIFIERS.has(word));
      expect(overlap).toEqual([]);
    });
  });
});

// audit C8c: the seniority ladder agreed 2026-12-03 (junior -> base -> senior -> lead -> head ->
// executive). A level search takes its own level and one step towards base; head and executive
// take their own level only; a search with no level word takes any level.
describe('seniority ladder', () => {
  const pool = [
    'Junior Software Engineer',
    'Software Engineer',
    'Intermediate Software Engineer',
    'Senior Software Engineer',
    'Lead Software Engineer',
    'Principal Software Engineer',
    'Head of Software Engineering',
    'Chief Software Engineer'
  ];
  const accepted = (search: string): string[] =>
    filterAndRankJobsByRelevance(
      pool.map((title) => ({ title })),
      search
    )
      .map((job) => job.title)
      .sort();

  it.each([
    [
      'Junior Software Engineer',
      ['Intermediate Software Engineer', 'Junior Software Engineer', 'Software Engineer']
    ],
    ['Intermediate Software Engineer', ['Intermediate Software Engineer', 'Software Engineer']],
    [
      'Senior Software Engineer',
      ['Intermediate Software Engineer', 'Senior Software Engineer', 'Software Engineer']
    ],
    [
      'Lead Software Engineer',
      ['Lead Software Engineer', 'Principal Software Engineer', 'Senior Software Engineer']
    ],
    ['Chief Software Engineer', ['Chief Software Engineer']]
  ])('%s accepts its level and one step towards base', (search, expected) => {
    expect(accepted(search)).toEqual(expected);
  });

  it('a search with no level word accepts every level that shares its role noun', () => {
    // "Head of Software Engineering" has "engineering", not the required "engineer"
    expect(accepted('Software Engineer')).toEqual(
      pool.filter((title) => title !== 'Head of Software Engineering').sort()
    );
  });

  it('a title ending in controller, manager or supervisor names the job, not a level', () => {
    const titles = (search: string, jobs: string[]): string[] =>
      filterAndRankJobsByRelevance(
        jobs.map((title) => ({ title })),
        search
      ).map((job) => job.title);
    expect(
      titles('Financial Controller', [
        'Financial Controller',
        'Senior Financial Controller',
        'Senior Financial Analyst',
        'Finance Lead'
      ])
    ).toEqual(['Financial Controller', 'Senior Financial Controller']);
    expect(
      titles('Senior Project Manager', [
        'Senior Project Manager',
        'Project Manager',
        'Senior Project Coordinator',
        'Lead Project Manager'
      ])
    ).toEqual(['Senior Project Manager', 'Project Manager']);
    expect(titles('Warehouse Supervisor', ['Senior Warehouse Operative'])).toEqual([]);
  });

  it('finds the job name before a qualifier like "- Hybrid", "(Contract)" or ", Finance"', () => {
    const titles = (search: string, jobs: string[]): string[] =>
      filterAndRankJobsByRelevance(
        jobs.map((title) => ({ title })),
        search
      ).map((job) => job.title);
    expect(
      titles('Senior Financial Controller', [
        'Financial Controller - Hybrid',
        'Financial Controller | Leeds',
        'Senior Financial Analyst'
      ])
    ).toEqual(['Financial Controller - Hybrid', 'Financial Controller | Leeds']);
    expect(
      titles('Project Manager (Remote)', ['Senior Project Coordinator', 'Project Manager, Remote'])
    ).toEqual(['Project Manager, Remote']);
    expect(titles('Manager, Finance', ['Senior Finance Analyst'])).toEqual([]);
    expect(
      titles('Senior Project Manager', ['Project Manager UK', 'Project Manager Contract'])
    ).toEqual(['Project Manager UK', 'Project Manager Contract']);
  });

  it('reads the level from every word, qualifiers included, erring towards rejecting', () => {
    const titles = (search: string, jobs: string[]): string[] =>
      filterAndRankJobsByRelevance(
        jobs.map((title) => ({ title })),
        search
      ).map((job) => job.title);
    // a qualifier's level word counts, so "Head Office" is rejected rather than risk the reverse
    expect(
      titles('Senior Financial Controller', [
        'Senior Financial Controller - Head Office',
        'Interim - Financial Controller',
        'Contract | Financial Controller',
        'Head of Finance - Financial Controller'
      ])
    ).toEqual(['Interim - Financial Controller', 'Contract | Financial Controller']);
    expect(
      titles('Senior Project Manager', [
        '(Senior) Project Manager',
        'Senior Project Manager (Team Lead)'
      ])
    ).toEqual(['(Senior) Project Manager']);
    // a senior listing behind a leading qualifier is never read as base
    expect(
      titles('Junior Accountant', ['Junior Accountant', 'Maternity Cover - Senior Accountant'])
    ).toEqual(['Junior Accountant']);
  });

  it('turns down head and executive listings for a role-noun search with no level word', () => {
    const titles = (search: string, jobs: string[]): string[] =>
      filterAndRankJobsByRelevance(
        jobs.map((title) => ({ title })),
        search
      ).map((job) => job.title);
    expect(
      titles('Financial Controller', [
        'Financial Controller',
        'Senior Financial Controller',
        'Financial Controller / Finance Director',
        'Group Financial Controller - Director'
      ])
    ).toEqual(['Financial Controller', 'Senior Financial Controller']);
    // a plain search with no role noun still takes any level
    expect(
      titles('Software Engineer', ['Software Engineer', 'Director of Software Engineer'])
    ).toEqual(['Software Engineer', 'Director of Software Engineer']);
  });

  it('lets a role-noun listing with no level word suit a search for the same job short of head', () => {
    const titles = (search: string, jobs: string[]): string[] =>
      filterAndRankJobsByRelevance(
        jobs.map((title) => ({ title })),
        search
      ).map((job) => job.title);
    expect(titles('Lead Project Manager', ['Lead Project Manager', 'Project Manager'])).toEqual([
      'Lead Project Manager',
      'Project Manager'
    ]);
    expect(titles('Senior Project Manager', ['Project Manager'])).toEqual(['Project Manager']);
    expect(titles('Junior Project Manager', ['Project Manager'])).toEqual(['Project Manager']);
    expect(titles('Head of Project Manager', ['Project Manager'])).toEqual([]);
  });

  it('reads a manager listing for another job as the lead level', () => {
    const titles = (search: string, jobs: string[]): string[] =>
      filterAndRankJobsByRelevance(
        jobs.map((title) => ({ title })),
        search
      ).map((job) => job.title);
    expect(
      titles('Senior Developer', [
        'Senior Developer',
        'Development Manager',
        'Software Development Manager'
      ])
    ).toEqual(['Senior Developer']);
    expect(titles('Senior Accountant', ['Accounting Manager'])).toEqual([]);
    expect(titles('Intermediate Accountant', ['Accounting Manager'])).toEqual([]);
    expect(titles('Junior Developer', ['Development Manager'])).toEqual([]);
    expect(titles('Lead Developer', ['Development Manager'])).toEqual(['Development Manager']);
  });

  it('reads a plural role noun as the job', () => {
    const titles = (search: string, jobs: string[]): string[] =>
      filterAndRankJobsByRelevance(
        jobs.map((title) => ({ title })),
        search
      ).map((job) => job.title);
    expect(
      titles('Project Manager', ['Project Managers - Multiple Roles', 'Shift Supervisors'])
    ).toEqual(['Project Managers - Multiple Roles']);
  });

  it('keeps a slash inside the job name', () => {
    const titles = (search: string, jobs: string[]): string[] =>
      filterAndRankJobsByRelevance(
        jobs.map((title) => ({ title })),
        search
      ).map((job) => job.title);
    expect(titles('Lead Designer', ['Lead Designer', 'UI/UX Lead Designer'])).toEqual([
      'Lead Designer',
      'UI/UX Lead Designer'
    ]);
  });

  it('takes the level from a qualifier made only of level words', () => {
    const titles = (search: string, jobs: string[]): string[] =>
      filterAndRankJobsByRelevance(
        jobs.map((title) => ({ title })),
        search
      ).map((job) => job.title);
    expect(titles('Junior Developer', ['Junior Developer', 'Developer - Senior'])).toEqual([
      'Junior Developer'
    ]);
    expect(titles('Lead Software Engineer', ['Software Engineer - Lead'])).toEqual([
      'Software Engineer - Lead'
    ]);
    expect(
      titles('Senior Financial Controller', [
        'Lead - Financial Controller',
        'Financial Controller (Lead)'
      ])
    ).toEqual([]);
  });

  it('still reads manager as the lead level when it does not end the job name', () => {
    expect(
      filterAndRankJobsByRelevance(
        [{ title: 'Manager Finance Operations' }, { title: 'Senior Finance Operations Analyst' }],
        'Manager Finance Operations'
      ).map((job) => job.title)
    ).toEqual(['Manager Finance Operations', 'Senior Finance Operations Analyst']);
  });

  it('a head search takes head-level listings only, not executive or lead ones', () => {
    const jobs = [
      { title: 'Head of Finance' },
      { title: 'Finance Director' },
      { title: 'Chief Finance Officer' },
      { title: 'Finance Manager' }
    ];
    expect(filterAndRankJobsByRelevance(jobs, 'Head of Finance').map((job) => job.title)).toEqual([
      'Head of Finance',
      'Finance Director'
    ]);
  });
});
