import { describe, expect, it } from 'vitest';
import type { CvScoreArea } from '../cvScore';
import { areaHighlightLines, highlightMessage, reasonMessages } from '../cvScoreMessages';
import type { Translate } from '../cvScoreMessages';

const t: Translate = (key, named = {}, plural) =>
  `${key}${JSON.stringify(named)}${plural === undefined ? '' : `#${plural}`}`;

const area = (overrides: Partial<CvScoreArea>): CvScoreArea =>
  ({ id: 'skills', score: 10, maxScore: 20, reasons: [], ...overrides }) as CvScoreArea;

describe('reasonMessages', () => {
  it('names where a spelling slip is, by item or by place', () => {
    const reason = {
      id: 'r',
      code: 'readability_spelling',
      pointsLost: 1,
      params: { where: 'summary', item: '' }
    } as const;
    expect(reasonMessages(reason as never, t).text).toContain(
      '"where":"account.cv-score.where.summary{}"'
    );
    expect(
      reasonMessages({ ...reason, params: { where: 'summary', item: 'Acme' } } as never, t).text
    ).toContain('"where":"Acme"');
  });

  it('uses the general tip when no skills are named, and plurals by count', () => {
    expect(
      reasonMessages(
        { id: 'r', code: 'skills_below_expectations', pointsLost: 1, params: {} } as never,
        t
      ).tip
    ).toContain('tip-general');
    expect(
      reasonMessages(
        {
          id: 'r',
          code: 'skills_below_expectations',
          pointsLost: 1,
          params: { skills: 'SQL' }
        } as never,
        t
      ).tip
    ).toContain('.tip{');
    expect(
      reasonMessages(
        { id: 'r', code: 'skills_listed_only', pointsLost: 1, params: { count: 2 } } as never,
        t
      ).text
    ).toMatch(/#2$/);
  });
});

describe('highlight lines', () => {
  it('plurals a highlight that carries a count', () => {
    expect(highlightMessage({ id: 'h', code: 'skills_matched', params: { count: 3 } }, t)).toMatch(
      /#3$/
    );
    expect(highlightMessage({ id: 'h', code: 'timeline_all_dated', params: {} }, t)).toBe(
      'account.cv-score.highlights.timeline_all_dated{}'
    );
  });

  it('uses the stored highlights when there are some', () => {
    expect(
      areaHighlightLines(
        area({ highlights: [{ id: 'h', code: 'skills_shown', params: { skills: 'SQL' } }] }),
        t
      )
    ).toEqual(['account.cv-score.highlights.skills_shown{"skills":"SQL"}']);
  });

  it('falls back to the points alone for a score counted before highlights', () => {
    expect(areaHighlightLines(area({ score: 20 }), t)).toEqual([
      'account.cv-score.highlights.fallback-full{"area":"account.cv-score.areas.names.skills{}"}'
    ]);
    expect(areaHighlightLines(area({}), t)).toEqual([
      'account.cv-score.highlights.fallback-earned{"score":10,"max":20}'
    ]);
    expect(areaHighlightLines(area({ score: 0 }), t)).toEqual([]);
    expect(areaHighlightLines(area({ score: 0, maxScore: 0 }), t)).toEqual([]);
  });
});
