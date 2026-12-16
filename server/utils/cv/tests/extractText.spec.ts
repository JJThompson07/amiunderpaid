// cspell:ignore Thamesford
import { describe, expect, it, vi } from 'vitest';
import { Document, Packer, Paragraph } from 'docx';
import { PDFDocument, StandardFonts } from 'pdf-lib';
import { CV_PAGE_BREAK } from '../../../../shared/utils/cvUpload';

vi.stubGlobal(
  'createError',
  (input: { statusCode: number; statusMessage: string; data?: unknown }) =>
    Object.assign(new Error(input.statusMessage), input)
);

const { readCvFile } = await import('../extractText');

// Real files built in memory from the test pack's fake CVs (docs/user-login-feature/
// cv-model-test-pack.md), run through the real mammoth and pdfjs-dist. Nothing is committed.

const CV16 = [
  'Elizabeth Ward ACA',
  'Finance Director',
  'Reading RG4 - liz.ward.fd@email.com - 07700 900778',
  'Experience',
  'Finance Director - Thamesford Manufacturing Ltd (turnover £45m) - 2018 to present',
  '- Led refinancing of a £8m debt facility',
  'Financial Controller - Thamesford Manufacturing Ltd - 2012 to 2018'
];

const docx = async (paragraphs: string[]): Promise<Buffer> =>
  Packer.toBuffer(
    new Document({
      sections: [{ children: paragraphs.map((text) => new Paragraph(text)) }]
    })
  );

type Placed = { text: string; x: number; row: number };
const pdf = async (pages: Placed[][]): Promise<Buffer> => {
  const document = await PDFDocument.create();
  const font = await document.embedFont(StandardFonts.Helvetica);
  for (const placed of pages) {
    const page = document.addPage([595, 842]);
    for (const { text, x, row } of placed) {
      page.drawText(text, { x, y: 780 - row * 14, size: 10, font });
    }
  }
  return Buffer.from(await document.save());
};

const column = (lines: string[], x: number): Placed[] =>
  lines.map((text, row) => ({ text, x, row }));

const reasonOf = async (promise: Promise<unknown>): Promise<unknown> =>
  promise.then(
    () => 'no error',
    (error: { data?: { reason?: string } }) => error.data?.reason
  );

describe('readCvFile on real files', () => {
  it('reads a Word CV (CV 16) and reports no page count', async () => {
    const result = await readCvFile(await docx(CV16));
    expect(result.kind).toBe('docx');
    expect(result.pageCount).toBeNull();
    expect(result.text.split('\n')).toContain('Elizabeth Ward ACA');
    expect(result.text).not.toMatch(/\n{3,}/);
  });

  it('reads a two-column PDF (CV 11) column by column', async () => {
    const main = [
      'MEI LIN',
      'Data Analyst',
      'EXPERIENCE',
      'Data Analyst',
      'Riverside Energy',
      'Mar 2022 - Present',
      '- Built Power BI dashboards used by',
      '40 managers across 3 regions',
      '- Automated weekly reporting in',
      'Python, saving 6 hours a week'
    ];
    const sidebar = ['CONTACT', 'SKILLS', 'SQL', 'Python (pandas)', 'Power BI', 'Tableau', 'Excel'];
    const result = await readCvFile(await pdf([[...column(main, 40), ...column(sidebar, 380)]]));
    expect(result.kind).toBe('pdf');
    expect(result.pageCount).toBe(1);
    const lines = result.text.split('\n');
    expect(lines[0]).toBe('MEI LIN');
    expect(lines[lines.indexOf('- Built Power BI dashboards used by') + 1]).toBe(
      '40 managers across 3 regions'
    );
    expect(lines.indexOf('Tableau')).toBeGreaterThan(
      lines.indexOf('Python, saving 6 hours a week')
    );
  });

  it('marks the page break in a two-page PDF', async () => {
    const result = await readCvFile(
      await pdf([column(CV16.slice(0, 5), 40), column(CV16.slice(5), 40)])
    );
    expect(result.pageCount).toBe(2);
    expect(result.text).toContain(`\n${CV_PAGE_BREAK}\n`);
    expect(result.text.split(CV_PAGE_BREAK)[1]).toContain('Financial Controller');
  });

  it('zeroes the uploaded bytes afterwards, whether it succeeds or fails', async () => {
    const good = await docx(CV16);
    await readCvFile(good);
    expect(good.every((byte) => byte === 0)).toBe(true);
    const bad = Buffer.from('not a CV at all, just some text');
    await reasonOf(readCvFile(bad));
    expect(bad.every((byte) => byte === 0)).toBe(true);
  });

  it('refuses a PDF over 10 pages', async () => {
    const pages = Array.from({ length: 11 }, () => column(CV16, 40));
    expect(await reasonOf(readCvFile(await pdf(pages)))).toBe('too-many-pages');
  });

  it('refuses a PDF with no text, like a scan', async () => {
    expect(await reasonOf(readCvFile(await pdf([[]])))).toBe('no-extractable-text');
  });

  it('refuses a PDF it cannot parse', async () => {
    const broken = Buffer.from('%PDF-1.7\nthis is not really a PDF document at all\n%%EOF');
    expect(await reasonOf(readCvFile(broken))).toBe('corrupt-file');
  });

  it('refuses more than 150,000 characters of text', async () => {
    // varied text: a run of one letter compresses past 100:1 and the zip check refuses it first
    const long = Array.from({ length: 3200 }, (_, index) =>
      `Line ${index} ${(index * 7919).toString(36)} ${(index * 104729).toString(16)}`.padEnd(
        50,
        '.'
      )
    );
    expect(await reasonOf(readCvFile(await docx(long)))).toBe('text-too-long');
  });

  it('refuses a Word file whose compressed document is damaged, though its zip index is fine', async () => {
    const buffer = await docx(CV16);
    // find word/document.xml's local header (30 fixed bytes, then the name and the extra field)
    const LOCAL_HEADER = Buffer.from([0x50, 0x4b, 0x03, 0x04]);
    const name = Buffer.from('word/document.xml');
    let offset = buffer.indexOf(LOCAL_HEADER);
    while (!buffer.subarray(offset + 30, offset + 30 + name.length).equals(name)) {
      offset = buffer.indexOf(LOCAL_HEADER, offset + 4);
    }
    const dataStart =
      offset + 30 + buffer.readUInt16LE(offset + 26) + buffer.readUInt16LE(offset + 28);
    buffer.fill(0xff, dataStart, dataStart + 40);
    await expect(readCvFile(buffer)).rejects.toMatchObject({
      statusCode: 400,
      data: { reason: 'corrupt-file' }
    });
  });

  it('refuses a file that is neither a PDF nor a Word file before parsing', async () => {
    expect(await reasonOf(readCvFile(Buffer.from('{\\rtf1 hello}')))).toBe('unsupported-file-type');
  });
});
