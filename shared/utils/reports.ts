// The consumer report framework's shared shapes and rules (openspec report-framework): the
// stored report, what the pages get, the public link's view, and the pure maths the report
// dashboard, the PDF and the public page all draw from.
import type { ConsumerCountry, ConsumerCurrency } from './consumerAccount';
import type { CvScoreArea, CvScoreAreaId, CvScoreReason, CvScoreResult } from './cvScore';
import type { AiDepth } from './cvRead';
import type { ExperienceBand } from './experienceBand';
import type { PathCompareResult } from './pathCompare';
import type { PathDivePlan } from './pathDive';
import type { CareerPathView, EssentialSkillsSlice, PathRatingLabel } from './skills';

/** Every tool that makes a report: `cv_score` (5c) and `define_your_path` (6d-2b); the rest in 7–8. */
export const REPORT_TOOL_IDS = [
  'cv_score',
  'define_your_path',
  'climb_job_title',
  'climb_job_advert',
  'climb_interview_prep',
  'make_your_case'
] as const;
export type ReportToolId = (typeof REPORT_TOOL_IDS)[number];

/** The tools a user can make a report with today. */
export const LIVE_REPORT_TOOLS: readonly ReportToolId[] = ['cv_score', 'define_your_path'];

/** The filter chips on `/account/reports`: one per tool family, unbuilt ones disabled. */
export const REPORT_FILTERS = [
  { id: 'all', tools: REPORT_TOOL_IDS },
  { id: 'cv_score', tools: ['cv_score'] },
  { id: 'define_your_path', tools: ['define_your_path'] },
  {
    id: 'climb_the_ladder',
    tools: ['climb_job_title', 'climb_job_advert', 'climb_interview_prep']
  },
  { id: 'make_your_case', tools: ['make_your_case'] }
] as const satisfies readonly { id: string; tools: readonly ReportToolId[] }[];
export type ReportFilterId = (typeof REPORT_FILTERS)[number]['id'];

export const isReportFilterLive = (id: ReportFilterId): boolean =>
  id === 'all' ||
  REPORT_FILTERS.find((filter) => filter.id === id)!.tools.some((tool) =>
    LIVE_REPORT_TOOLS.includes(tool)
  );

export const reportMatchesFilter = (toolId: ReportToolId, filter: ReportFilterId): boolean =>
  (REPORT_FILTERS.find((entry) => entry.id === filter)?.tools as readonly string[]).includes(
    toolId
  );

/** The CV score report's fixed id: one per account (design 1). */
export const CV_SCORE_REPORT_ID = 'cv_score';

/** A Define Your Path report's id: one per unlocked tree (openspec paths-gaps-and-report). */
export const PATHS_REPORT_PREFIX = 'path_';
export const pathsReportId = (socCode: string): string => `${PATHS_REPORT_PREFIX}${socCode}`;

/** The job code a Define Your Path report id is for, or null for any other id. */
export const pathsReportSocCode = (id: string): string | null =>
  id.startsWith(PATHS_REPORT_PREFIX) && id.length > PATHS_REPORT_PREFIX.length
    ? id.slice(PATHS_REPORT_PREFIX.length)
    : null;

/** Bold: deep coloured cards with white text. Light: white cards with coloured icons. */
export const REPORT_STYLES = ['bold', 'light'] as const;
export type ReportStyle = (typeof REPORT_STYLES)[number];
export const DEFAULT_REPORT_STYLE: ReportStyle = 'bold';

export const isReportStyle = (value: unknown): value is ReportStyle =>
  (REPORT_STYLES as readonly unknown[]).includes(value);

/** A paid report holds its first version plus up to two regenerations. */
export const PAID_REPORT_MAX_REGENERATIONS = 2;

/** A public link id: 16 random bytes in base64url is 22 characters. */
export const PUBLIC_REPORT_ID_PATTERN = /^[A-Za-z0-9_-]{16,64}$/;

/** A report id in a URL: `cv_score` or a Firestore auto id. */
export const REPORT_ID_PATTERN = /^[A-Za-z0-9_-]{1,64}$/;

export type ReportSharing = {
  /** The public link is on. */
  enabled: boolean;
  /** The live link's id, or null while it's off; a new one each time it's turned on. */
  publicId: string | null;
  /** "Show my name" on the share image and public page: the display name, never the PDF name. */
  showName: boolean;
  enabledAt: string | null;
  /** The paid-report version the link shows; starts on the favourite. Always null for cv_score. */
  version: number | null;
  /**
   * Define Your Path: "Show typical end pay" on the share image and public page. Missing means
   * on (the default); only `false` hides it.
   */
  showPay?: boolean;
};

/** The share image and public page show the end job's typical pay unless it's turned off. */
export const sharingShowsPay = (sharing: Pick<ReportSharing, 'showPay'>): boolean =>
  sharing.showPay !== false;

export const defaultReportSharing = (): ReportSharing => ({
  enabled: false,
  publicId: null,
  showName: false,
  enabledAt: null,
  version: null
});

/** `consumer_accounts/{uid}/reports/{reportId}`, server only. */
export type ConsumerReport = {
  id: string;
  toolId: ReportToolId;
  /** A paid report's own title (its target); empty for cv_score, whose page names it. */
  title: string;
  subtitle: string | null;
  isPaid: boolean;
  paidCredits: number;
  paidDepth: AiDepth | null;
  maxRegenerations: number;
  versionCount: number;
  favouriteVersion: number;
  /** cv_score only: the career profile version it shows. The score itself stays there. */
  cvVersionNumber: number | null;
  /**
   * define_your_path only: the unlocked tree it shows (`path_unlocks/{pathSocCode}`). The chosen
   * and kept paths stay there, never copied here.
   */
  pathSocCode?: string | null;
  sharing: ReportSharing;
  createdAt: string;
  updatedAt: string;
};

/** The headline any report can show on its list row, its public page and its share image. */
export type ReportHeadline = {
  total: number;
  areas: { id: string; score: number; maxScore: number }[];
};

/** `consumer_accounts/{uid}/reports/{reportId}/versions/{version}`, paid reports only. */
export type ReportVersion = {
  version: number;
  depth: AiDepth | null;
  creditsSpent: number;
  tone: 'softer' | 'recommended' | 'bolder' | null;
  headline: ReportHeadline;
  payload: Record<string, unknown>;
  createdAt: string;
};

/** A row of `GET /api/account/reports`. */
export type ReportListItem = {
  id: string;
  toolId: ReportToolId;
  title: string;
  isPaid: boolean;
  paidCredits: number;
  paidDepth: AiDepth | null;
  versionCount: number;
  favouriteVersion: number;
  /** The headline total the list shows (the favourite's, for a paid report), or null. */
  total: number | null;
  shared: boolean;
  /** define_your_path only: how many paths they kept on the tree. */
  keptCount?: number;
  createdAt: string;
  /**
   * When the content last changed (made, a new version, a new score): the date the list shows
   * and sorts by. Sharing and the favourite don't move it.
   */
  updatedAt: string;
};

/** One earlier score for "Include my past scores": number only (older versions are trimmed). */
export type ReportPastScore = { version: number; total: number; scoredAt: string };

export type CvScoreReportDetail = {
  kind: 'cv_score';
  report: ReportListItem;
  sharing: ReportSharing;
  version: number;
  score: CvScoreResult;
  band: ExperienceBand;
  /** The saved job title, for the subtitle. Owner only: never on the public page. */
  jobTitle: string | null;
  /** Oldest first, the current score last. */
  pastScores: ReportPastScore[];
};

export type PaidReportDetail = {
  kind: 'paid';
  report: ReportListItem;
  sharing: ReportSharing;
  versions: ReportVersion[];
  regenerationsLeft: number;
};

/** A dived path's favourite plan on its report (openspec paths-dive). */
export type ReportPathPlan = {
  diveId: string;
  favouriteVersion: number;
  versionCount: number;
  plan: PathDivePlan;
  /** The moves the plan covers, and the route's (openspec paths-dive-length). */
  plannedMoves: number;
  totalMoves: number;
};

/**
 * A detailed comparison summary on its tree's report (openspec paths-compare): its favourite
 * version, in the order it was first asked for. On the report page only: never in the PDF, the
 * share image or the public link.
 */
export type ReportPathComparison = {
  compareId: string;
  routeAKey: string;
  routeBKey: string;
  endTitleA: string;
  endTitleB: string;
  favouriteVersion: number;
  versionCount: number;
  result: PathCompareResult;
};

/** A Define Your Path report, read live from the tree's unlock and the job's stored paths. */
export type DefineYourPathReportDetail = {
  kind: 'define_your_path';
  report: ReportListItem;
  sharing: ReportSharing;
  socCode: string;
  country: ConsumerCountry;
  currency: ConsumerCurrency;
  workAreaName: string | null;
  /** The saved job title. Owner only: never on the public page or share image. */
  jobTitle: string | null;
  jobGroupTitle: string;
  userPay: number | null;
  /** The report's tree is their job group now; false once they've moved to another. */
  isCurrentJobGroup: boolean;
  chosenPath: CareerPathView | null;
  /** The chosen end job's official national typical pay, the only pay a share may show. */
  chosenEndNationalPay: number | null;
  /** Kept paths, oldest first (at most `MAX_KEPT_PATHS`). */
  keptPaths: CareerPathView[];
  /** The job's free five, as a short list. */
  topPaths: CareerPathView[];
  essentialSkills: EssentialSkillsSlice;
  cvMatchedSkillIds: string[] | null;
  /**
   * The chosen path's plan, its favourite version, when they dived it: on the page and in the
   * PDF. Owner only: never on the public page or share image.
   */
  chosenPlan: ReportPathPlan | null;
  /**
   * The other dived kept paths' plans, by `routeKey`: readable on the page only, never in the PDF.
   * Owner only, like `chosenPlan`.
   */
  keptPlans: Record<string, ReportPathPlan>;
  /** `routeKey`s of kept paths kept by a plan or a comparison: they have no Remove. */
  paidKeptKeys: string[];
  /** Saved detailed comparison summaries, newest first. Page only, owner only. */
  comparisons: ReportPathComparison[];
};

export type ReportDetailResponse =
  CvScoreReportDetail | PaidReportDetail | DefineYourPathReportDetail;

/** What `PATCH /api/account/reports/[id]` takes. */
export type ReportSharingPatch = {
  publicEnabled?: boolean;
  showName?: boolean;
  favouriteVersion?: number;
  sharedVersion?: number;
  /** define_your_path only: "Show typical end pay". */
  showPay?: boolean;
};

/** A body for `PATCH /api/account/reports/[id]`, or null when it isn't one. */
export const parseReportSharingPatch = (value: unknown): ReportSharingPatch | null => {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return null;
  }
  const body = value as Record<string, unknown>;
  const known = ['publicEnabled', 'showName', 'favouriteVersion', 'sharedVersion', 'showPay'];
  const keys = Object.keys(body);
  if (keys.length === 0 || keys.some((key) => !known.includes(key))) {
    return null;
  }
  const isVersion = (entry: unknown): entry is number =>
    typeof entry === 'number' && Number.isInteger(entry) && entry >= 1 && entry <= 10;
  const patch: ReportSharingPatch = {};
  for (const key of ['publicEnabled', 'showName', 'showPay'] as const) {
    if (key in body) {
      if (typeof body[key] !== 'boolean') {
        return null;
      }
      patch[key] = body[key];
    }
  }
  for (const key of ['favouriteVersion', 'sharedVersion'] as const) {
    if (key in body) {
      if (!isVersion(body[key])) {
        return null;
      }
      patch[key] = body[key];
    }
  }
  return patch;
};

/** The signed-out public page's whole payload: headline results only (5c decisions). */
export type PublicHeadlineView = {
  toolId: Exclude<ReportToolId, 'define_your_path'>;
  scoredAt: string;
  who: { showName: boolean; displayName: string | null };
  total: number;
  areas: { id: string; score: number; maxScore: number }[];
};

/** One job on a shared route: its official job-group names only, never the user's own title. */
export type PublicPathJob = { title: string; groupTitle: string };

/**
 * A shared Define Your Path report: the chosen path's route, rating and, unless turned off, the
 * end job's official national typical pay (6d-2b decisions). Never the user's own salary, pay
 * gain, job title, CV skills, skill gaps, kept paths or PDF name.
 */
export type PublicPathView = {
  toolId: 'define_your_path';
  scoredAt: string;
  who: { showName: boolean; displayName: string | null };
  country: ConsumerCountry;
  currency: ConsumerCurrency;
  /** Where the route starts: their job group, by its official name. */
  start: PublicPathJob;
  /** The chosen path, or null when none is chosen yet. */
  path: { steps: PublicPathJob[]; label: PathRatingLabel } | null;
  /** The end job's national typical pay; null when hidden or not published. */
  endPay: number | null;
};

export type PublicReportView = PublicHeadlineView | PublicPathView;

/**
 * The public view, built field by field so nothing else can slip through: no reasons, tips,
 * CV details, job title, band, pay, PDF name, uid or report id.
 */
export const toPublicReportView = (input: {
  toolId: Exclude<ReportToolId, 'define_your_path'>;
  scoredAt: string;
  showName: boolean;
  displayName: string | null;
  total: number;
  areas: readonly { id: string; score: number; maxScore: number }[];
}): PublicHeadlineView => ({
  toolId: input.toolId,
  scoredAt: input.scoredAt,
  who: {
    showName: input.showName,
    displayName: input.showName ? input.displayName : null
  },
  total: input.total,
  areas: input.areas.map((area) => ({ id: area.id, score: area.score, maxScore: area.maxScore }))
});

/** A shared Define Your Path report's view, built field by field like `toPublicReportView`. */
export const toPublicPathView = (input: {
  scoredAt: string;
  showName: boolean;
  displayName: string | null;
  showPay: boolean;
  country: ConsumerCountry;
  currency: ConsumerCurrency;
  start: PublicPathJob;
  path: { steps: readonly PublicPathJob[]; label: PathRatingLabel } | null;
  endNationalPay: number | null;
}): PublicPathView => ({
  toolId: 'define_your_path',
  scoredAt: input.scoredAt,
  who: { showName: input.showName, displayName: input.showName ? input.displayName : null },
  country: input.country,
  currency: input.currency,
  start: { title: input.start.title, groupTitle: input.start.groupTitle },
  path: input.path
    ? {
        steps: input.path.steps.map((step) => ({ title: step.title, groupTitle: step.groupTitle })),
        label: input.path.label
      }
    : null,
  endPay: input.showPay && input.path ? input.endNationalPay : null
});

/** The list headline of a CV score. */
export const cvScoreHeadline = (score: CvScoreResult): ReportHeadline => ({
  total: score.total,
  areas: score.areas.map((area) => ({ id: area.id, score: area.score, maxScore: area.maxScore }))
});

// ---- The report dashboard's maths ----

export type AreaStrength = 'strong' | 'good' | 'grow';

/** Strong at 85% or more, Good at 70% or more, Room to grow below (5c decisions). */
export const areaStrength = (score: number, maxScore: number): AreaStrength => {
  if (maxScore <= 0) {
    return 'grow';
  }
  const share = score / maxScore;
  return share >= 0.85 ? 'strong' : share >= 0.7 ? 'good' : 'grow';
};

export type SplitBarSegment =
  { kind: 'earned'; points: number } | { kind: 'missed'; points: number; reasonId: string | null };

/**
 * An area's bar: points earned, then one block per reason that lost points, then any points no
 * reason explains (there shouldn't be any). Always adds up to the area's maximum.
 */
export const splitBarSegments = (
  area: Pick<CvScoreArea, 'score' | 'maxScore' | 'reasons'>
): SplitBarSegment[] => {
  const max = Math.max(0, area.maxScore);
  const earned = Math.min(max, Math.max(0, area.score));
  const segments: SplitBarSegment[] = earned > 0 ? [{ kind: 'earned', points: earned }] : [];
  let left = max - earned;
  for (const reason of area.reasons) {
    const points = Math.min(left, Math.max(0, reason.pointsLost));
    if (points > 0) {
      segments.push({ kind: 'missed', points, reasonId: reason.id });
      left -= points;
    }
  }
  if (left > 0) {
    segments.push({ kind: 'missed', points: left, reasonId: null });
  }
  return segments;
};

export type CvScoreVerdict = 'strong' | 'good' | 'fair' | 'grow';

/** The one-line verdict under the gauge. */
export const cvScoreVerdict = (total: number): CvScoreVerdict =>
  total >= 85 ? 'strong' : total >= 70 ? 'good' : total >= 50 ? 'fair' : 'grow';

export type CvScoreAtAGlance = {
  strongest: { id: CvScoreAreaId; score: number; maxScore: number } | null;
  mostToGain: { id: CvScoreAreaId; missed: number } | null;
  /** What the three best fixes are worth, and the score they would make. */
  bestFixes: { gain: number; projected: number };
};

/** The "At a glance" row: the strongest area, the area with most to gain, the fixes' worth. */
export const cvScoreAtAGlance = (score: CvScoreResult): CvScoreAtAGlance => {
  const areas = score.areas.filter((area) => area.maxScore > 0);
  const strongest = areas.reduce<CvScoreArea | null>(
    (best, area) =>
      !best || area.score / area.maxScore > best.score / best.maxScore ? area : best,
    null
  );
  const gainer = areas.reduce<CvScoreArea | null>(
    (best, area) =>
      area.maxScore - area.score > (best ? best.maxScore - best.score : 0) ? area : best,
    null
  );
  const fixes = topFixReasons(score);
  const gain = fixes.reduce((acc, fix) => acc + fix.reason.pointsLost, 0);
  return {
    strongest: strongest
      ? { id: strongest.id, score: strongest.score, maxScore: strongest.maxScore }
      : null,
    mostToGain: gainer ? { id: gainer.id, missed: gainer.maxScore - gainer.score } : null,
    bestFixes: { gain, projected: Math.min(100, score.total + gain) }
  };
};

/** The three best fixes' reasons, in order, with their area. */
export const topFixReasons = (
  score: CvScoreResult
): { area: CvScoreAreaId; reason: CvScoreReason }[] =>
  score.topFixes.flatMap((id) => {
    for (const area of score.areas) {
      const reason = area.reasons.find((entry) => entry.id === id);
      if (reason) {
        return [{ area: area.id, reason }];
      }
    }
    return [];
  });

/** The change since the score before, or null when there's no earlier score. */
export const scoreChange = (
  pastScores: readonly ReportPastScore[]
): { change: number; previous: ReportPastScore } | null => {
  if (pastScores.length < 2) {
    return null;
  }
  const current = pastScores[pastScores.length - 1]!;
  const previous = pastScores[pastScores.length - 2]!;
  return { change: current.total - previous.total, previous };
};

// ---- Area looks: one icon and colour each, reused by later reports' areas ----

export type ReportAreaStyle = {
  /** A lucide-vue-next icon name. */
  icon: 'Trophy' | 'FileText' | 'Sparkles' | 'Calendar' | 'Eye';
  /** Light: the icon pill's background and colour. */
  tint: [string, string];
  /** Bold: the card's gradient (screen) and, its middle stop, the PDF's solid colour. */
  grad: [string, string, string];
};

export const REPORT_AREA_STYLES: Record<CvScoreAreaId, ReportAreaStyle> = {
  achievements: {
    icon: 'Trophy',
    tint: ['#f8edc9', '#b45309'],
    grad: ['#b45309', '#92400e', '#78350f']
  },
  completeness: {
    icon: 'FileText',
    tint: ['#e6eff8', '#245480'],
    grad: ['#2c699d', '#245480', '#1e3a5f']
  },
  skills: {
    icon: 'Sparkles',
    tint: ['#cef9f6', '#146b71'],
    grad: ['#14868d', '#146b71', '#16464b']
  },
  timeline: {
    icon: 'Calendar',
    tint: ['#ede9fe', '#6d28d9'],
    grad: ['#7c3aed', '#6d28d9', '#4c1d95']
  },
  readability: {
    icon: 'Eye',
    tint: ['#ddfbe7', '#177e3c'],
    grad: ['#15803d', '#166534', '#14532d']
  }
};

/** The style of an area id, falling back to Skills' teal for an id this table doesn't know. */
export const reportAreaStyle = (id: string): ReportAreaStyle =>
  REPORT_AREA_STYLES[id as CvScoreAreaId] ?? REPORT_AREA_STYLES.skills;
