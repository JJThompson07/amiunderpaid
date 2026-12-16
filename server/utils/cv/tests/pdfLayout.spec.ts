// cspell:ignore Clearpath
import { describe, expect, it } from 'vitest';
import { extractPdfPageLines } from '../pdfLayout';
import type { PositionedText } from '../pdfLayout';

const PAGE_WIDTH = 595;
const PAGE_HEIGHT = 842;
const SIZE = 10;
const CHAR = 5; // a rough glyph width at 10pt

const item = (str: string, x: number, row: number): PositionedText => ({
  str,
  x,
  y: PAGE_HEIGHT - 60 - row * 14,
  width: str.length * CHAR,
  height: SIZE
});

// Test pack CV 11, as its two-column template lays it out: main column left, sidebar right.
const CV11_ROWS = `MEI LIN                                   CONTACT
Data Analyst                              mei.lin.data@email.com
                                          07700 900223
EXPERIENCE                                Nottingham NG7
Data Analyst                              SKILLS
Riverside Energy                          SQL
Mar 2022 - Present                        Python (pandas)
- Built Power BI dashboards used by       Power BI
40 managers across 3 regions              Tableau
- Automated weekly reporting in           Excel
Python, saving 6 hours a week             Stakeholder
- Present findings to directors           communication
monthly                                   EDUCATION
Junior Data Analyst                       BSc Economics
Clearpath Insurance                       University of Nottingham
Aug 2020 - Feb 2022                       2020, 2:1
- Cleaned and validated claims data       CERTIFICATIONS
for 200k+ policies                        Microsoft PL-300
                                          (Power BI Data Analyst)`.split('\n');

const twoColumns = (rows: string[], split = 42): PositionedText[] =>
  rows.flatMap((row, index) => {
    const left = row.slice(0, split).trim();
    const right = row.slice(split).trim();
    return [...(left ? [item(left, 40, index)] : []), ...(right ? [item(right, 360, index)] : [])];
  });

describe('extractPdfPageLines', () => {
  it('reads CV 11 column by column: the main column whole, then the sidebar', () => {
    const lines = extractPdfPageLines(twoColumns(CV11_ROWS), PAGE_WIDTH, PAGE_HEIGHT).split('\n');
    expect(lines[0]).toBe('MEI LIN');
    const automated = lines.indexOf('- Automated weekly reporting in');
    expect(lines[automated + 1]).toBe('Python, saving 6 hours a week');
    // no sidebar skill lands inside the main column
    const mainColumn = lines.slice(0, lines.indexOf('for 200k+ policies') + 1);
    expect(mainColumn).not.toContain('Power BI');
    expect(mainColumn).not.toContain('Tableau');
    expect(lines.indexOf('CONTACT')).toBeGreaterThan(lines.indexOf('for 200k+ policies'));
    expect(lines[lines.indexOf('Stakeholder') + 1]).toBe('communication');
  });

  it('reads a page with a malformed box line by line instead of throwing', () => {
    for (const width of [0, -PAGE_WIDTH, Number.NaN, 1e10, Number.POSITIVE_INFINITY]) {
      const text = extractPdfPageLines(twoColumns(CV11_ROWS), width, PAGE_HEIGHT);
      expect(text.split('\n')[0]).toMatch(/^MEI LIN\s+CONTACT$/);
    }
  });

  it('keeps a full-width banner above the columns (CV 18 in a two-column template)', () => {
    const banner = { ...item('Ellie Morgan — Graphic Designer', 40, 0), width: 400 };
    const body = twoColumns(
      [
        'WORK                                      TOOLS & SKILLS',
        'Freelance Graphic Designer                Adobe Illustrator',
        "Spring '21 to now                         InDesign",
        'Junior Designer, Fold Studio              Photoshop',
        'Summer 2019 to Winter 2020                Figma'
      ],
      42
    ).map((piece) => ({ ...piece, y: piece.y - 28 }));
    const lines = extractPdfPageLines([banner, ...body], PAGE_WIDTH, PAGE_HEIGHT).split('\n');
    expect(lines[0]).toBe('Ellie Morgan — Graphic Designer');
    expect(lines.indexOf('Figma')).toBeGreaterThan(lines.indexOf('Summer 2019 to Winter 2020'));
  });

  it('keeps right-aligned dates on their role line when full-width bullets cross the middle', () => {
    const items = [
      item('Senior Care Assistant', 40, 0),
      item('2019 - Present', 480, 0),
      {
        ...item('- Led a team of six carers across day and night shifts on a busy unit', 40, 1),
        width: 500
      },
      item('Care Assistant', 40, 2),
      item('2016 - 2019', 495, 2),
      {
        ...item('- Supported residents with personal care, meals and daily activities', 40, 3),
        width: 500
      },
      item('Kitchen Porter', 40, 4),
      item('2014 - 2016', 495, 4)
    ];
    const lines = extractPdfPageLines(items, PAGE_WIDTH, PAGE_HEIGHT).split('\n');
    expect(lines[0]).toBe('Senior Care Assistant   2019 - Present');
    expect(lines[2]).toBe('Care Assistant   2016 - 2019');
  });

  it('does not split a single-column CV whose only right-hand text is short dates', () => {
    const items = [0, 2, 4, 6].flatMap((row) => [
      item('Warehouse Operative at a large regional distribution centre', 40, row),
      item('- Picked and packed orders to a 99.8% accuracy rate', 40, row + 1),
      item(`20${10 + row}`, 520, row)
    ]);
    const lines = extractPdfPageLines(items, PAGE_WIDTH, PAGE_HEIGHT).split('\n');
    expect(lines[0]).toBe('Warehouse Operative at a large regional distribution centre   2010');
  });

  it('joins pieces of one line with a space, and drops whitespace-only pieces', () => {
    const items = [
      item('Python', 40, 0),
      { ...item(' ', 70, 0), width: 300 },
      item('pandas', 72, 0),
      item('SQL,', 120, 1),
      item(' Excel', 140, 1)
    ];
    expect(extractPdfPageLines(items, PAGE_WIDTH, PAGE_HEIGHT)).toBe('Python pandas\nSQL, Excel');
  });

  it('puts a blank line at a large vertical gap and handles a missing height', () => {
    const items = [item('Profile', 40, 0), { ...item('Experience', 40, 4), height: 0 }];
    expect(extractPdfPageLines(items, PAGE_WIDTH, PAGE_HEIGHT)).toBe('Profile\n\nExperience');
  });

  it('returns nothing for a page with no text', () => {
    expect(extractPdfPageLines([item('   ', 40, 0)], PAGE_WIDTH, PAGE_HEIGHT)).toBe('');
  });

  it('does not treat lines deep in the page as a header to look past', () => {
    // the only crossing line is low on the page, with columns below it: the search for a header
    // stops at that line's depth rather than looking past it, so the page is read line by line
    const crossing = 'A full-width line far down the page that crosses the middle';
    const items = [
      ...twoColumns(['Left one       Right one', 'Left two       Right two'], 15),
      { ...item(crossing, 40, 40), width: 500 },
      ...[41, 42, 43].flatMap((row) => [
        item(`Left ${row}`, 40, row),
        item(`Right ${row}`, 360, row)
      ])
    ];
    const lines = extractPdfPageLines(items, PAGE_WIDTH, PAGE_HEIGHT).split('\n');
    expect(lines).toEqual([
      'Left one   Right one',
      'Left two   Right two',
      '',
      crossing,
      'Left 41   Right 41',
      'Left 42   Right 42',
      'Left 43   Right 43'
    ]);
  });
});
