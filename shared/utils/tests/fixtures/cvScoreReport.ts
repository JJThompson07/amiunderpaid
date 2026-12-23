// cspell:ignore Managment
// A scored CV and its report detail, for the report layout and PDF tests (openspec
// report-framework): three roles, one without results, a missing education section, a gap and a
// spelling flag, so every area has highlights and lost points.
import { calculateCvScore, emptyCvScoreAnswers } from '../../cvScore';
import type { ConfirmedRole } from '../../cvConfirm';
import type { CvScoreResult } from '../../cvScore';
import type { CvScoreReportDetail } from '../../reports';

const role = (overrides: Partial<ConfirmedRole>): ConfirmedRole => ({
  title: 'Data Analyst',
  employer: 'Acme',
  start: '2022-03',
  end: 'present',
  partTime: false,
  responsibilities: ['Built dashboards for 40 managers'],
  achievements: ['Cut report time by 30%'],
  socCode: '2425',
  matchedRole: 'Data analysts',
  ...overrides
});

export const fixtureScore = (): CvScoreResult =>
  calculateCvScore(
    {
      profile: {
        summary: 'Data analyst who turns messy data into clear reports. '.repeat(14),
        roles: [
          role({}),
          role({
            title: 'Reporting analyst',
            start: '2019-01',
            end: '2020-12',
            responsibilities: ['Ran reports'],
            achievements: ['Improved data quality']
          }),
          role({
            title: 'Junior data assistant',
            start: '2017-01',
            end: '2018-12',
            responsibilities: ['Helped'],
            achievements: []
          })
        ],
        careerBreaks: [],
        skills: ['SQL', 'Excel', 'Python'],
        education: [],
        certifications: [],
        projects: [],
        languages: []
      },
      band: 'intermediate',
      read: {
        skills: [
          { userSkill: 'SQL', matchedSkillId: 'a', relatedToJob: true, shownInExperience: true },
          { userSkill: 'Excel', matchedSkillId: 'b', relatedToJob: true, shownInExperience: true },
          { userSkill: 'Python', matchedSkillId: 'c', relatedToJob: true, shownInExperience: false }
        ],
        unquantifiedOutcomes: [{ roleIndex: 1, source: 'achievement', lineIndex: 0 }],
        spellingGrammarFlags: [
          {
            kind: 'spelling',
            flaggedText: 'Managment',
            suggestion: 'Management',
            location: 'summary',
            itemIndex: 0,
            lineIndex: null
          }
        ]
      },
      basis: {
        mode: 'soc_list',
        targetCoreCount: 3,
        groups: { a: 'core', b: 'core', c: 'core' },
        checklist: [],
        noJobGroup: false
      },
      answers: emptyCvScoreAnswers(),
      checklistCompleted: true
    },
    new Date('2026-12-23T10:00:00.000Z')
  );

export const fixtureDetail = (score = fixtureScore()): CvScoreReportDetail =>
  ({
    kind: 'cv_score',
    report: {
      id: 'cv_score',
      toolId: 'cv_score',
      title: 'CV score',
      createdAt: '2026-01-10T10:00:00.000Z',
      updatedAt: '2026-12-23T10:00:00.000Z',
      isPaid: false
    },
    sharing: {
      enabled: false,
      publicId: null,
      showName: false,
      enabledAt: null,
      version: null
    },
    version: 3,
    score,
    band: 'intermediate',
    jobTitle: 'Data analyst',
    pastScores: [
      { version: 1, total: 64, scoredAt: '2026-01-10T10:00:00.000Z' },
      { version: 2, total: score.total - 6, scoredAt: '2026-06-12T10:00:00.000Z' },
      { version: 3, total: score.total, scoredAt: '2026-12-23T10:00:00.000Z' }
    ]
  }) as CvScoreReportDetail;
