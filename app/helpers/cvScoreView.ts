// What the CV score page (openspec cv-score) shows, worked out from the versions and the score
// state the list returns: which score to show, which banner, whether the checklist comes first,
// the text of each reason, the three best fixes and the history. Pure, so the page stays markup.
import type { CvScoreMeta, CvVersion } from '~~/shared/utils/cvConfirm';
import { fullCvScore } from '~~/shared/utils/cvScore';
import type {
  CvQuickQuestion,
  CvScoreArea,
  CvScoreAreaId,
  CvScoreReason,
  CvScoreResult
} from '~~/shared/utils/cvScore';
import type { SavedCv } from '~~/shared/utils/cvUpload';

export { reasonMessages } from '~~/shared/utils/cvScoreMessages';
export type { Translate } from '~~/shared/utils/cvScoreMessages';

export type ScorePageBanner = 'cap' | 'down' | 'rules' | null;

export type ScorePageView = {
  latest: CvVersion | null;
  /** The version whose full breakdown is shown: the latest, else the last one scored in full. */
  shown: CvVersion | null;
  score: CvScoreResult | null;
  banner: ScorePageBanner;
  /** The latest version waits for the user's consent (saved before 3b). */
  needsConsent: boolean;
  /** The checklist comes before the results. */
  showChecklist: boolean;
  /** In-place answers apply: the shown score is the latest version's. */
  answerable: boolean;
};

/** Which score, banner and step the page shows. */
export const scorePageView = (
  versions: readonly CvVersion[],
  meta: CvScoreMeta | null
): ScorePageView => {
  const latest = versions[0] ?? null;
  const shown = versions.find((version) => fullCvScore(version.score)) ?? null;
  const score = fullCvScore(shown?.score);
  const answerable = !!latest && shown === latest && latest.scoreStatus === 'scored';
  const status = latest?.scoreStatus ?? null;
  const banner: ScorePageBanner =
    status === 'cap_reached'
      ? 'cap'
      : status === 'ai_unavailable'
        ? 'down'
        : meta?.rulesUpdated && answerable
          ? 'rules'
          : null;
  return {
    latest,
    shown,
    score,
    banner,
    needsConsent: status === 'consent_required',
    showChecklist:
      answerable && score?.checklistCompleted === false && !!meta?.checklistCandidates.length,
    answerable
  };
};

/** The job the profile is scored as: the current line of work's matched group, if it has one. */
export const scoredJob = (version: CvVersion): string | null => {
  const soc = version.experience.currentSoc;
  return (
    version.profile.roles.find((role) => soc && role.socCode === soc && role.matchedRole)
      ?.matchedRole ?? null
  );
};

export type ScoreFix = { reason: CvScoreReason; area: CvScoreAreaId };

/** "Your three best fixes", in the order the score ranked them. */
export const bestFixes = (score: CvScoreResult): ScoreFix[] => {
  const byId = new Map(
    score.areas.flatMap((area) =>
      area.reasons.map((reason) => [reason.id, { reason, area: area.id }])
    )
  );
  return score.topFixes.flatMap((id) => byId.get(id) ?? []);
};

/** Points the best fixes could add. */
export const fixPoints = (fixes: readonly ScoreFix[]): number =>
  fixes.reduce((total, fix) => total + fix.reason.pointsLost, 0);

/** An area's reasons, points first, then the tips that cost nothing. */
export const areaReasons = (area: CvScoreArea): CvScoreReason[] =>
  [...area.reasons].sort((a, b) => b.pointsLost - a.pointsLost);

export type HistoryRow = {
  version: number;
  createdAt: string;
  total: number | null;
  rulesVersion: number | null;
  /** Why there's no number: saved before scoring, waiting for next month, or not scored yet. */
  state: 'scored' | 'before-scoring' | 'next-month' | 'not-scored-yet' | 'not-scored';
  current: boolean;
};

/** "Your scores over time": the number only, newest first. */
export const scoreHistory = (versions: readonly CvVersion[]): HistoryRow[] =>
  versions.map((version, index) => ({
    version: version.version,
    createdAt: version.createdAt,
    total: version.score?.total ?? null,
    rulesVersion: version.score?.rulesVersion ?? null,
    state: version.score
      ? 'scored'
      : version.scoreStatus === null
        ? 'before-scoring'
        : index > 0
          ? // only the latest version is ever scored: an older one stays unscored
            'not-scored'
          : version.scoreStatus === 'cap_reached'
            ? 'next-month'
            : 'not-scored-yet',
    current: index === 0 && !!version.score
  }));

/** The score ring's arc: the share of the circle left unfilled, as a dash offset. */
export const ringOffset = (total: number, circumference: number): number =>
  Number((circumference * (1 - Math.min(100, Math.max(0, total)) / 100)).toFixed(1));

// ---- The dashboard (openspec dashboard) ----

export type DashboardScore = {
  /** The newest version with a score: the latest, or the last scored when it is unscored. */
  version: CvVersion;
  total: number;
  /** Its full breakdown, or null when only the number was kept. */
  full: CvScoreResult | null;
};

/** The score the dashboard shows, or null before anything is scored. */
export const dashboardScore = (versions: readonly CvVersion[]): DashboardScore | null => {
  const version = versions.find((item) => item.score);
  return version?.score
    ? { version, total: version.score.total, full: fullCvScore(version.score) }
    : null;
};

/** "+6 since Version 2": the shown score against the next earlier scored version. */
export const scoreDelta = (
  versions: readonly CvVersion[]
): { delta: number; previousVersion: number } | null => {
  const index = versions.findIndex((item) => item.score);
  const current = versions[index]?.score;
  const previous = index < 0 ? undefined : versions.slice(index + 1).find((item) => item.score);
  return current && previous?.score
    ? { delta: current.total - previous.score.total, previousVersion: previous.version }
    : null;
};

const QUICK = 'account.consumer.home.quick-questions.ask';

/** A quick question's words: the question, what answering gives, and a short form for a list. */
export const quickQuestionPrompt = (
  question: CvQuickQuestion,
  t: Translate
): { prompt: string; hint: string; label: string } => {
  const { code, params } = question.reason;
  const named = { text: String(params.text ?? '') };
  return {
    prompt: t(`${QUICK}.${code}.prompt`, named),
    hint: t(`${QUICK}.${code}.hint`, named),
    label: t(`${QUICK}.${code}.label`, named)
  };
};

/** Where "Score a saved CV" goes when there's no career profile yet but CVs are saved (the
 *  1 Jan 2027 walkthrough: the score card offered only an upload). One CV: its own page to read
 *  it, or, once read, the profile form filled from that read, where saving scores it. Several:
 *  the list, to choose one. None: nothing to offer. */
export const savedCvScoreLink = (
  cvs: SavedCv[]
): { path: string; query?: { cv: string } } | null => {
  const [only] = cvs;
  if (!only) {
    return null;
  }
  if (cvs.length > 1) {
    return { path: '/account/cvs' };
  }
  return { path: only.read ? '/account/profile' : '/account/cvs', query: { cv: only.id } };
};

/** The CV score card's free scored saves this month (openspec account-navigation: moved from the
 *  dashboard's "What next", so the card says it once). Only once a version has been scored, and not
 *  while the latest waits for consent or the cap notice already gives the date it comes back; the
 *  card needs the usage to say anything. `left` 0 means "none until `resetsAt`". */
export const scoredSavesLeft = (
  versions: CvVersion[],
  meta: CvScoreMeta | null
): { left: number; resetsAt: string } | null => {
  const latest = versions[0];
  if (
    !latest ||
    !meta ||
    latest.scoreStatus === 'consent_required' ||
    latest.scoreStatus === 'cap_reached' ||
    !versions.some((version) => version.score)
  ) {
    return null;
  }
  const { used, limit, resetsAt } = meta.scoreUsage;
  return { left: Math.max(0, limit - used), resetsAt };
};
