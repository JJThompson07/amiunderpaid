/**
 * Report PDFs (openspec report-framework, design 3): two A4 pages built on request and never
 * stored, drawn from the same layout model the "Download PDF" panel previews
 * (`shared/utils/reportPdfLayout.ts`). `pdf-lib` with its built-in Helvetica, so nothing is loaded
 * from disk at runtime (CODE_STANDARDS §10). Solid fills only: Bold uses each area's own colour.
 * One renderer per tool in `REPORT_PDF_RENDERERS`: the CV score's (5c) and Define Your Path's
 * (openspec paths-gaps-and-report), whose pages are the chosen path and top five, then the chosen
 * path's plan when they dived it (openspec paths-dive), then the paths they kept.
 */
import { PDFDocument, rgb, StandardFonts } from 'pdf-lib';
import type { PDFFont, PDFPage, RGB } from 'pdf-lib';
import { pathReportPdfLayout, reportPdfLayout } from '../../../shared/utils/reportPdfLayout';
import type {
  PathReportPdfLayout,
  PathReportPdfOptions,
  PdfAreaCard,
  PdfAreaTile,
  PdfCardsPage,
  PdfPathBlock,
  PdfPathKeptPage,
  PdfPathPlanPage,
  PdfPathSummaryPage,
  PdfPlanItem,
  PdfSummaryPage,
  ReportPdfLayout,
  ReportPdfOptions
} from '../../../shared/utils/reportPdfLayout';
import type { PathActionType } from '../../../shared/utils/pathDive';
import type { PathRatingLabel } from '../../../shared/utils/skills';
import type { Translate } from '../../../shared/utils/cvScoreMessages';
import type { ReportDetailResponse, ReportToolId } from '../../../shared/utils/reports';

const WIDTH = 595.28;
const HEIGHT = 841.89;
const MARGIN = 40;
const CONTENT = WIDTH - 2 * MARGIN;

const hex = (value: string): RGB => {
  const n = Number.parseInt(value.replace('#', ''), 16);
  return rgb(((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255);
};

const C = {
  white: hex('#ffffff'),
  ink: hex('#0f172a'),
  body: hex('#334155'),
  muted: hex('#64748b'),
  faint: hex('#94a3b8'),
  rule: hex('#e2e8f0'),
  track: hex('#e2e8f0'),
  primary50: hex('#f1fcfc'),
  primary100: hex('#cef9f6'),
  primary500: hex('#1cabb0'),
  primary600: hex('#14868d'),
  primary700: hex('#146b71'),
  positive50: hex('#f0fdf4'),
  positive700: hex('#177e3c'),
  warning50: hex('#fcf8ea'),
  warning500: hex('#d38e1f'),
  warning800: hex('#793f1a'),
  missedLight: hex('#f2da96'),
  // the plan's action types (openspec paths-dive design §4): violet, secondary, plum and slate
  violet50: hex('#f7f5fc'),
  violet700: hex('#564483'),
  secondary50: hex('#f3f7fc'),
  secondary700: hex('#245480'),
  plum50: hex('#fbf4f8'),
  plum700: hex('#753863'),
  slate100: hex('#f1f5f9'),
  slate700: hex('#334155')
};

/** Lucide's 24×24 icons as single paths (circles and rects written out), stroked. */
const ICON_PATHS: Record<PdfAreaTile['icon'], string> = {
  Trophy:
    'M10 14.66v1.626a2 2 0 0 1-.976 1.696A5 5 0 0 0 7 21.978 M14 14.66v1.626a2 2 0 0 0 .976 1.696A5 5 0 0 1 17 21.978 M18 9h1.5a1 1 0 0 0 0-5H18 M4 22h16 M6 9a6 6 0 0 0 12 0V3a1 1 0 0 0-1-1H7a1 1 0 0 0-1 1z M6 9H4.5a1 1 0 0 1 0-5H6',
  FileText:
    'M6 22a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h8a2.4 2.4 0 0 1 1.704.706l3.588 3.588A2.4 2.4 0 0 1 20 8v12a2 2 0 0 1-2 2z M14 2v5a1 1 0 0 0 1 1h5 M10 9H8 M16 13H8 M16 17H8',
  Sparkles:
    'M11.017 2.814a1 1 0 0 1 1.966 0l1.051 5.558a2 2 0 0 0 1.594 1.594l5.558 1.051a1 1 0 0 1 0 1.966l-5.558 1.051a2 2 0 0 0-1.594 1.594l-1.051 5.558a1 1 0 0 1-1.966 0l-1.051-5.558a2 2 0 0 0-1.594-1.594l-5.558-1.051a1 1 0 0 1 0-1.966l5.558-1.051a2 2 0 0 0 1.594-1.594z M20 2v4 M22 4h-4 M2 20a2 2 0 1 0 4 0a2 2 0 1 0-4 0',
  Calendar:
    'M8 2v4 M16 2v4 M5 4h14a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2z M3 10h18',
  Eye: 'M2.062 12.348a1 1 0 0 1 0-.696 10.75 10.75 0 0 1 19.876 0 1 1 0 0 1 0 .696 10.75 10.75 0 0 1-19.876 0 M9 12a3 3 0 1 0 6 0a3 3 0 1 0-6 0'
};

const CHECK_PATH = 'M1 4.5 L3.6 7 L8.5 1.5';

/** Typography the built-in fonts can't encode, mapped to what they can. */
const WINANSI_SUBSTITUTES: Record<string, string> = {
  '\u2212': '-',
  '\u2013': '-',
  '\u2014': '-',
  '\u2018': "'",
  '\u2019': "'",
  '\u201C': '"',
  '\u201D': '"',
  '\u2026': '...',
  '\u00A0': ' ',
  '\u2714': '',
  '\u2713': ''
};

/**
 * Text the built-in Helvetica can draw: curly quotes and dashes straightened, and anything else
 * it has no glyph for (an emoji, another script) dropped, so a name or a CV line never stops the
 * PDF being made.
 */
export const toPdfWinAnsiText = (value: string, font: PDFFont): string => {
  const supported = new Set(font.getCharacterSet());
  return [...value.normalize('NFC')]
    .map((char) => WINANSI_SUBSTITUTES[char] ?? char)
    .join('')
    .split('')
    .filter((char) => supported.has(char.codePointAt(0)!))
    .join('')
    .replace(/\s+/g, ' ')
    .trim();
};

type Fonts = { regular: PDFFont; bold: PDFFont };

type Draw = {
  page: PDFPage;
  fonts: Fonts;
  /** y measured down from the top of the page. */
  text: (
    value: string,
    x: number,
    top: number,
    options: {
      size: number;
      bold?: boolean;
      color: RGB;
      opacity?: number;
      align?: 'left' | 'center' | 'right';
      width?: number;
    }
  ) => void;
  wrap: (value: string, size: number, width: number, bold?: boolean) => string[];
  box: (
    x: number,
    top: number,
    width: number,
    height: number,
    options: { color?: RGB; border?: RGB; radius?: number; opacity?: number }
  ) => void;
  icon: (name: PdfAreaTile['icon'], x: number, top: number, size: number, color: RGB) => void;
  check: (x: number, top: number, color: RGB) => void;
};

const roundedPath = (width: number, height: number, radius: number): string => {
  const r = Math.min(radius, width / 2, height / 2);
  return [
    `M ${r} 0 H ${width - r}`,
    `A ${r} ${r} 0 0 1 ${width} ${r} V ${height - r}`,
    `A ${r} ${r} 0 0 1 ${width - r} ${height} H ${r}`,
    `A ${r} ${r} 0 0 1 0 ${height - r} V ${r}`,
    `A ${r} ${r} 0 0 1 ${r} 0 Z`
  ].join(' ');
};

/** Exported for its tests. */
export const drawerFor = (page: PDFPage, fonts: Fonts): Draw => {
  const fontOf = (bold?: boolean): PDFFont => (bold ? fonts.bold : fonts.regular);
  const clean = (value: string, bold?: boolean): string => toPdfWinAnsiText(value, fontOf(bold));
  return {
    page,
    fonts,
    text: (value, x, top, { size, bold, color, opacity, align = 'left', width = 0 }): void => {
      const textValue = clean(value, bold);
      const measured = fontOf(bold).widthOfTextAtSize(textValue, size);
      const left =
        align === 'center'
          ? x + (width - measured) / 2
          : align === 'right'
            ? x + width - measured
            : x;
      page.drawText(textValue, {
        x: left,
        y: HEIGHT - top - size,
        size,
        font: fontOf(bold),
        color,
        opacity
      });
    },
    wrap: (value, size, width, bold): string[] => {
      const words = clean(value, bold).split(' ').filter(Boolean);
      const lines: string[] = [];
      let line = '';
      for (const word of words) {
        const next = line ? `${line} ${word}` : word;
        if (line && fontOf(bold).widthOfTextAtSize(next, size) > width) {
          lines.push(line);
          line = word;
        } else {
          line = next;
        }
      }
      if (line) {
        lines.push(line);
      }
      return lines;
    },
    box: (x, top, width, height, { color, border, radius = 0, opacity }): void => {
      page.drawSvgPath(roundedPath(width, height, radius), {
        x,
        y: HEIGHT - top,
        color,
        opacity,
        borderColor: border,
        borderWidth: border ? 0.75 : 0
      });
    },
    icon: (name, x, top, size, color): void => {
      page.drawSvgPath(ICON_PATHS[name], {
        x,
        y: HEIGHT - top,
        scale: size / 24,
        borderColor: color,
        borderWidth: 2,
        borderLineCap: 1
      });
    },
    check: (x, top, color): void => {
      page.drawSvgPath(CHECK_PATH, {
        x,
        y: HEIGHT - top,
        borderColor: color,
        borderWidth: 1.4,
        borderLineCap: 1
      });
    }
  };
};

const drawBand = (
  draw: Draw,
  layout: Pick<ReportPdfLayout, 'style' | 'brand'>,
  label: string
): number => {
  if (layout.style === 'bold') {
    draw.box(0, 0, WIDTH, 56, { color: C.primary700 });
    draw.text(layout.brand, MARGIN, 21, { size: 14, bold: true, color: C.white });
    draw.text(label, MARGIN, 24, { size: 9, color: C.primary100, align: 'right', width: CONTENT });
    return 80;
  }
  draw.text(layout.brand, MARGIN, 34, { size: 14, bold: true, color: C.primary700 });
  draw.text(label, MARGIN, 37, { size: 9, color: C.muted, align: 'right', width: CONTENT });
  draw.box(MARGIN, 56, CONTENT, 2, { color: C.primary600 });
  return 80;
};

const drawFooter = (draw: Draw, text: string): void => {
  draw.box(MARGIN, HEIGHT - 52, CONTENT, 0.75, { color: C.rule });
  draw.text(text, MARGIN, HEIGHT - 44, { size: 8, color: C.faint });
};

/** The score's half-circle: a grey track and a teal arc for the points scored. */
const drawGauge = (draw: Draw, cx: number, cyTop: number, radius: number, total: number): void => {
  const share = Math.max(0, Math.min(1, total / 100));
  const arc = (to: number): string => {
    const angle = Math.PI * (1 - to);
    const x = radius + radius * Math.cos(angle);
    const y = radius - radius * Math.sin(angle);
    return `M 0 ${radius} A ${radius} ${radius} 0 0 1 ${x} ${y}`;
  };
  const at = { x: cx - radius, y: HEIGHT - (cyTop - radius) };
  draw.page.drawSvgPath(arc(1), { ...at, borderColor: C.track, borderWidth: 16, borderLineCap: 1 });
  if (share > 0) {
    draw.page.drawSvgPath(arc(share), {
      ...at,
      borderColor: C.primary500,
      borderWidth: 16,
      borderLineCap: 1
    });
  }
};

const GLANCE_TONES = {
  positive: { bg: C.positive50, fg: C.positive700 },
  warning: { bg: C.warning50, fg: C.warning800 },
  primary: { bg: C.primary50, fg: C.primary700 }
} as const;

/**
 * "Prepared for …", returning the height its extra lines take. The PDF name can be 80 characters:
 * the line wraps at its spaces (three lines at most, which an 80-character name never passes, so
 * the date stays), and a line with no space shrinks to fit.
 */
const drawPreparedFor = (draw: Draw, text: string, top: number): number => {
  const prepared = draw.wrap(text, 9, CONTENT).slice(0, 3);
  prepared.forEach((line, index) => {
    const width = draw.fonts.regular.widthOfTextAtSize(
      toPdfWinAnsiText(line, draw.fonts.regular),
      9
    );
    const size = width > CONTENT ? (9 * CONTENT) / width : 9;
    draw.text(line, MARGIN, top + index * 12, { size, color: C.muted });
  });
  return Math.max(0, prepared.length - 1) * 12;
};

const drawSummary = (draw: Draw, layout: ReportPdfLayout, page: PdfSummaryPage): void => {
  const bold = layout.style === 'bold';
  let top = drawBand(draw, layout, page.pageLabel);
  top += drawPreparedFor(draw, page.preparedFor, top);
  draw.text(page.headline, MARGIN, top + 16, { size: 20, bold: true, color: C.ink });
  // a long job title wraps (it can be 100 characters): two lines at most, the rest moves down
  const subtitle = draw.wrap(page.subtitle, 10, CONTENT).slice(0, 2);
  subtitle.forEach((line, index) =>
    draw.text(line, MARGIN, top + 42 + index * 13, { size: 10, color: C.muted })
  );
  top += 70 + Math.max(0, subtitle.length - 1) * 13;

  // gauge on the left, the three "at a glance" tiles on the right
  const gaugeCx = MARGIN + 120;
  drawGauge(draw, gaugeCx, top + 120, 92, page.gauge.total);
  draw.text(String(page.gauge.total), gaugeCx - 60, top + 76, {
    size: 40,
    bold: true,
    color: C.ink,
    align: 'center',
    width: 120
  });
  draw.text(page.gauge.outOf, gaugeCx - 60, top + 120, {
    size: 9,
    color: C.muted,
    align: 'center',
    width: 120
  });
  draw.text(page.gauge.verdict, gaugeCx - 120, top + 140, {
    size: 10,
    bold: true,
    color: C.primary700,
    align: 'center',
    width: 240
  });
  if (page.gauge.change) {
    draw.wrap(page.gauge.change, 8, 240).forEach((line, index) =>
      draw.text(line, gaugeCx - 120, top + 156 + index * 11, {
        size: 8,
        color: C.muted,
        align: 'center',
        width: 240
      })
    );
  }
  const glanceX = MARGIN + 270;
  const glanceWidth = CONTENT - 270;
  page.glance.forEach((tile, index) => {
    const y = top + 4 + index * 58;
    const tone = GLANCE_TONES[tile.tone];
    draw.box(glanceX, y, glanceWidth, 50, { color: tone.bg, radius: 10 });
    draw.text(tile.label, glanceX + 12, y + 10, { size: 8, bold: true, color: tone.fg });
    draw.text(tile.value, glanceX + 12, y + 26, { size: 11, bold: true, color: C.ink });
  });
  top += 196;

  // the five areas, small
  draw.text(page.areasTitle, MARGIN, top, { size: 12, bold: true, color: C.ink });
  top += 20;
  const gap = 8;
  const tileWidth =
    (CONTENT - gap * (page.areaTiles.length - 1)) / Math.max(1, page.areaTiles.length);
  page.areaTiles.forEach((tile, index) => {
    const x = MARGIN + index * (tileWidth + gap);
    if (bold) {
      draw.box(x, top, tileWidth, 72, { color: hex(tile.solid), radius: 10 });
      draw.box(x + tileWidth / 2 - 12, top + 9, 24, 24, {
        color: C.white,
        opacity: 0.15,
        radius: 6
      });
    } else {
      draw.box(x, top, tileWidth, 72, { color: C.white, border: C.rule, radius: 10 });
      draw.box(x + tileWidth / 2 - 12, top + 9, 24, 24, { color: hex(tile.tint[0]), radius: 6 });
    }
    draw.icon(tile.icon, x + tileWidth / 2 - 7, top + 14, 14, bold ? C.white : hex(tile.tint[1]));
    draw.text(tile.name, x, top + 40, {
      size: 8,
      bold: true,
      color: bold ? C.white : C.ink,
      align: 'center',
      width: tileWidth
    });
    draw.text(`${tile.score}/${tile.maxScore}`, x, top + 53, {
      size: 11,
      bold: true,
      color: bold ? C.white : C.ink,
      align: 'center',
      width: tileWidth
    });
  });
  top += 98;

  draw.text(page.fixesTitle, MARGIN, top, { size: 12, bold: true, color: C.ink });
  top += 20;
  page.fixes.forEach((fix, index) => {
    draw.wrap(`${index + 1}. ${fix}`, 9.5, CONTENT).forEach((line, lineIndex) => {
      draw.text(line, MARGIN + (lineIndex ? 12 : 0), top, { size: 9.5, color: C.body });
      top += 14;
    });
    top += 2;
  });

  if (page.past) {
    top += 14;
    draw.text(page.past.title, MARGIN, top, { size: 12, bold: true, color: C.ink });
    top += 22;
    const points = page.past.points;
    const barWidth = Math.min(56, (CONTENT - 8 * (points.length - 1)) / points.length);
    points.forEach((point, index) => {
      const x = MARGIN + index * (barWidth + 8);
      const height = Math.max(2, (point.total / 100) * 60);
      draw.box(x, top + 60 - height, barWidth, height, {
        color: index === points.length - 1 ? C.primary500 : C.primary100,
        radius: 3
      });
      draw.text(String(point.total), x, top + 64, {
        size: 9,
        bold: true,
        color: C.ink,
        align: 'center',
        width: barWidth
      });
      draw
        .wrap(point.label, 6.5, barWidth)
        .slice(0, 3)
        .forEach((line, lineIndex) =>
          draw.text(line, x, top + 77 + lineIndex * 8, {
            size: 6.5,
            color: C.muted,
            align: 'center',
            width: barWidth
          })
        );
    });
  }
  drawFooter(draw, page.footer);
};

const STRENGTH_TONES = {
  strong: { bg: C.positive50, fg: C.positive700 },
  good: { bg: C.primary50, fg: C.primary700 },
  grow: { bg: C.warning50, fg: C.warning800 }
} as const;

type CardLines = { kind: 'hit' | 'miss'; points?: number; lines: string[] }[];

const cardLines = (draw: Draw, card: PdfAreaCard, size: number, width: number): CardLines => [
  ...card.highlights.map((text) => ({ kind: 'hit' as const, lines: draw.wrap(text, size, width) })),
  ...card.reasons.map((reason) => ({
    kind: 'miss' as const,
    points: reason.points,
    lines: draw.wrap(reason.text, size, width)
  }))
];

const CARD_HEAD = 50;

const cardHeight = (lines: CardLines, size: number): number =>
  CARD_HEAD + lines.reduce((acc, entry) => acc + entry.lines.length * (size + 3) + 3, 0) + 12;

/** Page 2's text size: the largest that fits every card on the page, at most 9pt. */
const cardTextSize = (draw: Draw, cards: PdfAreaCard[], width: number, room: number): number => {
  for (const size of [9, 8.5, 8, 7.5, 7]) {
    let used = 0;
    for (let index = 0; index < cards.length; index += 2) {
      const row = cards
        .slice(index, index + 2)
        .map((card) => cardHeight(cardLines(draw, card, size, width), size));
      used += Math.max(...row) + 12;
    }
    if (used <= room) {
      return size;
    }
  }
  return 7;
};

const drawCard = (
  draw: Draw,
  card: PdfAreaCard,
  x: number,
  top: number,
  width: number,
  height: number,
  lines: CardLines,
  size: number,
  bold: boolean
): void => {
  const text = bold ? C.white : C.ink;
  if (bold) {
    draw.box(x, top, width, height, { color: hex(card.solid), radius: 12 });
    draw.box(x + 10, top + 10, 24, 24, { color: C.white, opacity: 0.15, radius: 6 });
  } else {
    draw.box(x, top, width, height, { color: C.white, border: C.rule, radius: 12 });
    draw.box(x + 10, top + 10, 24, 24, { color: hex(card.tint[0]), radius: 6 });
  }
  draw.icon(card.icon, x + 15, top + 15, 14, bold ? C.white : hex(card.tint[1]));
  draw.text(card.name, x + 42, top + 10, { size: 10, bold: true, color: text });
  // measured as drawn: draw.text drops what Helvetica can't draw, and measuring the raw label
  // would throw on such a character
  const pillWidth =
    draw.fonts.bold.widthOfTextAtSize(toPdfWinAnsiText(card.strengthLabel, draw.fonts.bold), 7) +
    10;
  const tone = STRENGTH_TONES[card.strength];
  draw.box(x + 42, top + 24, pillWidth, 11, {
    color: bold ? C.white : tone.bg,
    opacity: bold ? 0.2 : undefined,
    radius: 5.5
  });
  draw.text(card.strengthLabel, x + 47, top + 26, {
    size: 7,
    bold: true,
    color: bold ? C.white : tone.fg
  });
  draw.text(`${card.score}/${card.maxScore}`, x + 10, top + 12, {
    size: 14,
    bold: true,
    color: text,
    align: 'right',
    width: width - 20
  });

  // the split bar: earned, then one block per reason that lost points
  const barX = x + 10;
  const barWidth = width - 20;
  const total = card.segments.reduce((acc, segment) => acc + segment.points, 0) || 1;
  const gaps = Math.max(0, card.segments.length - 1) * 1.5;
  let at = barX;
  for (const segment of card.segments) {
    const length = ((barWidth - gaps) * segment.points) / total;
    const earned = segment.kind === 'earned';
    draw.box(at, top + 40, length, 5, {
      color: bold ? C.white : earned ? C.primary500 : C.missedLight,
      opacity: bold && !earned ? 0.3 : undefined,
      radius: 2.5
    });
    at += length + 1.5;
  }

  let y = top + CARD_HEAD + 4;
  for (const entry of lines) {
    if (entry.kind === 'hit') {
      draw.check(barX, y + 1, bold ? C.white : C.positive700);
    } else {
      draw.text(`-${entry.points}`, barX, y, {
        size,
        bold: true,
        color: bold ? C.white : C.warning500
      });
    }
    entry.lines.forEach((line, index) =>
      draw.text(line, barX + 16, y + index * (size + 3), {
        size,
        color: bold ? C.white : C.body,
        opacity: bold && entry.kind === 'miss' ? 0.85 : undefined
      })
    );
    y += entry.lines.length * (size + 3) + 3;
  }
};

const drawCards = (draw: Draw, layout: ReportPdfLayout, page: PdfCardsPage): void => {
  const bold = layout.style === 'bold';
  let top = drawBand(draw, layout, page.pageLabel);
  draw.text(page.title, MARGIN, top, { size: 14, bold: true, color: C.ink });
  top += 26;
  const gap = 12;
  const width = (CONTENT - gap) / 2;
  const textWidth = width - 36;
  const room = HEIGHT - 64 - top;
  const size = cardTextSize(draw, page.cards, textWidth, room);
  for (let index = 0; index < page.cards.length; index += 2) {
    const row = page.cards.slice(index, index + 2).map((card) => {
      const lines = cardLines(draw, card, size, textWidth);
      return { card, lines, height: cardHeight(lines, size) };
    });
    const height = Math.max(...row.map((entry) => entry.height));
    row.forEach((entry, column) =>
      drawCard(
        draw,
        entry.card,
        MARGIN + column * (width + gap),
        top,
        width,
        height,
        entry.lines,
        size,
        bold
      )
    );
    top += height + gap;
  }
  drawFooter(draw, page.footer);
};

/** The finished PDF for a layout. */
export const drawReportPdf = async (
  layout: ReportPdfLayout,
  title: string
): Promise<Uint8Array> => {
  const doc = await PDFDocument.create();
  doc.setTitle(title);
  doc.setAuthor(layout.brand);
  doc.setCreator(layout.brand);
  doc.setProducer(layout.brand);
  const fonts: Fonts = {
    regular: await doc.embedFont(StandardFonts.Helvetica),
    bold: await doc.embedFont(StandardFonts.HelveticaBold)
  };
  const [summary, cards] = layout.pages;
  drawSummary(drawerFor(doc.addPage([WIDTH, HEIGHT]), fonts), layout, summary);
  drawCards(drawerFor(doc.addPage([WIDTH, HEIGHT]), fonts), layout, cards);
  return doc.save();
};

const drawLayout = (layout: ReportPdfLayout): Promise<Uint8Array> =>
  drawReportPdf(layout, layout.pages[0].headline);

// ---- Define Your Path (openspec paths-gaps-and-report) ----

const RATING_TONES: Record<PathRatingLabel, { bg: RGB; fg: RGB }> = {
  strong: GLANCE_TONES.positive,
  good: GLANCE_TONES.primary,
  possible: GLANCE_TONES.warning
};

/** The lines a path block draws at `size`, so its height is known before it is drawn. */
type BlockLines = {
  steps: { title: string[]; meta: string[]; requirement: string[]; gaps: string[] }[];
  note: string[];
};

const STEP_INDENT = 14;

const blockLines = (draw: Draw, block: PdfPathBlock, size: number): BlockLines => {
  const width = CONTENT - 2 * 12 - STEP_INDENT;
  return {
    steps: block.steps.map((step) => ({
      // the title leaves room for this step's own pay line, "No typical pay figure" included
      title: draw.wrap(
        step.title,
        size + 1,
        width -
          draw.fonts.bold.widthOfTextAtSize(toPdfWinAnsiText(step.pay, draw.fonts.bold), size + 1) -
          12,
        true
      ),
      meta: draw.wrap([step.groupTitle, step.change].filter(Boolean).join('  ·  '), size, width),
      requirement: step.requirement ? draw.wrap(step.requirement, size, width) : [],
      gaps: step.gaps.length
        ? draw.wrap([step.gaps.join(', '), step.gapsMore].filter(Boolean).join(' '), size, width)
        : []
    })),
    note: draw.wrap(block.gapsNote, size - 1, CONTENT - 24)
  };
};

const BLOCK_HEAD = 30;

const blockHeight = (lines: BlockLines, size: number): number => {
  const line = size * 1.35;
  const steps = lines.steps.reduce(
    (sum, step) =>
      sum +
      (step.title.length + step.meta.length + step.requirement.length + step.gaps.length) * line +
      8,
    0
  );
  return BLOCK_HEAD + steps + lines.note.length * (size - 1) * 1.35 + 10;
};

const drawBlock = (draw: Draw, block: PdfPathBlock, top: number, size: number): number => {
  const lines = blockLines(draw, block, size);
  const height = blockHeight(lines, size);
  const tone = RATING_TONES[block.tone];
  draw.box(MARGIN, top, CONTENT, height, { color: C.white, border: C.rule, radius: 8 });
  const pillWidth =
    draw.fonts.bold.widthOfTextAtSize(toPdfWinAnsiText(block.label, draw.fonts.bold), 8) + 14;
  draw.box(MARGIN + 12, top + 10, pillWidth, 14, { color: tone.bg, radius: 7 });
  draw.text(block.label, MARGIN + 19, top + 13, { size: 8, bold: true, color: tone.fg });
  draw.text(block.moves, MARGIN + 12 + pillWidth + 8, top + 13, { size: 8, color: C.muted });
  const line = size * 1.35;
  let y = top + BLOCK_HEAD;
  const left = MARGIN + 12 + STEP_INDENT;
  lines.steps.forEach((step, index) => {
    const source = block.steps[index]!;
    draw.box(MARGIN + 12, y + 2, 6, 6, { color: tone.fg, radius: 3 });
    draw.text(source.pay, left, y, {
      size: size + 1,
      bold: true,
      color: C.ink,
      align: 'right',
      width: CONTENT - 24 - STEP_INDENT
    });
    for (const text of step.title) {
      draw.text(text, left, y, { size: size + 1, bold: true, color: C.ink });
      y += line;
    }
    for (const text of step.meta) {
      draw.text(text, left, y, { size, color: C.muted });
      y += line;
    }
    for (const text of step.requirement) {
      draw.text(text, left, y, { size, color: C.warning800 });
      y += line;
    }
    for (const text of step.gaps) {
      draw.text(text, left, y, { size, color: C.body });
      y += line;
    }
    y += 8;
  });
  for (const text of lines.note) {
    draw.text(text, MARGIN + 12, y, { size: size - 1, color: C.faint });
    y += (size - 1) * 1.35;
  }
  return height;
};

/** The largest text size, from 9 down to 6.5, at which the blocks fit in `room`. */
const blocksTextSize = (draw: Draw, blocks: PdfPathBlock[], room: number, gap: number): number => {
  for (let size = 9; size > 6.5; size -= 0.5) {
    const total = blocks.reduce(
      (sum, block) => sum + blockHeight(blockLines(draw, block, size), size) + gap,
      0
    );
    if (total <= room) {
      return size;
    }
  }
  return 6.5;
};

const FOOTER_TOP = HEIGHT - 64;

const drawPathSummary = (
  draw: Draw,
  layout: PathReportPdfLayout,
  page: PdfPathSummaryPage
): void => {
  let top = drawBand(draw, layout, page.pageLabel);
  // a long PDF name pushes the headline down rather than under it (6d-2b review)
  top += drawPreparedFor(draw, page.preparedFor, top) + 14;
  draw.text(page.headline, MARGIN, top + 4, { size: 20, bold: true, color: C.ink });
  const subtitle = draw.wrap(page.subtitle, 10, CONTENT).slice(0, 2);
  subtitle.forEach((line, index) =>
    draw.text(line, MARGIN, top + 30 + index * 13, { size: 10, color: C.muted })
  );
  top += 56 + Math.max(0, subtitle.length - 1) * 13;
  draw.text(page.chosenTitle, MARGIN, top, { size: 12, bold: true, color: C.ink });
  top += 20;
  // the top five take a fixed room at the bottom; the chosen path shrinks to fit above it
  const topRows = page.top.length;
  const topRoom = topRows ? 30 + topRows * 22 : 0;
  if (page.chosen) {
    const size = blocksTextSize(draw, [page.chosen], FOOTER_TOP - topRoom - top - 16, 0);
    top += drawBlock(draw, page.chosen, top, size) + 16;
  } else {
    for (const line of draw.wrap(page.chosenEmpty, 10, CONTENT)) {
      draw.text(line, MARGIN, top, { size: 10, color: C.muted });
      top += 14;
    }
    top += 12;
  }
  if (topRows) {
    draw.text(page.topTitle, MARGIN, top, { size: 12, bold: true, color: C.ink });
    top += 22;
    for (const row of page.top) {
      const tone = RATING_TONES[row.tone];
      const pillWidth =
        draw.fonts.bold.widthOfTextAtSize(toPdfWinAnsiText(row.label, draw.fonts.bold), 7.5) + 12;
      draw.box(MARGIN, top - 2, pillWidth, 13, { color: tone.bg, radius: 6.5 });
      draw.text(row.label, MARGIN + 6, top + 1, { size: 7.5, bold: true, color: tone.fg });
      const routeLeft = MARGIN + pillWidth + 8;
      const route = draw.wrap(row.route, 9, CONTENT - pillWidth - 100)[0] ?? '';
      draw.text(route, routeLeft, top, { size: 9, color: C.body });
      draw.text(row.endPay, MARGIN, top, {
        size: 9,
        bold: true,
        color: C.ink,
        align: 'right',
        width: CONTENT
      });
      top += 22;
    }
  }
  drawFooter(draw, page.footer);
};

/**
 * The kept paths, shrunk to fit one page where they can. Five long paths can't fit even at the
 * smallest size, so a path that would run into the footer starts a new page (6d-2b review).
 */
const drawPathKept = (
  first: Draw,
  layout: PathReportPdfLayout,
  page: PdfPathKeptPage,
  newPage: () => Draw
): void => {
  let draw = first;
  let top = drawBand(draw, layout, page.pageLabel);
  draw.text(page.title, MARGIN, top, { size: 16, bold: true, color: C.ink });
  top += 30;
  if (page.empty) {
    for (const line of draw.wrap(page.empty, 10, CONTENT)) {
      draw.text(line, MARGIN, top, { size: 10, color: C.muted });
      top += 14;
    }
  }
  const gap = 10;
  const size = blocksTextSize(draw, page.kept, FOOTER_TOP - top, gap);
  const pageTop = top;
  for (const block of page.kept) {
    const height = blockHeight(blockLines(draw, block, size), size);
    if (top > pageTop && top + height > FOOTER_TOP) {
      drawFooter(draw, page.footer);
      draw = newPage();
      top = drawBand(draw, layout, page.pageLabel);
    }
    top += drawBlock(draw, block, top, size) + gap;
  }
  drawFooter(draw, page.footer);
};

// ---- the chosen path's plan (openspec paths-dive) ----

/** Each action type's badge colours, the plan page's own (design §4). */
const ACTION_TONES: Record<PathActionType, { bg: RGB; fg: RGB }> = {
  learn: { bg: C.violet50, fg: C.violet700 },
  practise: { bg: C.secondary50, fg: C.secondary700 },
  lead: { bg: C.plum50, fg: C.plum700 },
  get_seen: { bg: C.slate100, fg: C.slate700 }
};

const PLAN_TEXT = 9;
const PLAN_LINE = PLAN_TEXT * 1.35;
const PLAN_PAD = 10;
const PLAN_INNER = CONTENT - 2 * PLAN_PAD;
/** A move heading's further lines, at 11 pt. */
const MOVE_LINE = 14;
/** Between the action's pills, and between them and its summary. */
const PILL_GAP = 6;
/** A pill's width: its label in 7.5 pt bold, 6 pt either side. */
const pillWidth = (draw: Draw, label: string): number =>
  draw.fonts.bold.widthOfTextAtSize(toPdfWinAnsiText(label, draw.fonts.bold), 7.5) + 12;

/** A plan item's lines, measured with the real font, so its height is known before it is drawn. */
type PlanLines =
  | { kind: 'move'; title: string[]; roughTime: string }
  | { kind: 'action'; summary: string[]; detail: string[]; meta: string; gaps: string[] }
  | { kind: 'watch-out'; title: string[]; detail: string[] }
  | { kind: 'unplanned'; title: string[]; detail: string[] };

/** Exported for its tests. */
export const planLines = (draw: Draw, item: PdfPlanItem, continued: string): PlanLines => {
  if (item.kind === 'move') {
    const title = item.continued ? `${item.title} ${continued}` : item.title;
    // a long job title wraps short of the rough time on the right of its first line
    const timeWidth = draw.fonts.regular.widthOfTextAtSize(
      toPdfWinAnsiText(item.roughTime, draw.fonts.regular),
      9
    );
    return {
      kind: 'move',
      title: draw.wrap(title, 11, CONTENT - timeWidth - 12, true),
      roughTime: item.roughTime
    };
  }
  if (item.kind === 'watch-out') {
    return {
      kind: 'watch-out',
      title: draw.wrap(
        item.title,
        PLAN_TEXT + 0.5,
        PLAN_INNER - pillWidth(draw, item.label) - PILL_GAP,
        true
      ),
      detail: draw.wrap(item.detail, PLAN_TEXT, PLAN_INNER)
    };
  }
  if (item.kind === 'unplanned') {
    return {
      kind: 'unplanned',
      title: draw.wrap(item.title, PLAN_TEXT + 0.5, PLAN_INNER, true),
      detail: draw.wrap(item.detail, PLAN_TEXT, PLAN_INNER)
    };
  }
  return {
    kind: 'action',
    // the summary wraps short of the pills on its first line: the type, and Start here on the first
    summary: draw.wrap(
      item.summary,
      PLAN_TEXT + 0.5,
      PLAN_INNER -
        pillWidth(draw, item.typeLabel) -
        (item.start ? pillWidth(draw, item.start) + PILL_GAP : 0) -
        PILL_GAP,
      true
    ),
    detail: draw.wrap(item.detail, PLAN_TEXT, PLAN_INNER),
    meta: item.meta,
    gaps: item.gaps ? draw.wrap(item.gaps, PLAN_TEXT - 0.5, PLAN_INNER) : []
  };
};

const PLAN_GAP = 8;

const planLinesHeight = (lines: PlanLines): number => {
  if (lines.kind === 'move') {
    return 30 + Math.max(0, lines.title.length - 1) * MOVE_LINE;
  }
  if (lines.kind === 'watch-out' || lines.kind === 'unplanned') {
    return 2 * PLAN_PAD + (lines.title.length + lines.detail.length) * PLAN_LINE + 4;
  }
  return (
    2 * PLAN_PAD +
    (lines.summary.length + lines.detail.length + 1 + lines.gaps.length) * PLAN_LINE +
    6
  );
};

/** A pill ("Learn", "Watch out") at the card's top right; its width. */
const drawPill = (
  draw: Draw,
  label: string,
  right: number,
  top: number,
  tone: { bg: RGB; fg: RGB }
): number => {
  const width = pillWidth(draw, label);
  draw.box(right - width, top, width, 13, { color: tone.bg, radius: 6.5 });
  draw.text(label, right - width + 6, top + 3, { size: 7.5, bold: true, color: tone.fg });
  return width;
};

const drawPlanItem = (draw: Draw, item: PdfPlanItem, lines: PlanLines, top: number): void => {
  const height = planLinesHeight(lines);
  if (item.kind === 'move' && lines.kind === 'move') {
    lines.title.forEach((line, index) => {
      draw.text(line, MARGIN, top + 6 + index * MOVE_LINE, { size: 11, bold: true, color: C.ink });
    });
    draw.text(lines.roughTime, MARGIN, top + 7, {
      size: 9,
      color: C.muted,
      align: 'right',
      width: CONTENT
    });
    const extra = Math.max(0, lines.title.length - 1) * MOVE_LINE;
    draw.box(MARGIN, top + 24 + extra, CONTENT, 0.75, { color: C.rule });
    return;
  }
  const left = MARGIN + PLAN_PAD;
  let y = top + PLAN_PAD;
  if (item.kind === 'watch-out' && lines.kind === 'watch-out') {
    draw.box(MARGIN, top, CONTENT, height, { color: C.warning50, border: C.warning500, radius: 8 });
    drawPill(draw, item.label, MARGIN + CONTENT - PLAN_PAD, y - 1, GLANCE_TONES.warning);
    for (const text of lines.title) {
      draw.text(text, left, y, { size: PLAN_TEXT + 0.5, bold: true, color: C.warning800 });
      y += PLAN_LINE;
    }
    for (const text of lines.detail) {
      draw.text(text, left, y, { size: PLAN_TEXT, color: C.body });
      y += PLAN_LINE;
    }
    return;
  }
  // a part plan's later moves (openspec paths-dive-length): quiet, not a warning
  if (item.kind === 'unplanned' && lines.kind === 'unplanned') {
    draw.box(MARGIN, top, CONTENT, height, { color: C.slate100, border: C.rule, radius: 8 });
    for (const text of lines.title) {
      draw.text(text, left, y, { size: PLAN_TEXT + 0.5, bold: true, color: C.slate700 });
      y += PLAN_LINE;
    }
    for (const text of lines.detail) {
      draw.text(text, left, y, { size: PLAN_TEXT, color: C.body });
      y += PLAN_LINE;
    }
    return;
  }
  if (item.kind !== 'action' || lines.kind !== 'action') {
    return;
  }
  draw.box(MARGIN, top, CONTENT, height, { color: C.white, border: C.rule, radius: 8 });
  const right = MARGIN + CONTENT - PLAN_PAD;
  const typeWidth = drawPill(draw, item.typeLabel, right, y - 1, ACTION_TONES[item.type]);
  if (item.start) {
    drawPill(draw, item.start, right - typeWidth - PILL_GAP, y - 1, {
      bg: C.primary700,
      fg: C.white
    });
  }
  for (const text of lines.summary) {
    draw.text(text, left, y, { size: PLAN_TEXT + 0.5, bold: true, color: C.ink });
    y += PLAN_LINE;
  }
  for (const text of lines.detail) {
    draw.text(text, left, y, { size: PLAN_TEXT, color: C.body });
    y += PLAN_LINE;
  }
  draw.text(lines.meta, left, y + 2, { size: PLAN_TEXT - 0.5, bold: true, color: C.muted });
  y += PLAN_LINE;
  for (const text of lines.gaps) {
    draw.text(text, left, y + 2, { size: PLAN_TEXT - 0.5, color: C.primary700 });
    y += PLAN_LINE;
  }
};

/**
 * One plan page as the layout split it. The layout's split is an estimate, so an item that would
 * still run into the footer starts a further page, its move's heading repeated, rather than draw
 * over it.
 */
const drawPathPlan = (
  first: Draw,
  layout: PathReportPdfLayout,
  page: PdfPathPlanPage,
  newPage: () => Draw
): void => {
  let draw = first;
  let top = drawBand(draw, layout, page.pageLabel);
  if (page.intro) {
    draw.text(page.intro.title, MARGIN, top, { size: 16, bold: true, color: C.ink });
    draw.text(page.intro.totalTime, MARGIN, top + 26, {
      size: 10,
      bold: true,
      color: C.primary700
    });
    top += 42;
    for (const line of draw.wrap(page.intro.note, 9, CONTENT).slice(0, 2)) {
      draw.text(line, MARGIN, top, { size: 9, color: C.muted });
      top += 12;
    }
    top += 10;
  }
  const pageTop = top;
  let move: Extract<PdfPlanItem, { kind: 'move' }> | null = null;
  page.items.forEach((item, index) => {
    let lines = planLines(draw, item, page.continued);
    const next = page.items[index + 1];
    // a heading travels with the item after it
    const height =
      planLinesHeight(lines) +
      (item.kind === 'move' && next ? planLinesHeight(planLines(draw, next, page.continued)) : 0);
    if (top > pageTop && top + height > FOOTER_TOP) {
      drawFooter(draw, page.footer);
      draw = newPage();
      top = drawBand(draw, layout, page.pageLabel);
      if (item.kind !== 'move' && item.kind !== 'unplanned' && move) {
        const heading = { ...move, continued: true };
        const headingLines = planLines(draw, heading, page.continued);
        drawPlanItem(draw, heading, headingLines, top);
        top += planLinesHeight(headingLines) + PLAN_GAP;
      }
      lines = planLines(draw, item, page.continued);
    }
    if (item.kind === 'move') {
      move = item;
    }
    drawPlanItem(draw, item, lines, top);
    top += planLinesHeight(lines) + PLAN_GAP;
  });
  drawFooter(draw, page.footer);
};

/** The finished PDF for a Define Your Path layout. */
export const drawPathReportPdf = async (
  layout: PathReportPdfLayout,
  title: string
): Promise<Uint8Array> => {
  const doc = await PDFDocument.create();
  doc.setTitle(title);
  doc.setAuthor(layout.brand);
  doc.setCreator(layout.brand);
  doc.setProducer(layout.brand);
  const fonts: Fonts = {
    regular: await doc.embedFont(StandardFonts.Helvetica),
    bold: await doc.embedFont(StandardFonts.HelveticaBold)
  };
  const [summary, ...rest] = layout.pages;
  drawPathSummary(drawerFor(doc.addPage([WIDTH, HEIGHT]), fonts), layout, summary);
  const newPage = (): Draw => drawerFor(doc.addPage([WIDTH, HEIGHT]), fonts);
  // only the chosen path's plan is drawn: the layout never carries the kept paths' plans
  for (const page of rest) {
    if (page.kind === 'path-plan') {
      drawPathPlan(newPage(), layout, page, newPage);
    } else {
      drawPathKept(newPage(), layout, page, newPage);
    }
  }
  return doc.save();
};

/** What every renderer is given: the CV score's options, plus pay in the report's currency. */
export type AnyReportPdfOptions = ReportPdfOptions & Pick<PathReportPdfOptions, 'formatPay'>;

type ReportPdfRenderer = (
  detail: ReportDetailResponse,
  options: AnyReportPdfOptions,
  t: Translate
) => Promise<Uint8Array> | null;

/** One renderer per tool; a tool without one has no PDF yet. */
export const REPORT_PDF_RENDERERS: Partial<Record<ReportToolId, ReportPdfRenderer>> = {
  cv_score: (detail, options, t) =>
    detail.kind === 'cv_score' ? drawLayout(reportPdfLayout(detail, options, t)) : null,
  define_your_path: (detail, options, t) => {
    if (detail.kind !== 'define_your_path') {
      return null;
    }
    const layout = pathReportPdfLayout(detail, options, t);
    return drawPathReportPdf(layout, layout.pages[0].headline);
  }
};

/** A report's PDF, or a 409 for a tool whose PDF hasn't been built. */
export const renderReportPdf = async (
  detail: ReportDetailResponse,
  options: AnyReportPdfOptions,
  t: Translate
): Promise<Uint8Array> => {
  const bytes = REPORT_PDF_RENDERERS[detail.report.toolId]?.(detail, options, t);
  if (!bytes) {
    throw createError({
      statusCode: 409,
      statusMessage: 'This report has no PDF yet.',
      data: { reason: 'pdf-not-available' }
    });
  }
  return bytes;
};
