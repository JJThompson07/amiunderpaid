/**
 * Reading order for one PDF page from its positioned text (openspec cv-upload, design Layer 3 and
 * D4). A two-column or sidebar CV is read column by column instead of row by row, so a sidebar's
 * "Power BI" never lands mid-sentence in the main column (test pack CV 11 and CV 18). Pure: it
 * takes plain positioned items, so it is tested without decoding a PDF.
 */

/** One piece of text and where it sits, in PDF units with `y` measured from the page bottom. */
export type PositionedText = {
  str: string;
  x: number;
  y: number;
  width: number;
  height: number;
};

type Item = PositionedText & { top: number; right: number };
type Line = { top: number; items: Item[] };

// The gutter is searched for in the middle of the page only, and must be at least this wide.
const GUTTER_SEARCH_FROM = 0.2;
const GUTTER_SEARCH_TO = 0.8;
const GUTTER_MIN_WIDTH = 0.03;
const MAX_PDF_PAGE_POINTS = 14_400;
// Each column needs a few lines, and the smaller one a real share of the text: right-aligned
// dates on a single-column CV leave a gap in the middle but hold almost no text.
const COLUMN_MIN_LINES = 3;
const COLUMN_MIN_TEXT_SHARE = 0.1;
// A full-width header (the name banner) may cross the gutter, if it sits in the top quarter.
const HEADER_MAX_DEPTH = 0.25;
const HEADER_MAX_LINES = 6;

const median = (values: number[]): number => {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)] ?? 0;
};

const groupLines = (items: Item[], tolerance: number): Line[] => {
  const lines: Line[] = [];
  for (const item of [...items].sort((a, b) => a.top - b.top || a.x - b.x)) {
    const line = lines[lines.length - 1];
    if (line && Math.abs(item.top - line.top) <= tolerance) {
      line.items.push(item);
    } else {
      lines.push({ top: item.top, items: [item] });
    }
  }
  for (const line of lines) {
    line.items.sort((a, b) => a.x - b.x);
  }
  return lines;
};

/**
 * Join one line's pieces: a small gap becomes a space, a wide one becomes three spaces, so a
 * heading set far to the right on the name line (`MEI LIN    CONTACT`) stays visibly apart.
 */
const lineText = (line: Line, fontSize: number): string => {
  let text = '';
  let previous: Item | null = null;
  for (const item of line.items) {
    if (previous) {
      const gap = item.x - previous.right;
      if (gap > fontSize * 2) {
        text = `${text.trimEnd()}   `;
      } else if (gap > fontSize * 0.15 && !/\s$/.test(text) && !/^\s/.test(item.str)) {
        text += ' ';
      }
    }
    text += item.str;
    previous = item;
  }
  return text.trim();
};

const linesText = (lines: Line[], fontSize: number): string[] => {
  const out: string[] = [];
  let previousTop: number | null = null;
  for (const line of lines) {
    if (previousTop !== null && line.top - previousTop > fontSize * 1.8) {
      out.push('');
    }
    out.push(lineText(line, fontSize));
    previousTop = line.top;
  }
  return out;
};

/** The widest empty vertical band in the middle of the page, or null. */
const findGutter = (lines: Line[], pageWidth: number): { from: number; to: number } | null => {
  // a malformed page box (zero, negative, NaN or beyond the PDF spec's 14,400-point maximum) has
  // no middle worth searching, and a huge one would size the array below
  if (!(pageWidth > 0) || pageWidth > MAX_PDF_PAGE_POINTS) {
    return null;
  }
  const from = Math.floor(pageWidth * GUTTER_SEARCH_FROM);
  const to = Math.ceil(pageWidth * GUTTER_SEARCH_TO);
  const covered = new Array<boolean>(to - from + 1).fill(false);
  for (const item of lines.flatMap((line) => line.items)) {
    const start = Math.max(from, Math.floor(item.x));
    const end = Math.min(to, Math.ceil(item.right));
    for (let x = start; x <= end; x++) {
      covered[x - from] = true;
    }
  }
  let best: { from: number; to: number } | null = null;
  let runStart: number | null = null;
  for (let index = 0; index <= covered.length; index++) {
    if (index < covered.length && !covered[index]) {
      runStart ??= index;
      continue;
    }
    if (runStart !== null) {
      const run = { from: from + runStart, to: from + index - 1 };
      if (!best || run.to - run.from > best.to - best.from) {
        best = run;
      }
      runStart = null;
    }
  }
  return best && best.to - best.from >= pageWidth * GUTTER_MIN_WIDTH ? best : null;
};

const textLength = (lines: Line[]): number =>
  lines.reduce((sum, line) => sum + line.items.reduce((s, item) => s + item.str.length, 0), 0);

/** Split body lines at the gutter when both sides look like real columns. */
const splitColumns = (
  body: Line[],
  pageWidth: number,
  tolerance: number
): { left: Line[]; right: Line[] } | null => {
  const gutter = findGutter(body, pageWidth);
  if (!gutter) {
    return null;
  }
  const items = body.flatMap((line) => line.items);
  const left = groupLines(
    items.filter((item) => item.right <= gutter.from),
    tolerance
  );
  const right = groupLines(
    items.filter((item) => item.x >= gutter.to),
    tolerance
  );
  const smaller = Math.min(textLength(left), textLength(right));
  if (
    left.length < COLUMN_MIN_LINES ||
    right.length < COLUMN_MIN_LINES ||
    smaller < (textLength(left) + textLength(right)) * COLUMN_MIN_TEXT_SHARE
  ) {
    return null;
  }
  return { left, right };
};

/**
 * One page's text in reading order. Lines are grouped by height on the page; when a vertical
 * gutter splits the body into two real columns, the left column is read top to bottom, then the
 * right. Header lines above the columns that cross the gutter stay at the top.
 */
export const extractPdfPageLines = (
  input: PositionedText[],
  pageWidth: number,
  pageHeight: number
): string => {
  // pdfjs emits whitespace-only items that can span the gutter (pre-flight 1.2)
  const items: Item[] = input
    .filter((item) => item.str.trim() !== '')
    .map((item) => ({
      ...item,
      height: Math.abs(item.height) || 10,
      top: pageHeight - item.y,
      right: item.x + item.width
    }));
  if (items.length === 0) {
    return '';
  }
  const fontSize = median(items.map((item) => item.height));
  const tolerance = fontSize * 0.5;
  const lines = groupLines(items, tolerance);

  for (let header = 0; header <= HEADER_MAX_LINES && header < lines.length; header++) {
    if (header > 0 && lines[header - 1]!.top > pageHeight * HEADER_MAX_DEPTH) {
      break;
    }
    const columns = splitColumns(lines.slice(header), pageWidth, tolerance);
    if (columns) {
      return [
        ...linesText(lines.slice(0, header), fontSize),
        ...(header > 0 ? [''] : []),
        ...linesText(columns.left, fontSize),
        '',
        ...linesText(columns.right, fontSize)
      ].join('\n');
    }
  }
  return linesText(lines, fontSize).join('\n');
};
