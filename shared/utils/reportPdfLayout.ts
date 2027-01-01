// The reports' PDF layouts (openspec report-framework, design 3; Define Your Path in
// paths-gaps-and-report): one pure model per tool that the server draws into the PDF and the
// "Download PDF" panel draws as its preview, so the preview always matches the file. All text
// arrives finished (translated and formatted); the drawers only draw.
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
  DefineYourPathReportDetail,
  ReportAreaStyle,
  ReportPathPlan,
  ReportStyle,
  SplitBarSegment
} from './reports';
import type { PathActionType, PathDivePlan } from './pathDive';
import { pathSkillGaps } from './skills';
import type { CareerPathView, PathRatingLabel } from './skills';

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

// ---- Define Your Path ----

/** A step's skill gaps the PDF has room for: the chosen path's, and each kept path's. */
export const PATH_PDF_GAPS_MAX = 6;
export const PATH_PDF_KEPT_GAPS_MAX = 3;

export type PdfPathStep = {
  title: string;
  groupTitle: string;
  /** Typical pay, formatted, or the no-figure line. */
  pay: string;
  /** Against the step before ("+12%"), or null without both figures. */
  change: string | null;
  /** The job needs a licence or a required qualification. */
  requirement: string | null;
  /** The step's skill gaps, at most the cap, then how many more there are. */
  gaps: string[];
  gapsMore: string | null;
};

export type PdfPathBlock = {
  tone: PathRatingLabel;
  label: string;
  moves: string;
  /** What the gaps are against: their CV, or the job before. */
  gapsNote: string;
  steps: PdfPathStep[];
};

export type PdfPathSummaryPage = {
  kind: 'path-summary';
  pageLabel: string;
  preparedFor: string;
  headline: string;
  subtitle: string;
  chosenTitle: string;
  chosen: PdfPathBlock | null;
  chosenEmpty: string;
  topTitle: string;
  top: { route: string; tone: PathRatingLabel; label: string; endPay: string }[];
  footer: string;
};

export type PdfPathKeptPage = {
  kind: 'path-kept';
  pageLabel: string;
  title: string;
  kept: PdfPathBlock[];
  empty: string | null;
  footer: string;
};

/** One line of the chosen path's plan in the PDF (openspec paths-dive). */
export type PdfPlanItem =
  | {
      kind: 'move';
      /** "Move 2 of 4: Lead analyst". */
      title: string;
      roughTime: string;
      /** The move started on an earlier page. */
      continued: boolean;
    }
  | {
      kind: 'action';
      type: PathActionType;
      typeLabel: string;
      /** "Start here" on the path's first action. */
      start: string | null;
      summary: string;
      detail: string;
      /** "4 to 8 weeks · Medium effort". */
      meta: string;
      /** "Closes: budgeting, stakeholder management", or null. */
      gaps: string | null;
    }
  | { kind: 'watch-out'; label: string; title: string; detail: string }
  /** The route's moves a part-planned plan doesn't cover yet (openspec paths-dive-length). */
  | { kind: 'unplanned'; title: string; detail: string };

export type PdfPathPlanPage = {
  kind: 'path-plan';
  pageLabel: string;
  /** The plan's title and rough total time, on its first page only. */
  intro: { title: string; totalTime: string; note: string } | null;
  items: PdfPlanItem[];
  /** Added to a move's heading repeated at the top of a page: "(continued)". */
  continued: string;
  footer: string;
};

export type PathReportPdfLayout = {
  style: ReportStyle;
  brand: string;
  /** The chosen path and top five, then the chosen path's plan (if dived), then kept paths. */
  pages: [PdfPathSummaryPage, ...PdfPathPlanPage[], PdfPathKeptPage];
};

/**
 * How the plan pages are filled: the room between the header and the footer, and a generous guess
 * at each item's height, so the drawn page (`server/utils/reports/pdf.ts`, which wraps by real text
 * widths) and the preview never run past the footer. Points, on A4.
 */
export const PATH_PLAN_PDF = {
  /** Room for items between the page header and the footer. */
  pageHeight: 690,
  /** The plan's title and total time, on its first page. */
  introHeight: 74,
  moveHeight: 34,
  /** Characters a line holds, kept low: Helvetica 9pt fits about 100 across the card. */
  lineChars: 85,
  lineHeight: 12,
  /** An item's fixed parts: its padding, the summary or title line, the time and effort line. */
  actionBase: 46,
  watchOutBase: 30,
  /** Between items. */
  gap: 8
} as const;

const linesOf = (text: string): number =>
  Math.max(1, Math.ceil([...text].length / PATH_PLAN_PDF.lineChars));

/** The height a plan item is given on the page (a generous guess, see `PATH_PLAN_PDF`). */
export const planItemHeight = (item: PdfPlanItem): number => {
  const { lineHeight, gap } = PATH_PLAN_PDF;
  if (item.kind === 'move') {
    return PATH_PLAN_PDF.moveHeight + gap;
  }
  if (item.kind === 'watch-out' || item.kind === 'unplanned') {
    return (
      PATH_PLAN_PDF.watchOutBase +
      (linesOf(item.title) - 1 + linesOf(item.detail)) * lineHeight +
      gap
    );
  }
  return (
    PATH_PLAN_PDF.actionBase +
    (linesOf(item.summary) - 1 + linesOf(item.detail) + (item.gaps ? linesOf(item.gaps) : 0)) *
      lineHeight +
    gap
  );
};

/**
 * The plan's items split into pages. A page never ends on a move's heading, and a page that
 * starts part-way through a move repeats its heading, marked continued.
 */
export const paginatePlanItems = (items: readonly PdfPlanItem[]): PdfPlanItem[][] => {
  const pages: PdfPlanItem[][] = [];
  let page: PdfPlanItem[] = [];
  let room = PATH_PLAN_PDF.pageHeight - PATH_PLAN_PDF.introHeight;
  let move: Extract<PdfPlanItem, { kind: 'move' }> | null = null;
  const newPage = (): void => {
    pages.push(page);
    page = [];
    room = PATH_PLAN_PDF.pageHeight;
  };
  items.forEach((item, index) => {
    const next = items[index + 1];
    // a heading travels with the item after it
    const height = planItemHeight(item) + (item.kind === 'move' && next ? planItemHeight(next) : 0);
    if (height > room && page.some((entry) => entry.kind !== 'move')) {
      newPage();
      if (item.kind !== 'move' && item.kind !== 'unplanned' && move) {
        const heading: PdfPlanItem = { ...move, continued: true };
        page.push(heading);
        room -= planItemHeight(heading);
      }
    }
    if (item.kind === 'move') {
      move = item;
    }
    page.push(item);
    room -= planItemHeight(item);
  });
  if (page.length) {
    pages.push(page);
  }
  return pages;
};

export type PathReportPdfOptions = Omit<ReportPdfOptions, 'includePast' | 'formatDate'> & {
  /** Pay in the report's currency ("£41,000"). */
  formatPay: (amount: number) => string;
};

/**
 * A plan's rough time in its report and PDF: for the whole path, or on a part plan (openspec
 * paths-dive-length) for the moves planned and how many of the route's moves those are, in the
 * plan page's own words.
 */
export const pathPlanTotalTime = (
  t: Translate,
  plan: Pick<ReportPathPlan, 'plan' | 'plannedMoves' | 'totalMoves'>
): string =>
  plan.plannedMoves < plan.totalMoves
    ? `${t('account.paths.dive.plan.total-part', { time: plan.plan.totalTime })} · ${t(
        'account.paths.dive.plan.covers',
        { planned: plan.plannedMoves, total: plan.totalMoves }
      )}`
    : t('account.reports.path.plan.total-time', { time: plan.plan.totalTime });

/** A kept path that is also the chosen path shows once, under the chosen path. */
export const keptPathsBesidesChosen = (
  kept: readonly CareerPathView[],
  chosen: CareerPathView | null
): CareerPathView[] => {
  const chosenKey = chosen?.steps.map((step) => step.soc).join('>');
  return kept.filter((path) => path.steps.map((step) => step.soc).join('>') !== chosenKey);
};

/**
 * The chosen path's plan as PDF items, every move in order (openspec paths-dive). `titles` is the
 * whole route's jobs, so a part-planned plan counts its moves against the route, and ends with
 * the moves it doesn't cover yet (openspec paths-dive-length).
 */
const planItems = (plan: PathDivePlan, titles: readonly string[], t: Translate): PdfPlanItem[] => {
  const D = 'account.paths.dive';
  let first = true;
  const total = Math.max(titles.length, plan.moves.length);
  const planned = plan.moves.flatMap((move, index): PdfPlanItem[] => [
    {
      kind: 'move',
      title: t(`${R}.path.plan.move`, {
        n: index + 1,
        total,
        job: titles[index] ?? move.soc
      }),
      roughTime: t(`${R}.path.plan.rough-time`, { time: move.roughTime }),
      continued: false
    },
    ...move.actions.map((action): PdfPlanItem => {
      const start = first ? t(`${D}.start-here`) : null;
      first = false;
      return {
        kind: 'action',
        type: action.type,
        typeLabel: t(`${D}.type.${action.type}`),
        start,
        summary: action.summary,
        detail: action.detail,
        meta: t(`${R}.path.plan.meta`, {
          time: action.time,
          effort: t(`${D}.effort.${action.effort}`)
        }),
        gaps: action.skillGapsClosed.length
          ? t(`${R}.path.plan.closes`, { gaps: action.skillGapsClosed.join(', ') })
          : null
      };
    }),
    ...move.watchOuts.map((watchOut): PdfPlanItem => ({
      kind: 'watch-out',
      label: t(`${D}.watch-out`),
      title: watchOut.title,
      detail: watchOut.detail
    }))
  ]);
  const unplanned = titles.slice(plan.moves.length);
  if (!unplanned.length) {
    return planned;
  }
  const from = plan.moves.length + 1;
  return [
    ...planned,
    {
      kind: 'unplanned',
      title: t(`${R}.path.plan.unplanned-title`, { from, total }, unplanned.length),
      detail: t(`${R}.path.plan.unplanned-detail`, { jobs: unplanned.join(' → ') })
    }
  ];
};

/**
 * A Define Your Path report's PDF: the chosen path and top five; then the chosen path's plan, on
 * as many pages as it needs, when they dived it; then the paths they kept. Plans on other kept
 * paths stay on the report page only (openspec paths-dive).
 */
export const pathReportPdfLayout = (
  detail: DefineYourPathReportDetail,
  options: PathReportPdfOptions,
  t: Translate
): PathReportPdfLayout => {
  const P = `${R}.path`;
  const chosenPlan = detail.chosenPath ? detail.chosenPlan : null;
  const planPages = chosenPlan
    ? paginatePlanItems(
        planItems(
          chosenPlan.plan,
          detail.chosenPath!.steps.map((step) => step.title),
          t
        )
      )
    : [];
  const total = 2 + planPages.length;
  const pageLabel = (page: number): string => t(`${P}.pdf.page-label`, { page, total });
  const pay = (amount: number | null): string =>
    amount === null ? t(`${P}.pdf.no-pay`) : options.formatPay(amount);
  const route = (path: CareerPathView): string =>
    [detail.jobGroupTitle, ...path.steps.map((step) => step.title)].join(' → ');

  const block = (path: CareerPathView, gapsMax: number): PdfPathBlock => {
    const gapsAlong = pathSkillGaps(
      { soc: detail.socCode, title: detail.jobGroupTitle },
      path.steps,
      detail.essentialSkills,
      detail.cvMatchedSkillIds
    );
    const mode = detail.cvMatchedSkillIds?.length ? 'cv' : 'job';
    const steps = path.steps.map((step, index): PdfPathStep => {
      const result = gapsAlong[index]!;
      const gaps = result.gaps.map((gap) => gap.l);
      return {
        title: step.title,
        groupTitle: step.groupTitle,
        pay: pay(step.typicalPay),
        change:
          step.payChangePct === null
            ? null
            : t(`${P}.pdf.change`, {
                sign: step.payChangePct > 0 ? '+' : step.payChangePct < 0 ? '−' : '',
                pct: Math.round(Math.abs(step.payChangePct) * 100)
              }),
        requirement: step.hardRequirements?.length ? t(`${P}.pdf.requirement`) : null,
        gaps: result.noListedSkills
          ? [t(`${P}.gaps.none-listed`)]
          : gaps.length
            ? gaps.slice(0, gapsMax)
            : [
                t(result.mode === 'cv' ? `${P}.gaps.none-cv` : `${P}.gaps.none-job`, {
                  job: result.fromTitle
                })
              ],
        gapsMore:
          gaps.length > gapsMax ? t(`${P}.gaps.more`, { count: gaps.length - gapsMax }) : null
      };
    });
    return {
      tone: path.label,
      label: t(`account.paths.rating.${path.label}`),
      moves: t(`account.paths.moves`, { count: path.steps.length }, path.steps.length),
      gapsNote: t(mode === 'cv' ? `${P}.gaps.cv-note` : `${P}.gaps.job-note`),
      steps
    };
  };

  const kept = keptPathsBesidesChosen(detail.keptPaths, detail.chosenPath);
  const summary: PdfPathSummaryPage = {
    kind: 'path-summary',
    pageLabel: pageLabel(1),
    preparedFor: options.name
      ? t(`${R}.pdf.prepared-for`, { name: options.name, date: options.date })
      : t(`${R}.pdf.prepared-on`, { date: options.date }),
    headline: t(`${P}.headline`),
    subtitle: detail.workAreaName
      ? t(`${P}.subtitle`, { job: detail.jobGroupTitle, area: detail.workAreaName })
      : t(`${P}.subtitle-no-area`, { job: detail.jobGroupTitle }),
    chosenTitle: t(`${P}.chosen-title`),
    chosen: detail.chosenPath ? block(detail.chosenPath, PATH_PDF_GAPS_MAX) : null,
    chosenEmpty: t(`${P}.chosen-empty`),
    topTitle: t(`${P}.top-title`),
    top: detail.topPaths.map((path) => ({
      route: route(path),
      tone: path.label,
      label: t(`account.paths.rating.${path.label}`),
      endPay: pay(path.endPay)
    })),
    footer: t(`${P}.pdf.footer-summary`)
  };
  const plans = planPages.map((items, index): PdfPathPlanPage => ({
    kind: 'path-plan',
    pageLabel: pageLabel(2 + index),
    intro:
      index === 0
        ? {
            title: t(`${P}.plan.title`),
            totalTime: pathPlanTotalTime(t, chosenPlan!),
            note: chosenPlan!.plan.totalTimeNote
          }
        : null,
    items,
    continued: t(`${P}.plan.continued`),
    footer: t(`${P}.pdf.footer-plan`)
  }));
  const keptPage: PdfPathKeptPage = {
    kind: 'path-kept',
    pageLabel: pageLabel(total),
    title: t(`${P}.kept-title`),
    kept: kept.map((path) => block(path, PATH_PDF_KEPT_GAPS_MAX)),
    // a kept path that is also the chosen one is on page 1: say so, rather than "none kept"
    empty: kept.length
      ? null
      : t(detail.keptPaths.length ? `${P}.kept-is-chosen` : `${P}.kept-empty`),
    footer: t(`${P}.pdf.footer-kept`)
  };
  return { style: options.style, brand: t(`${R}.brand`), pages: [summary, ...plans, keptPage] };
};
