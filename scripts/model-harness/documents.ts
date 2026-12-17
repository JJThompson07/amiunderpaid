/**
 * Turns a test-pack CV into a real Word or PDF file, so it goes through 2a's extraction exactly
 * as an upload would. CVs 11 and 18 become two-column PDFs, as the pack asks, to test layout.
 */
import { Document, Packer, Paragraph } from 'docx';
import { PDFDocument, StandardFonts } from 'pdf-lib';
import type { PDFFont, PDFPage } from 'pdf-lib';

export type Columns = { main: string[]; side: string[] };

export const buildDocx = async (text: string): Promise<Buffer> =>
  Packer.toBuffer(
    new Document({
      sections: [{ children: text.split('\n').map((line) => new Paragraph(line)) }]
    })
  );

/**
 * Splits a CV written as two columns of plain text (CV 11) at the gap of three or more spaces
 * between them. A line indented past the gap belongs to the side column alone.
 */
export const splitColumns = (text: string): Columns => {
  const lines = text.split('\n');
  // where the side column starts: the earliest point any line resumes after its last wide gap.
  // With no gaps it's Infinity, so every line stays in the main column.
  const starts = lines.flatMap((line) => {
    const gaps = [...line.matchAll(/\s{3,}(?=\S)/g)];
    const last = gaps.at(-1);
    return last ? [last.index + last[0].length] : [];
  });
  const sideStart = Math.min(...starts);
  const main: string[] = [];
  const side: string[] = [];
  for (const line of lines) {
    const left = line.slice(0, sideStart).trim();
    const right = line.slice(sideStart).trim();
    if (left || !right) {
      main.push(left);
    }
    if (right) {
      side.push(right);
    }
  }
  return { main, side };
};

/** Moves the named sections (heading line to the next blank line) into a sidebar (CV 18). */
export const moveSectionsToSide = (text: string, headings: string[]): Columns => {
  const main: string[] = [];
  const side: string[] = [];
  let inSide = false;
  for (const line of text.split('\n')) {
    if (headings.includes(line.trim())) {
      inSide = true;
    } else if (!line.trim()) {
      inSide = false;
    }
    (inSide ? side : main).push(line);
  }
  return { main, side };
};

const PAGE = { width: 595, height: 842, margin: 40, size: 10, leading: 13 };
const MAIN = { x: PAGE.margin, width: 330 };
const SIDE = { x: 400, width: 155 };

const wrap = (line: string, font: PDFFont, width: number): string[] => {
  const out: string[] = [];
  let current = '';
  for (const word of line.split(' ')) {
    const next = current ? `${current} ${word}` : word;
    if (current && font.widthOfTextAtSize(next, PAGE.size) > width) {
      out.push(current);
      current = word;
    } else {
      current = next;
    }
  }
  out.push(current);
  return out;
};

const drawColumn = (
  pdf: PDFDocument,
  pages: PDFPage[],
  lines: string[],
  font: PDFFont,
  column: { x: number; width: number }
): void => {
  let page = 0;
  let y = PAGE.height - PAGE.margin;
  for (const line of lines.flatMap((text) => wrap(text, font, column.width))) {
    if (y < PAGE.margin) {
      page += 1;
      pages[page] ??= pdf.addPage([PAGE.width, PAGE.height]);
      y = PAGE.height - PAGE.margin;
    }
    if (line) {
      pages[page]!.drawText(line, { x: column.x, y, size: PAGE.size, font });
    }
    y -= PAGE.leading;
  }
};

const FULL = { x: PAGE.margin, width: PAGE.width - 2 * PAGE.margin };

/**
 * A one-column PDF with the page breaks where the original has them, e.g. a real CV typed out from
 * images. A page that overflows carries on onto the next.
 */
export const buildPdf = async (pages: string[][]): Promise<Buffer> => {
  const pdf = await PDFDocument.create();
  const font = await pdf.embedFont(StandardFonts.Helvetica);
  for (const lines of pages) {
    drawColumn(pdf, [pdf.addPage([PAGE.width, PAGE.height])], lines, font, FULL);
  }
  return Buffer.from(await pdf.save());
};

export const buildTwoColumnPdf = async ({ main, side }: Columns): Promise<Buffer> => {
  const pdf = await PDFDocument.create();
  const font = await pdf.embedFont(StandardFonts.Helvetica);
  const pages = [pdf.addPage([PAGE.width, PAGE.height])];
  drawColumn(pdf, pages, main, font, MAIN);
  drawColumn(pdf, pages, side, font, SIDE);
  return Buffer.from(await pdf.save());
};
