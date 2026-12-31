// A Define Your Path report detail for the layout, view and component tests
// (openspec paths-gaps-and-report).
import type { CareerPathView } from '../../skills';
import type { DefineYourPathReportDetail } from '../../reports';

export const fixturePath = (socs: string[], endPay: number | null = 52000): CareerPathView => ({
  steps: socs.map((soc, index) => ({
    soc,
    title: `Job ${soc}`,
    groupTitle: `Group ${soc}`,
    overlap: 0.4,
    typicalPay: index === socs.length - 1 ? endPay : 45000,
    typicalPayNational: false,
    payChange: index === 0 ? 4000 : endPay === null ? null : 7000,
    payChangePct: index === 0 ? 0.1 : endPay === null ? null : -0.05,
    ...(soc === '2136' && { hardRequirements: [{ k: 'rpr_title', n: 'Chartered engineer' }] })
  })),
  label: 'strong',
  weakestOverlap: 0.4,
  endPay,
  gainOverUserPct: endPay === null ? null : 0.27
});

export const fixturePathDetail = (
  overrides: Partial<DefineYourPathReportDetail> = {}
): DefineYourPathReportDetail => ({
  kind: 'define_your_path',
  report: {
    id: 'path_2134',
    toolId: 'define_your_path',
    title: 'Programmers and software development professionals',
    isPaid: false,
    paidCredits: 0,
    paidDepth: null,
    versionCount: 1,
    favouriteVersion: 1,
    total: null,
    shared: false,
    keptCount: 1,
    createdAt: '2026-12-31T09:00:00.000Z',
    updatedAt: '2026-12-31T10:00:00.000Z'
  },
  sharing: {
    enabled: false,
    publicId: null,
    showName: false,
    enabledAt: null,
    version: null
  },
  socCode: '2134',
  country: 'uk',
  currency: 'GBP',
  workAreaName: 'London',
  jobTitle: 'Senior developer',
  jobGroupTitle: 'Programmers',
  userPay: 41000,
  isCurrentJobGroup: true,
  chosenPath: fixturePath(['2133', '2136']),
  chosenEndNationalPay: 55000,
  keptPaths: [fixturePath(['2135']), fixturePath(['2133', '2136'])],
  topPaths: [fixturePath(['2133']), fixturePath(['2135'], null)],
  essentialSkills: {
    labels: { a: 'Code', b: 'Test', c: 'Design', d: 'Lead', e: 'Plan' },
    jobs: {
      '2134': ['a', 'b'],
      '2133': ['a', 'c', 'd', 'e'],
      '2135': [],
      '2136': ['a', 'b', 'c']
    }
  },
  cvMatchedSkillIds: null,
  ...overrides
});
