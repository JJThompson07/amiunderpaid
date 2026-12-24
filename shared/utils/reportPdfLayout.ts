// The CV score report's PDF layout (openspec report-framework, design 3): one pure model that the
// server draws into the PDF and the "Download PDF" panel draws as its preview, so the preview
// always matches the file. All text arrives finished (translated); the drawers only draw.
import type { CvScoreAreaId } from './cvScore';
import { areaHighlightLines, reasonMessages } from './cvScoreMessages';
import type { Translate } from './cvScoreMessages';
import {
  areaStrength,
  cvScoreAtAGlance,
  cvScoreVerdict,
  reportAreaStyle,
  scoreChange,
  splitBarSegments,
  topFixReasons
} from './reports';
import type {
  AreaStrength,
  CvScoreReportDetail,
  ReportAreaStyle,
  ReportStyle,
  SplitBarSegment
} from './reports';

const R = 'account.reports';

export type PdfAreaTile = {
  id: CvScoreAreaId;
  name: string;
  score: number;
  maxScore: number;
  icon: ReportAreaStyle['icon'];
  /** Bold: the solid card colour (a PDF fill has no gradient). */
  solid: string;
  /** Light: the icon pill's background and colour. */
  tint: [string, string];
};

export type PdfAreaCard = PdfAreaTile & {
  strength: AreaStrength;
  strengthLabel: string;
  segments: SplitBarSegment[];
  highlights: string[];
  /** Only reasons that lost points: tips stay on the score page. */
  reasons: { points: number; text: string }[];
};

export type PdfGlanceTile = {
  tone: 'positive' | 'warning' | 'primary';
  label: string;
  value: string;
};

export type PdfSummaryPage = {
  kind: 'summary';
  pageLabel: string;
  preparedFor: string;
  headline: string;
  subtitle: string;
  gauge: { total: number; outOf: string; verdict: string; change: string | null };
  glance: PdfGlanceTile[];
  areasTitle: string;
  areaTiles: PdfAreaTile[];
  fixesTitle: string;
  fixes: string[];
  past: { title: string; points: { label: string; total: number }[] } | null;
  footer: string;
};

export type PdfCardsPage = {
  kind: 'cards';
  pageLabel: string;
  title: string;
  cards: PdfAreaCard[];
  footer: string;
};

export type ReportPdfLayout = {
  style: ReportStyle;
  brand: string;
  pages: [PdfSummaryPage, PdfCardsPage];
};

export type ReportPdfOptions = {
  style: ReportStyle;
  includePast: boolean;
  /** The name on the PDF: the PDF name, else the display name, else none. */
  name: string | null;
  /** When it was made, formatted ("23 Dec 2026"). */
  date: string;
  formatDate: (iso: string) => string;
};

/** The most past scores page 1 has room for. */
export const REPORT_PDF_PAST_MAX = 8;

/** The two pages of a CV score report's PDF, in the chosen style. */
export const reportPdfLayout = (
  detail: CvScoreReportDetail,
  options: ReportPdfOptions,
  t: Translate
): ReportPdfLayout => {
  const { score } = detail;
  const areaName = (id: string): string => t(`account.cv-score.areas.names.${id}`);
  const band = t(`account.cv-profile.band.names.${detail.band}`);
  const glance = cvScoreAtAGlance(score);
  const change = scoreChange(detail.pastScores);
  const pageLabel = (page: number): string => t(`${R}.pdf.page-label`, { page });

  const tile = (id: CvScoreAreaId, value: number, max: number): PdfAreaTile => {
    const look = reportAreaStyle(id);
    return {
      id,
      name: areaName(id),
      score: value,
      maxScore: max,
      icon: look.icon,
      solid: look.grad[1],
      tint: look.tint
    };
  };

  const glanceTiles: PdfGlanceTile[] = [];
  if (glance.strongest) {
    glanceTiles.push({
      tone: 'positive',
      label: t(`${R}.glance.strongest`),
      value: t(`${R}.glance.strongest-value`, {
        area: areaName(glance.strongest.id),
        score: glance.strongest.score,
        max: glance.strongest.maxScore
      })
    });
  }
  if (glance.mostToGain) {
    glanceTiles.push({
      tone: 'warning',
      label: t(`${R}.glance.most-to-gain`),
      value: t(`${R}.glance.most-to-gain-value`, {
        area: areaName(glance.mostToGain.id),
        missed: glance.mostToGain.missed
      })
    });
  }
  glanceTiles.push({
    tone: 'primary',
    label: t(`${R}.glance.fixes`),
    value:
      glance.bestFixes.gain > 0
        ? t(`${R}.glance.fixes-value`, glance.bestFixes)
        : t(`${R}.glance.fixes-none`)
  });

  const summary: PdfSummaryPage = {
    kind: 'summary',
    pageLabel: pageLabel(1),
    preparedFor: options.name
      ? t(`${R}.pdf.prepared-for`, { name: options.name, date: options.date })
      : t(`${R}.pdf.prepared-on`, { date: options.date }),
    headline: t(`${R}.cv.headline`, { total: score.total }),
    subtitle: detail.jobTitle
      ? t(`${R}.cv.subtitle`, { job: detail.jobTitle, band })
      : t(`${R}.cv.subtitle-band`, { band }),
    gauge: {
      total: score.total,
      outOf: t(`${R}.gauge.out-of`),
      verdict: t(`${R}.verdict.${cvScoreVerdict(score.total)}`),
      change: change
        ? t(`${R}.change.${change.change > 0 ? 'up' : change.change < 0 ? 'down' : 'same'}`, {
            points: Math.abs(change.change),
            previous: change.previous.total,
            date: options.formatDate(change.previous.scoredAt)
          })
        : null
    },
    glance: glanceTiles,
    areasTitle: t(`${R}.pdf.areas-title`),
    areaTiles: score.areas.map((area) => tile(area.id, area.score, area.maxScore)),
    fixesTitle: t(`${R}.pdf.fixes-title`),
    fixes: topFixReasons(score).map((fix) =>
      t(`${R}.pdf.fix-line`, {
        text: reasonMessages(fix.reason, t).text,
        points: fix.reason.pointsLost
      })
    ),
    past:
      options.includePast && detail.pastScores.length > 1
        ? {
            title: t(`${R}.pdf.past-title`),
            // the newest eight: as many bars as fit across the page, in the preview and the PDF
            points: detail.pastScores.slice(-REPORT_PDF_PAST_MAX).map((entry) => ({
              label: options.formatDate(entry.scoredAt),
              total: entry.total
            }))
          }
        : null,
    footer: t(`${R}.pdf.footer-summary`)
  };

  const cards: PdfCardsPage = {
    kind: 'cards',
    pageLabel: pageLabel(2),
    title: t(`${R}.pdf.cards-title`),
    cards: score.areas.map((area): PdfAreaCard => {
      const strength = areaStrength(area.score, area.maxScore);
      return {
        ...tile(area.id, area.score, area.maxScore),
        strength,
        strengthLabel: t(`${R}.strength.${strength}`),
        segments: splitBarSegments(area),
        highlights: areaHighlightLines(area, t),
        reasons: [...area.reasons]
          .filter((reason) => reason.pointsLost > 0)
          .sort((a, b) => b.pointsLost - a.pointsLost)
          .map((reason) => ({ points: reason.pointsLost, text: reasonMessages(reason, t).text }))
      };
    }),
    footer: t(`${R}.pdf.footer-cards-${options.style}`)
  };

  return { style: options.style, brand: t(`${R}.brand`), pages: [summary, cards] };
};
