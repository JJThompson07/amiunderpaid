import { describe, expect, it } from 'vitest';
import {
  areaStrength,
  cvScoreAtAGlance,
  cvScoreHeadline,
  cvScoreVerdict,
  defaultReportSharing,
  isReportFilterLive,
  isReportStyle,
  parseReportSharingPatch,
  PUBLIC_REPORT_ID_PATTERN,
  REPORT_AREA_STYLES,
  REPORT_FILTERS,
  reportAreaStyle,
  reportMatchesFilter,
  scoreChange,
  splitBarSegments,
  topFixReasons,
  toPublicReportView
} from '../reports';
import { CV_SCORE_AREAS } from '../cvScore';
import type { CvScoreArea, CvScoreResult } from '../cvScore';

const areaOf = (
  id: CvScoreArea['id'],
  score: number,
  maxScore: number,
  lost: number[] = []
): CvScoreArea => ({
  id,
  score,
  maxScore,
  reasons: lost.map((pointsLost, index) => ({
    id: `${id}:${index}`,
    code: 'achievements_role_no_results',
    pointsLost,
    params: {}
  }))
});

const result = (): CvScoreResult => ({
  total: 77,
  rulesVersion: 1,
  scoredAt: '2026-12-23T10:00:00.000Z',
  band: 'intermediate',
  strongestSkills: ['SQL'],
  skillsRatingMode: 'soc_list',
  checklistCompleted: true,
  topFixes: ['achievements:0', 'completeness:0', 'achievements:1'],
  areas: [
    areaOf('achievements', 22, 30, [5, 2, 1]),
    areaOf('completeness', 16, 20, [4]),
    areaOf('skills', 17, 20, [3]),
    areaOf('timeline', 12, 15, [3]),
    areaOf('readability', 10, 15, [3, 2])
  ]
});

describe('areaStrength', () => {
  it('is Strong at 85%, Good at 70%, Room to grow below', () => {
    expect(areaStrength(17, 20)).toBe('strong');
    expect(areaStrength(16, 20)).toBe('good');
    expect(areaStrength(14, 20)).toBe('good');
    expect(areaStrength(10, 15)).toBe('grow');
    expect(areaStrength(0, 0)).toBe('grow');
  });
});

describe('splitBarSegments', () => {
  it('splits earned points and one block per reason, adding up to the maximum', () => {
    const segments = splitBarSegments(areaOf('achievements', 22, 30, [5, 2, 1]));
    expect(segments).toEqual([
      { kind: 'earned', points: 22 },
      { kind: 'missed', points: 5, reasonId: 'achievements:0' },
      { kind: 'missed', points: 2, reasonId: 'achievements:1' },
      { kind: 'missed', points: 1, reasonId: 'achievements:2' }
    ]);
  });

  it('skips tips, fills points no reason explains, and never goes past the maximum', () => {
    const sum = (area: CvScoreArea): number =>
      splitBarSegments(area).reduce((acc, segment) => acc + segment.points, 0);
    const unexplained = areaOf('timeline', 10, 15, [0, 3]);
    expect(splitBarSegments(unexplained)).toEqual([
      { kind: 'earned', points: 10 },
      { kind: 'missed', points: 3, reasonId: 'timeline:1' },
      { kind: 'missed', points: 2, reasonId: null }
    ]);
    const over = areaOf('skills', 18, 20, [5]);
    expect(sum(over)).toBe(20);
    expect(splitBarSegments(areaOf('skills', 0, 0))).toEqual([]);
    expect(splitBarSegments(areaOf('skills', 0, 5, [5]))).toEqual([
      { kind: 'missed', points: 5, reasonId: 'skills:0' }
    ]);
  });
});

describe('cvScoreVerdict', () => {
  it('has four bands', () => {
    expect(cvScoreVerdict(90)).toBe('strong');
    expect(cvScoreVerdict(85)).toBe('strong');
    expect(cvScoreVerdict(77)).toBe('good');
    expect(cvScoreVerdict(50)).toBe('fair');
    expect(cvScoreVerdict(49)).toBe('grow');
  });
});

describe('cvScoreAtAGlance', () => {
  it('finds the strongest area, the most to gain and the three fixes worth', () => {
    expect(cvScoreAtAGlance(result())).toEqual({
      strongest: { id: 'skills', score: 17, maxScore: 20 },
      mostToGain: { id: 'achievements', missed: 8 },
      bestFixes: { gain: 11, projected: 88 }
    });
  });

  it('keeps the first area on a tie and caps the projection at 100', () => {
    const score: CvScoreResult = {
      ...result(),
      total: 98,
      topFixes: ['skills:0'],
      areas: [
        areaOf('skills', 10, 10),
        areaOf('timeline', 15, 15),
        areaOf('readability', 5, 10, [5])
      ]
    };
    expect(cvScoreAtAGlance(score)).toEqual({
      strongest: { id: 'skills', score: 10, maxScore: 10 },
      mostToGain: { id: 'readability', missed: 5 },
      bestFixes: { gain: 0, projected: 98 }
    });
    const full: CvScoreResult = { ...result(), total: 100, topFixes: [], areas: [] };
    expect(cvScoreAtAGlance(full)).toEqual({
      strongest: null,
      mostToGain: null,
      bestFixes: { gain: 0, projected: 100 }
    });
  });

  it('caps a projection over 100', () => {
    expect(cvScoreAtAGlance({ ...result(), total: 95 }).bestFixes.projected).toBe(100);
  });
});

describe('topFixReasons', () => {
  it('returns the fixes in order with their area, skipping unknown ids', () => {
    const score = { ...result(), topFixes: ['completeness:0', 'missing', 'achievements:0'] };
    expect(topFixReasons(score).map((fix) => [fix.area, fix.reason.pointsLost])).toEqual([
      ['completeness', 4],
      ['achievements', 5]
    ]);
  });
});

describe('scoreChange', () => {
  it('is the change since the score before, or null with one score', () => {
    const past = [
      { version: 1, total: 60, scoredAt: '2026-01-01' },
      { version: 2, total: 71, scoredAt: '2026-06-01' },
      { version: 3, total: 77, scoredAt: '2026-12-01' }
    ];
    expect(scoreChange(past)).toEqual({ change: 6, previous: past[1] });
    expect(scoreChange(past.slice(0, 1))).toBeNull();
  });
});

describe('toPublicReportView', () => {
  const input = {
    toolId: 'cv_score' as const,
    scoredAt: '2026-12-23T10:00:00.000Z',
    showName: false,
    displayName: 'Sam',
    total: 77,
    areas: result().areas
  };

  it('keeps the name off unless they show it', () => {
    expect(toPublicReportView(input).who).toEqual({ showName: false, displayName: null });
    expect(toPublicReportView({ ...input, showName: true }).who).toEqual({
      showName: true,
      displayName: 'Sam'
    });
  });

  it('carries headline results only', () => {
    const extra = {
      ...input,
      pdfName: 'Sam Taylor',
      jobTitle: 'Data analyst',
      salary: 41000,
      uid: 'u1',
      reportId: 'cv_score'
    };
    const view = toPublicReportView(extra);
    expect(Object.keys(view).sort()).toEqual(['areas', 'scoredAt', 'toolId', 'total', 'who']);
    expect(Object.keys(view.areas[0]!).sort()).toEqual(['id', 'maxScore', 'score']);
    expect(JSON.stringify(view)).not.toMatch(/Sam Taylor|Data analyst|41000|reasons|u1/);
  });
});

describe('sharing and parsing', () => {
  it('starts with sharing off and no name', () => {
    expect(defaultReportSharing()).toEqual({
      enabled: false,
      publicId: null,
      showName: false,
      enabledAt: null,
      version: null
    });
  });

  it('reads each patch the share panel sends', () => {
    expect(parseReportSharingPatch({ publicEnabled: true })).toEqual({ publicEnabled: true });
    expect(parseReportSharingPatch({ showName: false, sharedVersion: 3 })).toEqual({
      showName: false,
      sharedVersion: 3
    });
    expect(parseReportSharingPatch({ favouriteVersion: 2 })).toEqual({ favouriteVersion: 2 });
  });

  it('refuses anything else', () => {
    for (const body of [
      null,
      [],
      'x',
      {},
      { publicEnabled: 'yes' },
      { favouriteVersion: 0 },
      { favouriteVersion: 1.5 },
      { sharedVersion: 11 },
      { publicId: 'abc' }
    ]) {
      expect(parseReportSharingPatch(body)).toBeNull();
    }
  });

  it('matches a public link id of the right shape only', () => {
    expect(PUBLIC_REPORT_ID_PATTERN.test('k7Qx2mVb9TzL4pWn')).toBe(true);
    expect(PUBLIC_REPORT_ID_PATTERN.test('short')).toBe(false);
    expect(PUBLIC_REPORT_ID_PATTERN.test('k7Qx2mVb9TzL4pWn/../x')).toBe(false);
  });

  it('knows the report styles', () => {
    expect(isReportStyle('bold')).toBe(true);
    expect(isReportStyle('light')).toBe(true);
    expect(isReportStyle('sepia')).toBe(false);
  });
});

describe('filters and looks', () => {
  it('has live filters for the CV score and Define Your Path, disabled ones for unbuilt tools', () => {
    expect(REPORT_FILTERS.map((filter) => [filter.id, isReportFilterLive(filter.id)])).toEqual([
      ['all', true],
      ['cv_score', true],
      ['define_your_path', true],
      ['climb_the_ladder', false],
      ['make_your_case', false]
    ]);
    expect(reportMatchesFilter('cv_score', 'all')).toBe(true);
    expect(reportMatchesFilter('cv_score', 'cv_score')).toBe(true);
    expect(reportMatchesFilter('climb_job_advert', 'climb_the_ladder')).toBe(true);
    expect(reportMatchesFilter('cv_score', 'make_your_case')).toBe(false);
  });

  it('gives every CV score area a look, and a fallback for an unknown area', () => {
    expect(Object.keys(REPORT_AREA_STYLES)).toEqual([...CV_SCORE_AREAS]);
    expect(reportAreaStyle('timeline').icon).toBe('Calendar');
    expect(reportAreaStyle('unknown')).toBe(REPORT_AREA_STYLES.skills);
  });

  it('builds a headline from a score', () => {
    expect(cvScoreHeadline(result())).toEqual({
      total: 77,
      areas: result().areas.map((area) => ({
        id: area.id,
        score: area.score,
        maxScore: area.maxScore
      }))
    });
  });
});
