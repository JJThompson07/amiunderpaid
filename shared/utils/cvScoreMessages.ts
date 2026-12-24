// A CV score reason's wording (openspec cv-score), shared by the score page, the report page and
// the server-built PDF (openspec report-framework), so each says the same thing.
import type { CvScoreArea, CvScoreHighlight, CvScoreReason } from './cvScore';

/** vue-i18n's `t`, with named values and an optional plural count. */
export type Translate = (
  key: string,
  named?: Record<string, string | number>,
  plural?: number
) => string;

const REASONS = 'account.cv-score.reasons';

/** A reason's text and tip, from its code and the facts it carries. */
export const reasonMessages = (
  reason: CvScoreReason,
  t: Translate
): { text: string; tip: string } => {
  const params = { ...reason.params };
  const base = `${REASONS}.${reason.code}`;
  switch (reason.code) {
    case 'readability_spelling':
    case 'readability_grammar':
      params.where = String(params.item || '') || t(`account.cv-score.where.${params.where}`);
      break;
    case 'skills_below_expectations':
      if (!params.skills) {
        return { text: t(`${base}.text`, params), tip: t(`${base}.tip-general`, params) };
      }
      break;
    case 'skills_listed_only':
    case 'readability_long_sentences':
      return {
        text: t(`${base}.text`, params, Number(params.count)),
        tip: t(`${base}.tip`, params)
      };
  }
  return { text: t(`${base}.text`, params), tip: t(`${base}.tip`, params) };
};

const HIGHLIGHTS = 'account.cv-score.highlights';

/** A highlight's ✓ line. */
export const highlightMessage = (highlight: CvScoreHighlight, t: Translate): string => {
  const count = typeof highlight.params.count === 'number' ? highlight.params.count : undefined;
  return count === undefined
    ? t(`${HIGHLIGHTS}.${highlight.code}`, highlight.params)
    : t(`${HIGHLIGHTS}.${highlight.code}`, highlight.params, count);
};

/**
 * An area's ✓ lines. A score counted before 5c that couldn't be recounted has none stored, so it
 * gets a careful line from its points alone: never a count it has no evidence for.
 */
export const areaHighlightLines = (area: CvScoreArea, t: Translate): string[] => {
  if (area.highlights) {
    return area.highlights.map((highlight) => highlightMessage(highlight, t));
  }
  const name = t(`account.cv-score.areas.names.${area.id}`);
  if (area.maxScore > 0 && area.score === area.maxScore) {
    return [t(`${HIGHLIGHTS}.fallback-full`, { area: name })];
  }
  return area.score > 0
    ? [t(`${HIGHLIGHTS}.fallback-earned`, { score: area.score, max: area.maxScore })]
    : [];
};
