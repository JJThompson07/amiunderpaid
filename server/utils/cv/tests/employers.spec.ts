// cspell:ignore Alarmwise Arlo Bluefin Brightpath Hartfield Kestrel Clearpath Connectline Glanyrafon Grassmarket Ledgerly Northwind Oakview Pixelworks Sparkline Thamesford Thornbank Ysgol
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { CV_PAGE_BREAK, restoreEmployerPlaceholders } from '../../../../shared/utils/cvUpload';
import { applyEmployerChoice, detectEmployers } from '../employers';
import { stripContactDetails } from '../stripPersonalDetails';

const PACK = readFileSync(
  join(process.cwd(), 'docs/user-login-feature/cv-model-test-pack.md'),
  'utf8'
);
const CVS = new Map<number, string>(
  [...PACK.matchAll(/^## CV (\d+):[^\n]*\n[\s\S]*?```text\n([\s\S]*?)```/gm)].map((match) => [
    Number(match[1]),
    match[2]!
  ])
);
const cv = (number: number): string => CVS.get(number)!;

// CV 11 as the column-by-column reader returns it: main column, then sidebar
const CV11_COLUMNS = `MEI LIN
Data Analyst

EXPERIENCE
Data Analyst
Riverside Energy
Mar 2022 - Present
- Built Power BI dashboards used by
40 managers across 3 regions
Junior Data Analyst
Clearpath Insurance
Aug 2020 - Feb 2022
- Cleaned and validated claims data
for 200k+ policies

CONTACT
SKILLS
SQL
EDUCATION
BSc Economics
University of Nottingham`;

describe('detectEmployers on the test pack', () => {
  it.each([
    [1, ['Bakehouse & Co', 'Hearts Charity Shop']],
    [2, ['Northwind Digital', 'University of Manchester', 'Loop Homewares']],
    [3, ['Sparkline Electrical Ltd', 'Hillside Builders']],
    [4, ['Oakview Care Home', 'Sunny Days Nursery']],
    [5, ['Pixelworks Studio', 'The Lanes Bistro']],
    [6, ['Brightwell Logistics Ltd', 'Kinsley Property Group']],
    [7, ['Ysgol Glanyrafon Primary School', 'St Fagans Primary School']],
    [8, ['Kingsmere Hospital NHS Trust']],
    [10, ['Caledon Construction Ltd', 'Thornbank Homes']],
    [12, ['Connectline Telecom Contact Centre', 'Ulster Northern Bank']],
    [13, ['The Shore Kitchen', 'Grassmarket Grill', 'Hotel Abercorn']],
    [14, ['Arlo Retail Group', 'West Berkshire Borough Council']],
    [15, ['Ledgerly', 'Brightside Agency']],
    [16, ['Thamesford Manufacturing Ltd', 'Hartley & Co', 'Pennington Foods']],
    [18, ['Fold Studio']],
    [19, ['Tamar Ports Ltd', 'Royal Navy']]
  ])('CV %i: %j', (number, employers) => {
    expect(detectEmployers(cv(number)).employers).toEqual(employers);
  });

  it('reads CV 11 once its columns are in order', () => {
    expect(detectEmployers(CV11_COLUMNS).employers).toEqual([
      'Riverside Energy',
      'Clearpath Insurance'
    ]);
  });

  it('misses prose-only roles, as the option warns (CVs 9 and 17)', () => {
    expect(detectEmployers(cv(9)).employers).toEqual([]);
    expect(detectEmployers(cv(17)).employers).toEqual([]);
  });

  it('never takes a removed link marker as an employer (openspec cv-score)', () => {
    for (const number of [2, 5, 15, 18]) {
      const stripped = stripContactDetails(cv(number));
      expect(stripped).toContain('[Link]');
      expect(detectEmployers(stripped).employers).not.toContain('[Link]');
      expect(detectEmployers(stripped).employers).toEqual(detectEmployers(cv(number)).employers);
    }
    expect(detectEmployers('Developer\n[Link] | Jan 2020 - Present').employers).toEqual([]);
  });

  it('never takes self-employment, a career break or education as an employer', () => {
    const all = [12, 15, 18, 2].flatMap((number) => detectEmployers(cv(number)).employers);
    expect(all).not.toContain('Self-employed');
    expect(all).not.toContain('Career break');
    expect(all).not.toContain('Bath Spa University');
  });
});

describe('section headings', () => {
  // role titles and bullets that share a word with a non-experience heading (projects, training,
  // learning, tools, summary) must not end the Experience section
  const CV = [
    'Experience',
    'Project Manager',
    'Riverside Housing Trust',
    '2019 - present',
    '- Staff training',
    '- Built internal admin tools',
    '- Wrote the summary.',
    'Learning Support Assistant',
    'Oakview Primary School',
    '2016 - 2019',
    'Training Coordinator',
    'Northwind Digital',
    '2014 - 2016',
    '',
    'Skills',
    'Riverside Housing Trust volunteer days'
  ].join('\n');

  it('keeps reading Experience past roles and bullets that look like other headings', () => {
    expect(detectEmployers(CV).employers).toEqual([
      'Riverside Housing Trust',
      'Oakview Primary School',
      'Northwind Digital'
    ]);
  });

  it('still ends Experience at a real heading', () => {
    const text = [
      'Experience',
      'Marketing Analyst, Northwind Digital',
      '2019 - 2021',
      'Education',
      'Support Assistant, Riverside Housing Trust',
      '2016 - 2019'
    ];
    expect(detectEmployers(text.join('\n')).employers).toEqual(['Northwind Digital']);
  });
});

describe('brackets inside an employer name', () => {
  it('finds the whole name and replaces it with or without the bracketed part', () => {
    const text = [
      'Experience',
      'Analyst, Acme (UK) Ltd, 2020 - 2023',
      'Finance Director - Thamesford Manufacturing Ltd (turnover £45m) - 2018 to 2020',
      'Joined Acme (UK) Ltd from Acme Ltd.'
    ].join('\n');
    expect(detectEmployers(text).employers).toEqual(['Acme Ltd', 'Thamesford Manufacturing Ltd']);
    expect(applyEmployerChoice(text, 'remove_for_me').anonymisedText).toBe(
      [
        'Experience',
        'Analyst, Employer 1, 2020 - 2023',
        'Finance Director - Employer 2 (turnover £45m) - 2018 to 2020',
        'Joined Employer 1 from Employer 1.'
      ].join('\n')
    );
  });
});

describe('Role / Employer / Date on three lines', () => {
  it.each([
    ['Acme Ltd', 'Mar 2022 - Present, London'],
    ['Acme (UK) Ltd', 'Mar 2022 - Present'],
    ['Acme (UK) Ltd', 'Mar 2022 - Present, London']
  ])('finds %s above "%s"', (employer, date) => {
    const text = `Experience\nProject Manager\n${employer}\n${date}`;
    expect(detectEmployers(text).employers).toEqual(['Acme Ltd']);
  });
});

describe('"Role at Employer" lines', () => {
  it('reads one with a date on it or on the next line', () => {
    const text = [
      'Experience',
      'Analyst at Acme Bank, 2020 - 2023',
      'Junior Analyst at Riverside Housing Trust',
      '2018 - 2020'
    ].join('\n');
    expect(detectEmployers(text).employers).toEqual(['Acme Bank', 'Riverside Housing Trust']);
  });

  it('does not read a bullet or an undated line as one', () => {
    const text = [
      'Experience',
      'Analyst, Acme Bank, 2020 - 2023',
      '- Mentored junior staff at Regional Hub, 2021',
      '• Senior stakeholder at Northwind Digital',
      'Worked closely with the manager at Head Office'
    ].join('\n');
    expect(detectEmployers(text).employers).toEqual(['Acme Bank']);
  });
});

describe('page breaks', () => {
  const PAGED = [
    'Experience',
    'Senior Care Assistant - Oakview Care Home - 2023 to date',
    'Led a team of four.',
    CV_PAGE_BREAK,
    'Care Assistant - 2021 to 2023',
    'Personal care for 22 residents.',
    'Kitchen Assistant - Sunny Days Nursery - 2018 to 2020'
  ].join('\n');

  it('carries the employer to a role heading straight after a page break', () => {
    expect(detectEmployers(PAGED)).toEqual({
      employers: ['Oakview Care Home', 'Sunny Days Nursery'],
      carried: [{ line: 4, employer: 'Oakview Care Home' }],
      aliases: {}
    });
  });

  it('writes the carried employer, as its placeholder, onto that line', () => {
    const { anonymisedText, employerMap } = applyEmployerChoice(PAGED, 'remove_for_me');
    expect(anonymisedText).toContain('Care Assistant - 2021 to 2023 — Employer 1');
    expect(anonymisedText).not.toContain(CV_PAGE_BREAK);
    expect(employerMap).toEqual({
      'Employer 1': 'Oakview Care Home',
      'Employer 2': 'Sunny Days Nursery'
    });
  });

  it('does not carry when the role after the break names its own employer', () => {
    const text = `Experience\nChef, Grill One, 2019 - 2020\n${CV_PAGE_BREAK}\nCook, Grill Two, 2017 - 2019`;
    expect(detectEmployers(text).carried).toEqual([]);
  });

  it('does not carry when the role after the break names an employer already found', () => {
    const text = [
      'Experience',
      'HR Advisor, Northwind Bank, 2023 - present',
      CV_PAGE_BREAK,
      'HR Assistant at Northwind Bank, 2020 - 2023'
    ].join('\n');
    expect(detectEmployers(text)).toEqual({
      employers: ['Northwind Bank'],
      carried: [],
      aliases: {}
    });
    expect(applyEmployerChoice(text, 'remove_for_me').anonymisedText).toBe(
      'Experience\nHR Advisor, Employer 1, 2023 - present\n\nHR Assistant at Employer 1, 2020 - 2023'
    );
  });

  it('does not carry into a new section that starts the next page', () => {
    const text = [
      'Experience',
      'Care Assistant - Oakview Care Home - 2021 to date',
      CV_PAGE_BREAK,
      'Volunteering',
      'Volunteer Coordinator - 2019 to 2021'
    ].join('\n');
    expect(detectEmployers(text).carried).toEqual([]);
  });

  it('does not carry past lines from another section at the top of the next page', () => {
    const text = [
      'Work history',
      'Care Assistant - Oakview Care Home - 2021 to date',
      CV_PAGE_BREAK,
      'Skills',
      'First aid',
      'Volunteering',
      'Volunteer Coordinator - 2019 to 2021'
    ].join('\n');
    expect(detectEmployers(text).carried).toEqual([]);
  });
});

describe('applyEmployerChoice', () => {
  it('gives promotions at one employer one placeholder, and round-trips (CV 16)', () => {
    const { anonymisedText, employerMap } = applyEmployerChoice(cv(16), 'remove_for_me');
    expect(anonymisedText).toContain('Finance Director - Employer 1 (turnover £45m)');
    expect(anonymisedText).toContain('Financial Controller - Employer 1 - 2012 to 2018');
    expect(anonymisedText).toContain('roles at Employer 2 and Employer 3');
    expect(employerMap['Employer 1']).toBe('Thamesford Manufacturing Ltd');
    expect(restoreEmployerPlaceholders(anonymisedText, employerMap)).toBe(cv(16));
  });

  it('replaces every mention, in any case, including inside a hyphenated word (CV 19)', () => {
    const { anonymisedText } = applyEmployerChoice(cv(19), 'remove_for_me');
    expect(anonymisedText).toContain('Logistics Coordinator | Ex-Employer 2');
    expect(anonymisedText).not.toMatch(/royal navy/i);
  });

  it('keeps employers as written and drops page breaks', () => {
    expect(applyEmployerChoice(`Chef, Grill One, 2019\n${CV_PAGE_BREAK}\nMore`, 'keep')).toEqual({
      anonymisedText: 'Chef, Grill One, 2019\n\nMore',
      employerMap: {}
    });
  });

  it("uses the user's own edit for remove_myself, falling back to the text", () => {
    expect(
      applyEmployerChoice('Chef, Grill One', 'remove_myself', { editedText: 'Chef, a grill' })
    ).toEqual({
      anonymisedText: 'Chef, a grill',
      employerMap: {}
    });
    expect(applyEmployerChoice('Chef, Grill One', 'remove_myself').anonymisedText).toBe(
      'Chef, Grill One'
    );
  });

  it('returns an empty map when nothing is found', () => {
    expect(applyEmployerChoice(cv(17), 'remove_for_me').employerMap).toEqual({});
  });
});

describe('sub-headings inside a role', () => {
  const CV = [
    'Career Summary',
    'Feb 2017 – Present Hartfield Mills, London, UK',
    'Senior Data Analyst',
    'Outline',
    'Analytics for a firm that grew from 1000 to 2000 staff.',
    'Key Responsibilities',
    '• Outline business strategies for the board.',
    'Key Achievements',
    '• Built 200 dashboards.',
    CV_PAGE_BREAK,
    'Key Achievements',
    '• Cut reporting time by 30%.',
    'May 2016 - Jan 2018   Alarmwise, Nottingham',
    'Assistant Data Analyst',
    'Outline',
    'Sales reporting for a small team.',
    '',
    'Education',
    'BSc Statistics | University of Leeds | 2013 - 2016'
  ].join('\n');

  it('never takes one as an employer, and reads the role after it on a new page', () => {
    expect(detectEmployers(CV).employers).toEqual(['Hartfield Mills', 'Alarmwise']);
  });

  it('leaves the verb "Outline" in a bullet as written', () => {
    const { anonymisedText } = applyEmployerChoice(CV, 'remove_for_me');
    expect(anonymisedText).toContain('• Outline business strategies for the board.');
    expect(anonymisedText).toContain('Feb 2017 – Present Employer 1, London, UK');
  });

  it('still ends Experience at a plain Achievements section', () => {
    const text = [
      'Experience',
      'Marketing Analyst, Northwind Digital, 2019 - 2021',
      'Achievements',
      'Shortlisted, Grassmarket Awards, 2020'
    ].join('\n');
    expect(detectEmployers(text).employers).toEqual(['Northwind Digital']);
  });
});

describe('dates first, then the employer', () => {
  it.each([
    ['May 2016 - Jan 2018   Alarmwise, Nottingham', 'Alarmwise'],
    ['Feb 2017 – Present Hartfield Mills, London, UK', 'Hartfield Mills'],
    ['Feb 2020 - Onwards Hartfield Mills, London', 'Hartfield Mills'],
    ['Jan 2018 - Present   Jones Security Solutions, Nottingham', 'Jones Security Solutions']
  ])('finds the employer in "%s", not the town', (line, employer) => {
    const text = `Experience\n${line}\nSales Administrator\nOutline`;
    expect(detectEmployers(text).employers).toEqual([employer]);
  });

  it('does not take a bullet with a role word in it as the title line', () => {
    const text = 'Experience\n2019 - 2021   Completed Migration\n- Senior Developer mentoring';
    expect(detectEmployers(text).employers).toEqual([]);
  });

  it('does not take a role after the dates as an employer', () => {
    const text = 'Experience\n2019 - 2021 | Marketing Intern\nCampaign reporting.';
    expect(detectEmployers(text).employers).toEqual([]);
  });
});

describe('Role / Outline / a paragraph with a year in it', () => {
  it('records nothing, because the third line does not start with dates', () => {
    const text = [
      'Experience',
      'Senior Data Analyst',
      'Outline',
      'Analytics for a firm that grew from 1000 to 2000 staff.'
    ].join('\n');
    expect(detectEmployers(text).employers).toEqual([]);
  });
});

describe('an employer heading above dated role lines', () => {
  const CV = [
    'EXPERIENCE',
    'Northwind Systems, Leeds',
    '',
    'Lead Developer - NOV 2024 - PRESENT',
    'Led the move to Northwind Systems’ new platform.',
    '',
    'Front End Lead - SEPT 2023 - NOV 2024',
    'Ran the front end team.'
  ].join('\n');

  it('takes the name and drops the town', () => {
    const { anonymisedText, employerMap } = applyEmployerChoice(CV, 'remove_for_me');
    expect(employerMap).toEqual({ 'Employer 1': 'Northwind Systems' });
    expect(anonymisedText).toContain('Employer 1, Leeds');
    expect(anonymisedText).toContain('Led the move to Employer 1’ new platform.');
  });

  it('does not take a prose line or a bullet above a role line', () => {
    const text = [
      'Experience',
      'Grew the team from three to seven',
      'Lead Developer - NOV 2024 - PRESENT',
      '- Northwind Systems rollout',
      'Front End Lead - SEPT 2023 - NOV 2024',
      'Kept the build green.',
      'Developer - 2021 - 2023'
    ].join('\n');
    expect(detectEmployers(text).employers).toEqual([]);
  });

  it('does not take a line above a paragraph that mentions a role and a year', () => {
    const text = [
      'Milton Keynes MK9',
      '',
      'I started as a Warehouse Operative in January 2022 and was promoted in 2024.'
    ].join('\n');
    expect(detectEmployers(text).employers).toEqual([]);
  });
});

describe('one employer named two ways', () => {
  const CV = [
    'Experience',
    'Brightpath / Bluefin Analytics, Leeds',
    'Lead Developer - NOV 2024 - PRESENT',
    "- Led the rebrand from 'BrightPath' to 'Bluefin Analytics'."
  ].join('\n');

  it('records the heading as the employer and each name as an alias', () => {
    expect(detectEmployers(CV)).toEqual({
      employers: ['Brightpath / Bluefin Analytics'],
      carried: [],
      aliases: {
        Brightpath: 'Brightpath / Bluefin Analytics',
        'Bluefin Analytics': 'Brightpath / Bluefin Analytics'
      }
    });
  });

  it('gives the heading and both names one placeholder, and restores the heading', () => {
    const { anonymisedText, employerMap } = applyEmployerChoice(CV, 'remove_for_me');
    expect(employerMap).toEqual({ 'Employer 1': 'Brightpath / Bluefin Analytics' });
    expect(anonymisedText).toBe(
      [
        'Experience',
        'Employer 1, Leeds',
        'Lead Developer - NOV 2024 - PRESENT',
        "- Led the rebrand from 'Employer 1' to 'Employer 1'."
      ].join('\n')
    );
    expect(restoreEmployerPlaceholders(anonymisedText, employerMap)).toContain(
      'Brightpath / Bluefin Analytics, Leeds'
    );
  });

  it('records the aliases once when the heading comes back in another case', () => {
    const text = [
      CV,
      'BRIGHTPATH / BLUEFIN ANALYTICS, Leeds',
      'Developer - JAN 2020 - NOV 2024'
    ].join('\n');
    expect(Object.keys(detectEmployers(text).aliases)).toEqual(['Brightpath', 'Bluefin Analytics']);
  });

  it('leaves a name that is also an employer on its own with its own placeholder', () => {
    const text = [
      'Experience',
      'Brightpath / Bluefin Analytics, Leeds',
      'Lead Developer - NOV 2024 - PRESENT',
      'Developer, Brightpath, 2020 - 2024',
      "- Led the rebrand from 'BrightPath' to 'Bluefin Analytics'."
    ].join('\n');
    const { anonymisedText, employerMap } = applyEmployerChoice(text, 'remove_for_me');
    expect(employerMap).toEqual({
      'Employer 1': 'Brightpath / Bluefin Analytics',
      'Employer 2': 'Brightpath'
    });
    expect(anonymisedText).toContain('Developer, Employer 2, 2020 - 2024');
    expect(anonymisedText).toContain("from 'Employer 2' to 'Employer 1'");
  });
});

describe('a sidebar read between two pages of roles', () => {
  // a two-column PDF as the reader returns it: page 1's main column, its sidebar, then page 2
  const CV = [
    'EXPERIENCE',
    'Northwind Systems, Leeds',
    'Lead Developer - NOV 2024 - PRESENT',
    'Led the platform team.',
    '',
    'KEY SKILLS',
    'Leadership:',
    'Vue, TypeScript.',
    CV_PAGE_BREAK,
    'Front End Developer - NOV 2021 - SEPT 2023',
    'Built the component library.',
    '',
    'Kestrel Ltd, York',
    'Web Developer - MAY 2019 - NOV 2021',
    '',
    'EDUCATION',
    'BEng - SEPT 2011 - JUNE 2015'
  ].join('\n');

  it('goes back to Experience when the next page opens with a role line, and carries', () => {
    expect(detectEmployers(CV)).toEqual({
      employers: ['Northwind Systems', 'Kestrel Ltd'],
      carried: [{ line: 9, employer: 'Northwind Systems' }],
      aliases: {}
    });
  });

  it('stays out of Experience when the CV never had one', () => {
    const text = [
      'Profile',
      'Developer.',
      'Skills',
      'Vue.',
      CV_PAGE_BREAK,
      'Front End Developer - NOV 2021 - SEPT 2023',
      'Kestrel Ltd, York',
      'Web Developer - MAY 2019 - NOV 2021'
    ].join('\n');
    expect(detectEmployers(text).employers).toEqual([]);
  });
});
