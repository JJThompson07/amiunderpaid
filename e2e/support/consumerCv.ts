import { expect, test } from '@playwright/test';
import type { Page, Route } from '@playwright/test';
import { Document, Packer, Paragraph } from 'docx';
import {
  currentRoleTitleOf,
  dismissalFor,
  evaluateSalaryNudge,
  type SalaryHistoryEntry,
  type SalaryNudgeDismissal,
  sortSalaryEntries
} from '../../shared/utils/salaryHistory';
import type { ConfirmedCvProfile } from '../../shared/utils/cvConfirm';
import { UK_REGIONS } from '../../shared/utils/gbRegions';
import { initialGroupedRouteSocs } from '../../shared/utils/pathGroups';
import {
  computeMoneyAndPlace,
  computeUsMoneyAndPlace,
  type MoneyAndPlaceInputs,
  type MoneyAndPlaceResponse,
  placeContextOf,
  takeHomeSettingsFor,
  type TakeHomeSettingsProfile,
  type UsMoneyAndPlaceInputs
} from '../../shared/utils/moneyAndPlace';
import {
  computeRegionsRanking,
  computeUsRegionsRanking,
  type RegionFigures,
  type StateFigures
} from '../../shared/utils/regionsRanking';
import {
  type CareerPathsResponse,
  type CareerPathView,
  careerPathView,
  type EssentialSkillsSlice,
  isKeepGoingTopOfPath,
  type KeepGoingResponse,
  MAX_KEPT_PATHS,
  type OtherRolesResponse,
  type PathPays,
  type PathRatingLabel,
  routeKey,
  type StoredTreeRoute,
  type TreeJobMeta,
  treeRoutePath
} from '../../shared/utils/skills';
import type { PensionMethod, StudentLoanPlan } from '../../shared/utils/takeHomePay';
import { divisionForState } from '../../shared/utils/usDivisions';
import { US_STATES } from '../../shared/utils/usStates';
import type { UsFilingStatus } from '../../shared/utils/usTakeHomePay';
import { calculateExperienceBand } from '../../shared/utils/experienceBand';
import { homeCurrencyOf } from '../../shared/utils/consumerAccount';
import {
  bundlePriceFor,
  computeCreditGauge,
  creditBundleById,
  creditCostFor,
  type CreditLedgerEntry,
  DEFAULT_TOOL_COSTS,
  isOfferedDiveLength,
  planCreditSpend,
  refundableUntilOf,
  safeConsumerReturnPath,
  sortLedgerEntries,
  toCreditHistoryEntry,
  type ToolCreditCostMap
} from '../../shared/utils/credits';
import type { AiDepth } from '../../shared/utils/cvRead';
import type { PathDiveJobView } from '../../shared/utils/pathDive';
import type { ReportPathPlan } from '../../shared/utils/reports';
import { createScoreServer, unscored } from './cvScoreMock';
import type { MockScoreFields, ScoreMockOptions } from './cvScoreMock';
import {
  comparisonsByPair,
  createPathDiveServer,
  divesByRoute,
  type MockDive,
  type PathDiveMockState
} from './pathDiveMock';
import type { PathCompareDetailResponse } from '../../shared/utils/pathCompare';
import { createReportsServer } from './reportsMock';
import type { ReportMockOptions, ReportsState } from './reportsMock';
import { blockAnalytics, declineAnalyticsFor } from './analytics';

// Shared mocks for the CV e2e specs (cv-upload.spec.ts, saved-cvs.spec.ts): a signed-in consumer,
// with Firebase Auth's REST endpoints, Firestore, Algolia and every /api/account/** call mocked,
// so nothing reaches Firebase, Google Analytics or Anthropic. Saved CVs live in an in-memory
// store that behaves like the server's: the 10-CV limit, one CV in use, the newest taking over
// when the one in use is deleted. The file is generated from the test pack's fake CV 16, never a
// real CV. Playwright runs only *.spec.ts files, so this module is never run as a test itself.
// cspell:ignore algolianet Thamesford

export const EMAIL = 'e2e-cv@example.com';
export const UID = 'e2e-cv-uid';
export const PAGE_BREAK = '\u000C';

const base64url = (value: object): string =>
  Buffer.from(JSON.stringify(value)).toString('base64url');

// The SDK decodes (never verifies) the ID token for its expiry and claims
const idToken = (verified = true): string => {
  const now = Math.floor(Date.now() / 1000);
  return [
    base64url({ alg: 'RS256', typ: 'JWT' }),
    base64url({
      iss: 'https://securetoken.google.com/e2e',
      aud: 'e2e',
      auth_time: now,
      user_id: UID,
      sub: UID,
      iat: now,
      exp: now + 3600,
      email: EMAIL,
      email_verified: verified,
      firebase: { identities: { email: [EMAIL] }, sign_in_provider: 'password' }
    }),
    'signature'
  ].join('.');
};

/**
 * The default Other roles for you answer (openspec other-roles): five roles for the account's
 * country, in its work currency, compared with its salary; skill counts only with a CV score.
 */
export const otherRolesReady = (
  profile: Pick<typeof PROFILE, 'country' | 'location' | 'salary' | 'paidSalary'>,
  scored: boolean
): OtherRolesResponse => {
  const us = profile.country === 'usa';
  const salary = profile.paidSalary ?? profile.salary ?? 0;
  const roles = (
    us
      ? [
          ['Applications programmer', '15-1251', 'Computer Programmers', 7, 127500],
          [
            'Software quality assurance engineer',
            '15-1253',
            'Software Quality Assurance Analysts and Testers',
            6,
            132500
          ],
          ['Web developer', '15-1254', 'Web Developers', 6, 117700],
          ['Data warehouse architect', '15-1243', 'Database Architects', 4, 177200],
          ['Network architect', '15-1241', 'Computer Network Architects', 4, 170200]
        ]
      : [
          ['Financial planner', '2422', 'Finance and investment analysts and advisers', 7, 61200],
          ['Management accountant', '2421', 'Chartered and certified accountants', 6, 58400],
          ['Treasury analyst', '2422', 'Finance and investment analysts and advisers', 5, 61200],
          [
            'Business analyst',
            '2133',
            'IT business analysts, architects and systems designers',
            4,
            95300
          ],
          ['Finance manager', '3531', 'Finance officers', 3, 38900]
        ]
  ) as [string, string, string, number, number][];
  return {
    status: 'ready',
    country: us ? 'usa' : 'uk',
    currency: us ? 'USD' : 'GBP',
    workAreaName: profile.location,
    jobGroupTitle: us ? 'Software Developers' : 'Finance and investment analysts and advisers',
    hasCvScore: scored,
    roles: roles.map(([title, soc, groupTitle, count, pay]) => ({
      soc,
      title,
      groupTitle,
      matchedSkillCount: scored ? count : null,
      typicalPay: pay,
      typicalPayNational: false,
      payDifference: salary > 0 ? pay - salary : null
    }))
  };
};

type PathStepMock = [title: string, soc: string, groupTitle: string, pay: number | null];

/** A path as the server sends it: each step's change against the one before (their pay first). */
export const pathView = (
  label: PathRatingLabel,
  weakestOverlap: number,
  userPay: number | null,
  steps: PathStepMock[]
): CareerPathView => {
  let previous = userPay;
  const views = steps.map(([title, soc, groupTitle, pay]) => {
    const payChange = pay !== null && previous !== null ? pay - previous : null;
    const view = {
      soc,
      title,
      groupTitle,
      overlap: weakestOverlap,
      typicalPay: pay,
      typicalPayNational: false,
      payChange,
      payChangePct: payChange !== null && previous ? payChange / previous : null
    };
    previous = pay;
    return view;
  });
  const endPay = views.at(-1)?.typicalPay ?? null;
  return {
    steps: views,
    label,
    weakestOverlap,
    endPay,
    gainOverUserPct: endPay !== null && userPay ? (endPay - userPay) / userPay : null
  };
};

/**
 * The default Define Your Path answer (openspec define-your-path): five paths for the account's
 * country, in its work currency, compared with its salary, and the locked counts.
 */
export const pathsReady = (
  profile: Pick<
    typeof PROFILE,
    'country' | 'location' | 'salary' | 'paidSalary' | 'jobTitle' | 'socCode'
  >
): CareerPathsResponse => {
  const us = profile.country === 'usa';
  const salary = profile.paidSalary ?? profile.salary ?? null;
  const pay = salary && salary > 0 ? salary : null;
  const steps: [PathRatingLabel, number, PathStepMock[]][] = us
    ? [
        [
          'strong',
          0.34,
          [['Computer Network Architect', '15-1241', 'Computer Network Architects', 170200]]
        ],
        [
          'good',
          0.26,
          [
            ['Database Architect', '15-1243', 'Database Architects', 177200],
            [
              'Information Systems Director',
              '11-3021',
              'Computer and Information Systems Managers',
              233900
            ]
          ]
        ],
        ['good', 0.24, [['Web Developer', '15-1254', 'Web Developers', 117700]]],
        ['possible', 0.18, [['Data Scientist', '15-2051', 'Data Scientists', 152400]]],
        ['possible', 0.15, [['Actuary', '15-2011', 'Actuaries', 168800]]]
      ]
    : [
        [
          'strong',
          0.33,
          [['Financial manager', '1131', 'Financial managers and directors', 112000]]
        ],
        [
          'good',
          0.27,
          [
            ['Management accountant', '2421', 'Chartered and certified accountants', 58400],
            ['Financial manager', '1131', 'Financial managers and directors', 112000]
          ]
        ],
        [
          'good',
          0.22,
          [
            [
              'Business analyst',
              '2133',
              'IT business analysts, architects and systems designers',
              95300
            ],
            ['Technology director', '1137', 'Information technology directors', 120400],
            ['Chief executive', '1111', 'Chief executives and senior officials', 150700]
          ]
        ],
        [
          'possible',
          0.18,
          [['Treasury analyst', '2422', 'Finance and investment analysts and advisers', 61200]]
        ],
        ['possible', 0.14, [['Tax adviser', '2423', 'Taxation experts', null]]]
      ];
  return {
    status: 'ready',
    socCode: profile.socCode ?? (us ? '15-1252' : '2422'),
    country: us ? 'usa' : 'uk',
    currency: us ? 'USD' : 'GBP',
    workAreaName: profile.location,
    jobTitle: profile.jobTitle ?? '',
    jobGroupTitle: us ? 'Software Developers' : 'Finance and investment analysts and advisers',
    userPay: pay,
    paths: steps.map(([label, weakest, list]) => pathView(label, weakest, pay, list)),
    moreRoutes: 780,
    moreEndJobs: 34,
    unlocked: false
  };
};

/**
 * A UK whole tree for PROFILE's job group (openspec paths-unlock): 27 routes, more than the web's
 * first 25 and the list's first 20. Financial manager, Technology director and Chief executive
 * manage people; Primary teacher and Chartered surveyor need a licence or a protected title;
 * Chartered surveyor is only on the last two routes, so it's priced only once Show all reveals it.
 * Management consultant manages people too and Actuary needs a professional qualification, so
 * Same pay or more, No managing people and No hard requirements together leave none. National pay
 * for the start job is £62,000.
 */
export const PATHS_TREE_START_PAY = 62000;
const RPR = 'https://www.regulated-professions.service.gov.uk/';
export const PATHS_TREE_JOBS: Record<string, TreeJobMeta> = {
  '1131': {
    t: 'Financial manager',
    g: 'Financial managers and directors',
    p: 112000,
    m: true,
    h: false
  },
  '2421': {
    t: 'Management accountant',
    g: 'Chartered and certified accountants',
    p: 58400,
    m: false,
    h: false
  },
  '2133': {
    t: 'Business analyst',
    g: 'IT business analysts, architects and systems designers',
    p: 95300,
    m: false,
    h: false
  },
  '1137': {
    t: 'Technology director',
    g: 'Information technology directors',
    p: 120400,
    m: true,
    h: false
  },
  '1111': {
    t: 'Chief executive',
    g: 'Chief executives and senior officials',
    p: 150700,
    m: true,
    h: false
  },
  '2422': {
    t: 'Treasury analyst',
    g: 'Finance and investment analysts and advisers',
    p: 61200,
    m: false,
    h: false
  },
  '2423': { t: 'Tax adviser', g: 'Taxation experts', p: null, m: false, h: false },
  '2425': {
    t: 'Actuary',
    g: 'Actuaries, economists and statisticians',
    p: 80000,
    m: false,
    h: true,
    q: [{ k: 'professional_body', n: 'Fellow of the Institute and Faculty of Actuaries' }]
  },
  '2431': {
    t: 'Management consultant',
    g: 'Management consultants and business analysts',
    p: 70000,
    m: true,
    h: false
  },
  '2134': {
    t: 'Programmer',
    g: 'Programmers and software development professionals',
    p: 54000,
    m: false,
    h: false
  },
  '3556': {
    t: 'Sales account manager',
    g: 'Sales accounts and business development managers',
    p: 50000,
    m: false,
    h: false
  },
  '2314': {
    t: 'Primary teacher',
    g: 'Primary education teaching professionals',
    p: 43000,
    m: false,
    h: true,
    q: [{ k: 'rpr_licence', n: 'School Teacher', u: RPR }]
  },
  '3534': {
    t: 'Finance officer',
    g: 'Finance and investment analysts',
    p: 33000,
    m: false,
    h: false
  },
  '4122': {
    t: 'Book-keeper',
    g: 'Book-keepers, payroll managers and wages clerks',
    p: 27000,
    m: false,
    h: false
  },
  '2451': {
    t: 'Chartered surveyor',
    g: 'Chartered surveyors',
    p: 72000,
    m: false,
    h: true,
    q: [{ k: 'rpr_title', n: 'Chartered Surveyor', u: RPR }]
  }
};
const TREE_FILLERS = ['2425', '2431', '2134', '3556', '2314', '3534', '4122'];
export const PATHS_TREE_ROUTES: StoredTreeRoute[] = [
  { s: ['1131'], o: [0.33] },
  { s: ['2421', '1131'], o: [0.4, 0.27] },
  { s: ['2133', '1137', '1111'], o: [0.35, 0.25, 0.22] },
  { s: ['2422'], o: [0.18] },
  { s: ['2423'], o: [0.14] },
  ...TREE_FILLERS.map((soc, index) => ({ s: [soc], o: [0.5 - index * 0.02] })),
  ...TREE_FILLERS.map((soc) => ({ s: [soc, '1131'], o: [0.45, 0.32] })),
  ...TREE_FILLERS.slice(0, 2).map((soc) => ({ s: [soc, '2133'], o: [0.42, 0.36] })),
  { s: ['2134', '1137'], o: [0.41, 0.35] },
  { s: ['3556', '1137'], o: [0.4, 0.35] },
  { s: ['2421', '2425'], o: [0.39, 0.34] },
  { s: ['2422', '2425'], o: [0.3, 0.33] },
  { s: ['2425', '2451'], o: [0.38, 0.31] },
  { s: ['2431', '2451'], o: [0.37, 0.31] }
].map((route, index) => ({ ...route, sc: Math.round((0.9 - index * 0.02) * 100) / 100 }));

/**
 * The tree's job family names (openspec paths-grouped-web), as the import writes them from ASHE.
 * The routes' ratings put 13 in Most suited across 9 families, 13 in Alternative paths (8 of them
 * in Functional managers, more than its top 5) and one in Less likely. Management accountant
 * (2421) is move 1 of a Most suited route and of an Alternative one.
 */
export const PATHS_TREE_FAMILIES: Record<string, string> = {
  '111': 'Chief Executives and Senior Officials',
  '113': 'Functional Managers and Directors',
  '213': 'Information Technology Professionals',
  '231': 'Teaching Professionals',
  '242': 'Finance Professionals',
  '243': 'Business, Research and Administrative Professionals',
  '245':
    'Architects, Chartered Architectural Technologists, Planning Officers, Surveyors and Construction Professionals',
  '353': 'Finance Associate Professionals',
  '355': 'Sales, Marketing and Related Associate Professionals',
  '412': 'Administrative Occupations: Finance'
};

const treePays = (socs: readonly string[]): PathPays =>
  Object.fromEntries(
    socs
      .filter((soc) => PATHS_TREE_JOBS[soc])
      .map((soc) => [soc, { typicalPay: PATHS_TREE_JOBS[soc]!.p, national: false }])
  );

/** A tree route as the server sends it, priced like the server prices it. */
export const treePathView = (socs: readonly string[], userPay: number | null): CareerPathView => {
  // a dived Keep going chain isn't one of the tree's routes: priced the same way, from its jobs
  const route = PATHS_TREE_ROUTES.find((entry) => routeKey(entry.s) === routeKey(socs)) ?? {
    s: [...socs],
    o: socs.map(() => 0.3),
    sc: 0.5
  };
  return careerPathView(
    treeRoutePath(route, PATHS_TREE_JOBS),
    treePays(route.s),
    userPay,
    (soc) => PATHS_TREE_JOBS[soc]?.q
  );
};

/**
 * Essential skills for the tree's jobs and PROFILE's own (2422), for the skill gaps (openspec
 * paths-gaps-and-report). Chartered surveyor lists none. `PATHS_CV_SKILLS` is what a scored CV
 * showed.
 */
export const PATHS_TREE_SKILLS: EssentialSkillsSlice = {
  labels: {
    budget: 'manage budgets',
    excel: 'use spreadsheets software',
    model: 'build financial models',
    lead: 'lead a team',
    strategy: 'develop company strategies',
    people: 'manage staff',
    audit: 'audit accounts',
    sql: 'use query languages',
    stakeholders: 'liaise with stakeholders',
    tech: 'plan technology roadmaps',
    board: 'report to the board',
    stats: 'apply statistical methods',
    risk: 'assess financial risk'
  },
  jobs: {
    '2422': ['budget', 'excel', 'model'],
    '1131': ['budget', 'lead', 'strategy', 'people', 'audit', 'risk', 'board'],
    '2421': ['budget', 'audit', 'excel'],
    '2133': ['model', 'sql', 'stakeholders'],
    '1137': ['lead', 'tech', 'strategy'],
    '1111': ['lead', 'board', 'strategy'],
    '2425': ['model', 'stats', 'risk'],
    '2451': []
  }
};
export const PATHS_CV_SKILLS = ['budget', 'excel', 'lead'];

/**
 * Keep going from a tree job: Chief executive is the top of its paths, the rest carry on to it.
 * From Chief executive, a three-move hop to jobs not on the tree route makes a 6-move route, long
 * enough to choose how far to plan (openspec paths-dive-length).
 */
export const keepGoingFrom = (soc: string, userPay: number | null): KeepGoingResponse => {
  const job = PATHS_TREE_JOBS[soc];
  if (!job) {
    return { status: 'no_links', soc, title: soc };
  }
  const routes: StoredTreeRoute[] =
    soc === '1111'
      ? [
          { s: ['1137'], o: [0.3], sc: 0.6 },
          { s: ['1131'], o: [0.28], sc: 0.55 },
          { s: ['2425', '2431', '2134'], o: [0.3, 0.28, 0.26], sc: 0.4 }
        ]
      : [
          { s: ['1111'], o: [0.31], sc: 0.6 },
          { s: ['1137', '1111'], o: [0.3, 0.26], sc: 0.5 }
        ];
  const basePay = job.p ?? userPay;
  const paths = routes.map((route) =>
    careerPathView(
      treeRoutePath(route, PATHS_TREE_JOBS),
      treePays(route.s),
      basePay,
      (step) => PATHS_TREE_JOBS[step]?.q
    )
  );
  return {
    status: 'ready',
    soc,
    title: job.t,
    basePay,
    mayBeTopOfPath: isKeepGoingTopOfPath(
      basePay,
      paths.map((path) => ({ endPay: path.endPay, nationalGainPct: null }))
    ),
    paths,
    essentialSkills: PATHS_TREE_SKILLS
  };
};

/**
 * The unlocked answer: the free five, the whole tree, its family names, pay for each area's top 5
 * (the first 25 routes with `families: {}`, a tree from before the names were imported) and the
 * chosen path.
 */
export const pathsUnlocked = (
  profile: Parameters<typeof pathsReady>[0],
  {
    families = PATHS_TREE_FAMILIES,
    freeFromTree = false,
    chosen = null,
    kept = [],
    cvSkills = null,
    dives = [],
    compared = [],
    comparisons = []
  }: {
    families?: Record<string, string>;
    freeFromTree?: boolean;
    chosen?: string[] | null;
    /** Paths kept free with Keep it. */
    kept?: string[][];
    cvSkills?: string[] | null;
    /** Paths with a plan (openspec paths-dive): kept by it, outside the five. */
    dives?: readonly MockDive[];
    /** Paths kept by a detailed comparison (openspec paths-compare), outside the five. */
    compared?: readonly string[][];
    comparisons?: readonly PathCompareDetailResponse[];
  } = {}
): CareerPathsResponse => {
  const ready = pathsReady(profile);
  if (ready.status !== 'ready') {
    return ready;
  }
  const priced = [...initialGroupedRouteSocs(PATHS_TREE_ROUTES, families, 'uk'), ...(chosen ?? [])];
  return {
    ...ready,
    moreRoutes: 0,
    moreEndJobs: 0,
    unlocked: true,
    freeFromTree,
    tree: { j: PATHS_TREE_JOBS, r: PATHS_TREE_ROUTES, startPay: PATHS_TREE_START_PAY },
    families,
    pays: treePays([...new Set(priced)]),
    chosenPath: chosen ? treePathView(chosen, ready.userPay) : null,
    essentialSkills: PATHS_TREE_SKILLS,
    cvMatchedSkillIds: cvSkills,
    keptPathKeys: [
      ...new Set([
        ...kept.map(routeKey),
        ...dives.map((dive) => routeKey(dive.socs)),
        ...compared.map(routeKey)
      ])
    ],
    keptCount: kept.length,
    dives: divesByRoute(dives),
    paidKeptKeys: [
      ...new Set([...dives.map((dive) => routeKey(dive.socs)), ...compared.map(routeKey)])
    ],
    extraKeptPaths: [],
    comparisons: comparisonsByPair(comparisons)
  };
};

export const PROFILE = {
  uid: UID,
  displayName: 'Liz',
  country: 'uk',
  salary: 95000,
  // the server always sends these (an account from before US accounts reads as pounds)
  payCurrency: 'GBP' as 'GBP' | 'USD',
  paidSalary: null as number | null,
  salaryConversion: null as {
    usdPerGbp: number;
    rateDate: string;
    calculatedAmount: number;
  } | null,
  homeSocCode: null as string | null,
  homeMatchedRole: null as string | null,
  jobTitle: 'Senior Finance Analyst',
  socCode: '2422',
  matchedRole: 'Finance and investment analysts and advisers',
  // places are regions (openspec money-and-place)
  location: 'South East' as string | null,
  locationGss: 'E12000008' as string | null,
  homeLocation: null as string | null,
  homeLocationGss: null as string | null,
  liveWhereYouWork: false,
  studentLoan: null as StudentLoanPlan | null,
  pensionPct: null as number | null,
  pensionMethod: null as PensionMethod | null,
  // US take-home settings (openspec us-take-home-living): unset until chosen
  filingStatus: null as UsFilingStatus | null,
  retirement401kPct: null as number | null,
  payDataConsent: false,
  payDataConsentAt: null as string | null,
  freeCvReadUsedAt: null as string | null,
  freeCvReadDepth: null as string | null,
  defaultAiDepth: null as string | null,
  pdfName: null as string | null,
  reportStyle: 'bold' as 'bold' | 'light',
  aiProfileConsentAt: null as string | null,
  scoreUsage: null as { month: string; count: number } | null,
  createdAt: '2026-12-15T10:00:00.000Z',
  updatedAt: '2026-12-15T10:00:00.000Z'
};

// what the real upload returns for CV 16 (contact details already removed)
export const STRIPPED = [
  'Elizabeth Ward ACA',
  'Finance Director',
  // a link the server removed (openspec cv-score): the AI sees only that there was one
  'Reading · [Link]',
  '',
  'Experience',
  'Finance Director - Thamesford Manufacturing Ltd (turnover £45m) - 2018 to present',
  PAGE_BREAK,
  'Financial Controller - Thamesford Manufacturing Ltd - 2012 to 2018'
].join('\n');

export const PREVIEW = {
  strippedText: STRIPPED,
  proposedName: 'Elizabeth Ward',
  detectedEmployers: ['Thamesford Manufacturing Ltd'],
  pageCount: 2
};

export const ANONYMISED =
  '[Candidate] ACA\nReading · [Link]\nFinance Director - Employer 1 (turnover £45m)\n\nFinancial Controller - Employer 1';

export const cvFile = async (): Promise<{ name: string; mimeType: string; buffer: Buffer }> => ({
  name: 'elizabeth-ward-cv.docx',
  mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  buffer: await Packer.toBuffer(
    new Document({
      sections: [{ children: STRIPPED.split('\n').map((line) => new Paragraph(line)) }]
    })
  )
});

// what the server returns for the AI read, with the employer already put back
export const CV_READ_DATA = {
  summary: '[Candidate] is a chartered accountant.',
  roles: [
    {
      title: 'Finance Director',
      employer: 'Thamesford Manufacturing Ltd',
      start: '2018',
      end: 'present',
      partTime: false,
      responsibilities: ['Led refinancing of a £8m debt facility'],
      achievements: []
    }
  ],
  careerBreaks: [],
  skills: ['Refinancing'],
  education: [],
  certifications: [{ name: 'ACA', status: 'held' }],
  projects: [],
  languages: []
};

export type MockSavedCv = {
  id: string;
  name: string;
  anonymisedText: string;
  wordCount: number;
  employerMode: string;
  inUse: boolean;
  read: { data: typeof CV_READ_DATA; depth: string; readAt: string } | null;
  createdAt: string;
  updatedAt: string;
};

/** A saved CV for a test's starting state; `day` sets its date, so newer days list first. */
export const savedCv = (
  id: string,
  name: string,
  day: number,
  extra: Partial<MockSavedCv> = {}
): MockSavedCv => {
  const at = new Date(Date.UTC(2026, 11, day, 10)).toISOString();
  return {
    id,
    name,
    anonymisedText: `[Candidate]\n${name}\n\nExperience\nEmployer 1`,
    wordCount: 5,
    employerMode: 'remove_for_me',
    inUse: false,
    read: null,
    createdAt: at,
    updatedAt: at,
    ...extra
  };
};

/** A saved career profile version, as `GET /api/account/cv/versions` lists it. */
export type MockVersion = MockScoreFields & {
  version: number;
  source: 'cv_read' | 'manual';
  sourceCvId: string | null;
  sourceCvName: string | null;
  profile: Record<string, unknown> & { roles: MockRole[] };
  experience: ReturnType<typeof calculateExperienceBand>;
  skillsFallback: boolean;
  createdAt: string;
};
type MockRole = {
  start: string | null;
  end: string | null;
  partTime: boolean;
  socCode: string | null;
  [key: string]: unknown;
};

/** A saved version for a test's starting state, its band worked out the way the server does. */
export const savedVersion = (
  version: number,
  profile: MockVersion['profile'],
  extra: Partial<MockVersion> = {},
  factors: Record<string, number> = {}
): MockVersion => ({
  version,
  source: 'manual',
  sourceCvId: null,
  sourceCvName: null,
  profile,
  experience: calculateExperienceBand({
    roles: profile.roles,
    transferFactors: factors,
    fallbackSocCode: PROFILE.socCode
  }),
  skillsFallback: false,
  createdAt: new Date(Date.UTC(2026, 11, 1, 10, version)).toISOString(),
  ...unscored(),
  ...extra
});

/** A salary entry for a test's starting state (openspec dashboard-history). */
export const salaryEntry = (
  id: string,
  amount: number,
  date: string,
  source: SalaryHistoryEntry['source'] = 'settings',
  roleTitle: string | null = null
): SalaryHistoryEntry => ({ id, amount, date, source, roleTitle });

/** An ISO time `months` calendar months before now, at noon UTC. */
export const monthsAgo = (months: number, day = 1): string => {
  const now = new Date();
  return new Date(
    Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - months, day, 12)
  ).toISOString();
};

type PlaceFields = Pick<
  typeof PROFILE,
  | 'location'
  | 'locationGss'
  | 'homeLocation'
  | 'homeLocationGss'
  | 'liveWhereYouWork'
  | 'studentLoan'
  | 'pensionPct'
  | 'pensionMethod'
>;
type SalaryState = {
  entries: SalaryHistoryEntry[];
  dismissal: SalaryNudgeDismissal | null;
  salary: number | null;
};
type Calls = { call: string; body: unknown }[];
export type Mocked = Calls & {
  saved: MockSavedCv[];
  versions: MockVersion[];
  salary: SalaryState;
  credits: CreditLedgerEntry[];
  /**
   * Every tool's price in force (openspec ai-usage-tracking); change it mid-test to stand in for
   * a new price starting at midnight while the page is open.
   */
  toolCosts: ToolCreditCostMap;
  /** Whether the email is verified; set it mid-test to verify, as the inbox link would. */
  verified: boolean;
  /**
   * The account fields a read or a settings change writes (spend-credits, report-framework,
   * money-and-place).
   */
  account: {
    freeCvReadUsedAt: string | null;
    defaultAiDepth: string | null;
    pdfName: string | null;
    reportStyle: 'bold' | 'light';
  } & PlaceFields;
  /** The reports server's state (openspec report-framework). */
  reports: ReportsState;
  /**
   * Define Your Path's unlock and chosen path (openspec paths-unlock), the kept paths and the
   * tree's report (openspec paths-gaps-and-report). `treeSoc` is the unlocked tree's job group,
   * null for whichever is the account's now.
   */
  paths: {
    unlocked: boolean;
    freeFromTree: boolean;
    chosen: string[] | null;
    kept: string[][];
    /** Paths kept by a detailed comparison (openspec paths-compare). */
    compared: string[][];
    cvSkills: string[] | null;
    treeSoc: string | null;
    reportDeleted: boolean;
    reportUpdatedAt: string;
    families: Record<string, string>;
  };
  /** The path dive's server (openspec paths-dive): set `hold` or `outcome` mid-test. */
  dive: PathDiveMockState;
};

/** As the server checks a charging request (openspec ai-usage-tracking, design §8). */
const priceAboveShown = (cost: number, expectedCost: unknown): boolean =>
  cost > 0 &&
  !(typeof expectedCost === 'number' && Number.isFinite(expectedCost) && cost <= expectedCost);

/** The server's 409 for a price above the one shown, with the new price for the message. */
const priceChanged = (route: Route, cost: number): Promise<void> =>
  route.fulfill({
    status: 409,
    json: {
      statusCode: 409,
      statusMessage: 'The price has changed.',
      data: { reason: 'price-changed', cost }
    }
  });

/** A credit ledger entry for a test's starting state (openspec credits); `day` is in Dec 2026. */
export const ledgerEntry = (
  id: string,
  kind: string,
  amount: number,
  balanceAfter: number,
  createdAt: string,
  extra: Partial<CreditLedgerEntry> = {}
): CreditLedgerEntry => ({
  id,
  kind,
  amount,
  balanceAfter,
  createdAt,
  actorType: kind === 'purchase' || kind === 'refund' ? 'stripe' : 'system',
  actorUid: null,
  reason: null,
  bundleId: null,
  currency: null,
  priceMinor: null,
  taxMinor: null,
  stripeCheckoutSessionId: null,
  stripePaymentIntentId: null,
  stripeRefundId: null,
  refundableUntil: kind === 'purchase' ? refundableUntilOf(createdAt) : null,
  remainingCredits: kind === 'purchase' ? amount : null,
  refundedAt: null,
  refundedPurchaseId: null,
  toolId: null,
  depth: null,
  targetId: null,
  targetName: null,
  allocations: null,
  ...extra
});

/** The welcome grant every verified account has by default. */
export const WELCOME_ENTRY = ledgerEntry('welcome', 'welcome', 10, 10, '2026-12-15T10:00:00.000Z');

/** The session id the mocked checkout "returns" with. */
export const CHECKOUT_SESSION_ID = 'cs_test_e2e';

/**
 * How long a check waits for the credits a mocked checkout adds. The page asks every 1.5s and the
 * mock adds them on the second ask (or `fulfilAfter + 1`), so the note lands 2-5s after the return
 * page hydrates: under a full parallel run that outlasts the default 5s (two Firefox flakes,
 * 30 Dec 2026).
 */
export const CHECKOUT_ADDED_TIMEOUT = 15_000;

type CreditMocks = {
  /** The ledger to start with, any order; by default the welcome grant (none when unverified). */
  entries?: CreditLedgerEntry[];
  /** How many polls with the session id before the webhook has "added" the purchase. */
  fulfilAfter?: number;
  /**
   * `POST /api/account/credits/checkout`, to fail it; by default it returns to the page, with a
   * `returnTo` the server would accept (spend-credits).
   */
  checkout?: (route: Route) => Promise<void>;
  /** `GET /api/account/credits`, to delay or fail it; resolve `false` for the default answer. */
  read?: (route: Route) => Promise<unknown>;
  /** The sales tax Stripe charges on a dollar checkout, in cents (openspec us-credits); none by default. */
  taxMinor?: number;
  /** Prices saved on the admin page (openspec ai-usage-tracking); the defaults otherwise. */
  toolCosts?: Partial<ToolCreditCostMap>;
};
type CvMocks = {
  upload?: (route: Route) => Promise<void>;
  /**
   * `POST /api/account/cv/read`, to fail or delay it. By default it reads like the server: the
   * free read once, then paid by depth from free credits first, refused with a 402 when short.
   */
  read?: (route: Route) => Promise<void>;
  save?: (route: Route) => Promise<void>;
  list?: (route: Route) => Promise<void>;
  profile?: Partial<typeof PROFILE>;
  verified?: boolean;
  /** Saved CVs to start with, newest first. */
  cvs?: MockSavedCv[];
  /** Saved career profile versions to start with, newest first. */
  versions?: MockVersion[];
  /** Transfer factors into the current line of work, by SOC code; a missing one is 0.1. */
  factors?: Record<string, number>;
  /** The skills data can't be read: suggestions and factors answer unavailable. */
  skillsUnavailable?: boolean;
  /** What the title lookup (`/api/engine/match-title`) finds, by lower-case title. */
  titleMatches?: Record<string, { id_code: string; group_name: string }[]>;
  /** The CV score server's state and behaviour (openspec cv-score). */
  score?: ScoreMockOptions;
  /** `GET /api/account/pay` (openspec dashboard); by default official figures for PROFILE. */
  pay?: (route: Route) => Promise<void>;
  /** Salary entries to start with, any order (openspec dashboard-history); none by default. */
  salaryEntries?: SalaryHistoryEntry[];
  salaryDismissal?: SalaryNudgeDismissal | null;
  /** `GET /api/account/salary-history`, to delay or fail it; by default the stored history. */
  salaryHistory?: (route: Route) => Promise<void>;
  /** The credits server's state and behaviour (openspec credits). */
  credits?: CreditMocks;
  /** The reports server's fixtures and behaviour (openspec report-framework). */
  reports?: ReportMockOptions;
  /**
   * `GET /api/account/money-and-place` (openspec money-and-place), to fail it or answer something
   * set; by default the real calculation over MONEY_FIGURES and the account as it stands.
   */
  moneyAndPlace?: (route: Route) => Promise<void>;
  /**
   * Replaces the `/api/account/regions-ranking` answer when set; by default the real ranking over
   * REGION_FIGURES and the account as it stands.
   */
  regionsRanking?: (route: Route) => Promise<void>;
  /**
   * `GET /api/account/other-roles` (openspec other-roles), to fail it or answer something set; by
   * default `otherRolesReady` for the account as it stands (coming soon for a US one with the
   * server's US switch off).
   */
  otherRoles?: (route: Route) => Promise<void>;
  /**
   * `GET /api/account/paths` (openspec define-your-path), to fail it or answer something set; by
   * default `pathsReady` for the account as it stands (coming soon for a US one with the server's
   * US switch off).
   */
  paths?: (route: Route) => Promise<void>;
  /**
   * The unlock state (openspec paths-unlock): locked by default. Unlocked, `GET /api/account/paths`
   * answers `pathsUnlocked`; the chosen path also reaches the dashboard's profile.
   */
  pathsState?: {
    unlocked?: boolean;
    freeFromTree?: boolean;
    chosen?: string[] | null;
    kept?: string[][];
    /** Skills the latest scored CV showed (PATHS_CV_SKILLS), or none. */
    cvSkills?: string[] | null;
    /** The unlocked tree is this job group's, not the account's now (an older tree). */
    treeSoc?: string;
    reportDeleted?: boolean;
    /** The tree's family names; `{}` is a tree from before they were imported (one web of 25). */
    families?: Record<string, string>;
  };
  /**
   * "How do I get here?" (openspec paths-dive): plans they have, a job already running (from
   * another tab), and how the next one ends (ready unless set).
   */
  pathsDive?: {
    dives?: MockDive[];
    job?: PathDiveJobView | null;
    outcome?: 'ready' | 'failed';
    hold?: boolean;
  };
  /** The figures behind the default regions ranking (REGION_FIGURES when not set). */
  regionFigures?: RegionFigures[];
  /** Living in the US: the figures behind "How far your pay goes" (US_MONEY_FIGURES when not set). */
  usMoneyFigures?: Omit<UsMoneyAndPlaceInputs, 'profile' | 'entries'>;
  /** Living in the US: each state's figures behind the ranking (US_STATE_FIGURES when not set). */
  stateFigures?: StateFigures[];
  /**
   * The server's US accounts switch off (openspec us-take-home-living): someone living in the US
   * gets "coming soon" and an unsupported ranking, as the real server answers then.
   */
  usAccountsOff?: boolean;
  /** `GET /api/account/exchange-rate`; null answers 503 (no rate today). */
  exchangeRate?: { usdPerGbp: number; date: string } | null;
};

// one month of CPIH a step from Jan 2024 to Nov 2026, rising 0.25 a month
const cpihSeries = Array.from({ length: 35 }, (_, index) => ({
  month: `${2024 + Math.floor(index / 12)}-${String((index % 12) + 1).padStart(2, '0')}`,
  index: 130 + index * 0.25
}));

/** The official figures behind the default "How far your pay goes" answer, for every region. */
export const MONEY_FIGURES: Omit<MoneyAndPlaceInputs, 'profile' | 'entries'> = {
  typicalPay: { annualPay: 61200, national: false },
  rent: { average: 1480, month: '2026-10' },
  housePrice: { average: 388000, month: '2026-09' },
  cpih: { series: cpihSeries, latest: cpihSeries[cpihSeries.length - 1]! }
};

/**
 * Each GB region's typical pay for the saved job and its average rent, behind the default
 * "Where your job goes furthest" answer (openspec regions-ranking). The North East is estimated,
 * Wales has no figure (ONS publishes none, not even an estimate), and the rest are published.
 */
export const REGION_FIGURES: RegionFigures[] = [
  { gss: 'E12000001', typicalPay: 47000, basis: 'regional-estimated', rent: 730 },
  { gss: 'E12000002', typicalPay: 51000, basis: 'regional', rent: 1010 },
  { gss: 'E12000003', typicalPay: 47000, basis: 'regional', rent: 900 },
  { gss: 'E12000004', typicalPay: 47000, basis: 'regional', rent: 990 },
  { gss: 'E12000005', typicalPay: 49000, basis: 'regional', rent: 1000 },
  { gss: 'E12000006', typicalPay: 54000, basis: 'regional', rent: 1330 },
  { gss: 'E12000007', typicalPay: 64000, basis: 'regional', rent: 2250 },
  { gss: 'E12000008', typicalPay: 56000, basis: 'regional', rent: 1480 },
  { gss: 'E12000009', typicalPay: 51000, basis: 'regional', rent: 1250 },
  { gss: 'W92000004', typicalPay: null, basis: 'national', rent: 860 },
  { gss: 'S92000003', typicalPay: 47000, basis: 'regional', rent: 1000 }
];
/** Northern Ireland isn't ranked, but someone living there keeps their own figure. */
export const NORTHERN_IRELAND_RENT = 874;

// one month of Pacific division CPI-U a step from Jan 2024 to Nov 2026, rising 0.25% a month, with
// October 2025 missing as BLS never published it (the 2025 shutdown)
const usCpiSeries = Array.from({ length: 35 }, (_, index) => ({
  month: `${2024 + Math.floor(index / 12)}-${String((index % 12) + 1).padStart(2, '0')}`,
  index: 340 * 1.0025 ** index
})).filter(({ month }) => month !== '2025-10');
const PACIFIC = divisionForState('US-CA')!;

/**
 * The official figures behind "How far your pay goes" for someone living in California (openspec
 * us-take-home-living, us-living.html): BLS pay, Census rent and home value, Pacific CPI.
 */
export const US_MONEY_FIGURES: Omit<UsMoneyAndPlaceInputs, 'profile' | 'entries'> = {
  typicalPay: { annualPay: 151000, national: false },
  rent: { average: 2160, year: 2024 },
  homeValue: { average: 795000, year: 2024 },
  cpi: { series: usCpiSeries, latest: usCpiSeries[usCpiSeries.length - 1]! },
  cpiScope: { divisionId: PACIFIC.id, divisionName: PACIFIC.name, states: [...PACIFIC.states] }
};

/**
 * Each state's typical pay for the saved job and its rent, behind the US ranking: every state and
 * DC has figures but Wyoming, which BLS publishes none for, so it sits at the bottom.
 */
export const US_STATE_FIGURES: StateFigures[] = US_STATES.map((state, index) => ({
  code: state.code,
  typicalPay: state.code === 'US-WY' ? null : 98000 + ((index * 3517) % 60000),
  rent: 1000 + ((index * 211) % 1300)
})).map((figures) =>
  figures.code === 'US-CA' ? { ...figures, typicalPay: 151000, rent: 2160 } : figures
);

type PayComparisonMock = {
  salary: number;
  typicalPay: number;
  lowMark: number | null;
  highMark: number | null;
  jobGroupName: string;
  areaName: string;
  accountLocation: string | null;
  basis: string;
  dataYear: number | null;
} & Record<string, unknown>;

/**
 * A "Your pay" answer for a pounds account that lives where it works (openspec dashboard;
 * us-accounts-profile): one comparison, paid and shown in pounds.
 */
export const ukPayReady = (work: PayComparisonMock): Record<string, unknown> => ({
  status: 'ready',
  work: {
    currency: 'GBP',
    comparedSalary: work.salary,
    comparedCurrency: 'GBP',
    markKind: work.lowMark === null ? 'none' : 'quartile',
    difference: work.salary - work.typicalPay,
    source: 'ons',
    fxUsed: null,
    ...work
  },
  home: null,
  homeNeedsJobGroup: false,
  crossCountrySummary: null,
  paidSalary: work.salary,
  payCurrency: 'GBP',
  homeSalary: work.salary,
  homeCurrency: 'GBP',
  salaryConversion: null
});

/** The dashboard pay card's comparison for PROFILE: the South East. */
export const PAY_WORK = {
  salary: PROFILE.salary,
  typicalPay: 61200,
  lowMark: 47900,
  highMark: 80100,
  jobGroupName: PROFILE.matchedRole,
  areaName: 'South East',
  accountLocation: PROFILE.location,
  basis: 'regional',
  dataYear: 2025
};
export const PAY_READY = ukPayReady(PAY_WORK);

export const SKILL_SUGGESTIONS = ['Financial modelling', 'IFRS reporting', 'Cash flow forecasting'];

const fail = (route: Route, status: number, reason: string): Promise<void> =>
  route.fulfill({
    status,
    json: { statusCode: status, statusMessage: 'Refused.', data: { reason } }
  });

/**
 * The other country's take-home settings, as `getConsumerMoneyAndPlace` adds them to a ready
 * reading (us-job-comparisons).
 */
const withAbroadTakeHome = (
  result: MoneyAndPlaceResponse,
  profile: TakeHomeSettingsProfile
): MoneyAndPlaceResponse => {
  if (result.status !== 'ready') {
    return result;
  }
  return result.country === 'uk'
    ? { ...result, abroadTakeHome: takeHomeSettingsFor(profile, 'usa') }
    : { ...result, abroadTakeHome: takeHomeSettingsFor(profile, 'uk') };
};

export const mockAll = async (
  page: Page,
  {
    upload,
    read,
    save,
    list,
    profile = {},
    verified = true,
    cvs = [],
    versions = [],
    factors = {},
    skillsUnavailable = false,
    titleMatches = {},
    score = {},
    pay,
    salaryEntries = [],
    salaryDismissal = null,
    salaryHistory,
    credits = {},
    reports = {},
    moneyAndPlace,
    regionsRanking,
    otherRoles,
    paths,
    pathsState = {},
    pathsDive = {},
    regionFigures = REGION_FIGURES,
    usMoneyFigures = US_MONEY_FIGURES,
    stateFigures = US_STATE_FIGURES,
    usAccountsOff = false,
    exchangeRate = { usdPerGbp: 1.27, date: '2026-12-24' }
  }: CvMocks = {}
): Promise<Mocked> => {
  const calls = Object.assign([] as Calls, {
    saved: cvs.map((cv) => ({ ...cv })),
    versions: versions.map((version) => structuredClone(version)),
    salary: {
      entries: sortSalaryEntries(salaryEntries.map((item) => ({ ...item }))),
      dismissal: salaryDismissal,
      salary: profile.salary === undefined ? PROFILE.salary : profile.salary
    } as SalaryState,
    credits: (credits.entries ?? (verified ? [WELCOME_ENTRY] : [])).map((entry) => ({ ...entry })),
    toolCosts: { ...DEFAULT_TOOL_COSTS, ...credits.toolCosts } as ToolCreditCostMap,
    verified,
    account: {
      freeCvReadUsedAt: profile.freeCvReadUsedAt ?? null,
      defaultAiDepth: profile.defaultAiDepth ?? null,
      pdfName: profile.pdfName ?? null,
      reportStyle: profile.reportStyle ?? 'bold',
      location: profile.location === undefined ? PROFILE.location : profile.location,
      locationGss: profile.locationGss === undefined ? PROFILE.locationGss : profile.locationGss,
      homeLocation: profile.homeLocation ?? null,
      homeLocationGss: profile.homeLocationGss ?? null,
      liveWhereYouWork: profile.liveWhereYouWork ?? false,
      studentLoan: profile.studentLoan ?? null,
      pensionPct: profile.pensionPct ?? null,
      pensionMethod: profile.pensionMethod ?? null,
      filingStatus: profile.filingStatus ?? null,
      retirement401kPct: profile.retirement401kPct ?? null
    },
    reports: undefined as unknown as ReportsState,
    paths: {
      unlocked: pathsState.unlocked ?? false,
      freeFromTree: pathsState.freeFromTree ?? false,
      chosen: pathsState.chosen ?? null,
      kept: pathsState.kept ?? [],
      compared: [] as string[][],
      cvSkills: pathsState.cvSkills ?? null,
      treeSoc: pathsState.treeSoc ?? null,
      reportDeleted: pathsState.reportDeleted ?? false,
      reportUpdatedAt: '2026-12-30T10:00:00.000Z',
      families: pathsState.families ?? PATHS_TREE_FAMILIES
    },
    dive: {
      job: pathsDive.job ?? null,
      dives: structuredClone(pathsDive.dives ?? []),
      hold: pathsDive.hold ?? false,
      outcome: pathsDive.outcome ?? 'ready',
      starts: [],
      comparisons: [] as PathCompareDetailResponse[],
      compareStarts: [] as Record<string, unknown>[]
    }
  });
  // the credits server (openspec credits): the purchase a checkout starts is "added by the
  // webhook" only after `fulfilAfter` polls, as the real one lands a moment after the return
  let pendingBundle: string | null = null;
  let polls = 0;
  const creditsResponse = (sessionId: string | null): Record<string, unknown> => {
    // the server grants the welcome credits on the first read after the email is verified
    if (
      calls.verified &&
      !credits.entries &&
      !calls.credits.some(({ kind }) => kind === 'welcome')
    ) {
      calls.credits.push({ ...WELCOME_ENTRY });
    }
    if (sessionId && pendingBundle) {
      polls += 1;
      if (polls > (credits.fulfilAfter ?? 1)) {
        const bundle = creditBundleById(pendingBundle)!;
        const balance = calls.credits.reduce((sum, entry) => sum + entry.amount, 0);
        // charged where the user lives, as the real checkout is; tax only ever on dollars
        const currency = purchaseCurrency();
        const tax = currency === 'USD' ? (credits.taxMinor ?? 0) : 0;
        calls.credits.push(
          ledgerEntry(
            `purchase_${sessionId}`,
            'purchase',
            bundle.credits,
            balance + bundle.credits,
            new Date().toISOString(),
            {
              bundleId: bundle.id,
              currency,
              priceMinor: bundlePriceFor(bundle, currency).amountMinor,
              taxMinor: tax > 0 ? tax : null,
              stripeCheckoutSessionId: sessionId
            }
          )
        );
        pendingBundle = null;
      }
    }
    const balance = calls.credits.reduce((sum, entry) => sum + entry.amount, 0);
    const added = sessionId
      ? calls.credits.find((entry) => entry.stripeCheckoutSessionId === sessionId)
      : undefined;
    return {
      balance,
      gauge: computeCreditGauge(balance, calls.credits),
      entries: sortLedgerEntries(calls.credits).map((entry) =>
        toCreditHistoryEntry(entry, balance, Date.now())
      ),
      checkoutFulfilled: added ? { credits: added.amount } : null,
      currency: purchaseCurrency(),
      toolCosts: calls.toolCosts
    };
  };
  // what new purchases are paid in (openspec us-credits): where the user lives, pounds while the
  // server's US accounts switch is off
  const purchaseCurrency = (): 'GBP' | 'USD' =>
    usAccountsOff
      ? 'GBP'
      : homeCurrencyOf(currentProfile() as Parameters<typeof homeCurrencyOf>[0]);
  // the profile as the server holds it now: a salary saved from the nudge changes it
  // the unlocked tree's job group, and whether it is the account's now (openspec
  // paths-gaps-and-report): an older tree keeps its report but the paths page is locked again
  const socNow = (): string | null =>
    (calls.account as Partial<typeof PROFILE>).socCode ?? profile.socCode ?? PROFILE.socCode;
  const treeSocOf = (): string | null => calls.paths.treeSoc ?? socNow();
  const treeIsCurrent = (): boolean => calls.paths.unlocked && treeSocOf() === socNow();
  const currentProfile = (): typeof PROFILE & { chosenPath?: CareerPathView | null } => ({
    ...PROFILE,
    ...profile,
    ...calls.account,
    salary: calls.salary.salary as number,
    // paid in pounds where they live: the figure as paid is the salary
    paidSalary: calls.salary.salary as number,
    // the dashboard's next move (openspec paths-unlock), on the unlocked tree only
    chosenPath:
      treeIsCurrent() && calls.paths.chosen
        ? treePathView(calls.paths.chosen, calls.salary.salary)
        : null
  });
  const creditsBalance = (): number => calls.credits.reduce((sum, entry) => sum + entry.amount, 0);
  /** Spends credits as the server does, free ones first; the balance after, or null when short. */
  const spendCredits = (
    toolId: 'define_your_path' | 'define_your_path_dive' | 'define_your_path_compare',
    cost: number,
    targetId: string | null,
    targetName: string
  ): number | null => {
    const plan = planCreditSpend(creditsBalance(), calls.credits, cost);
    if (!plan) {
      return null;
    }
    for (const update of plan.bundleUpdates) {
      const bundle = calls.credits.find((entry) => entry.id === update.id)!;
      bundle.remainingCredits = update.remainingCredits;
    }
    calls.credits.push(
      ledgerEntry(
        `spend-${calls.credits.length}`,
        'spend',
        -cost,
        plan.balanceAfter,
        new Date().toISOString(),
        {
          actorType: 'user',
          toolId,
          depth: null,
          targetId,
          targetName,
          allocations: plan.allocations
        }
      )
    );
    return plan.balanceAfter;
  };
  const latestProfile = (): ConfirmedCvProfile | null =>
    (calls.versions[0]?.profile as unknown as ConfirmedCvProfile | undefined) ?? null;
  let nextSalaryId = 1;
  const scorer = createScoreServer(calls.versions as never, score);
  // the reports server reads the same versions, so a new score shows on the report and its link
  // a dived path's plan in its report (openspec paths-dive): the chosen path's, and the others'
  const planOfDive = (dive: MockDive): ReportPathPlan => ({
    diveId: dive.id,
    favouriteVersion: dive.favouriteVersion,
    versionCount: dive.versions.length,
    plan: (
      dive.versions.find((entry) => entry.version === dive.favouriteVersion) ?? dive.versions[0]!
    ).plan,
    plannedMoves: dive.plannedMoves,
    totalMoves: dive.socs.length
  });
  const reportPlans = (
    chosen: string[] | null
  ): { chosenPlan: ReportPathPlan | null; keptPlans: Record<string, ReportPathPlan> } => {
    const chosenDive = chosen
      ? calls.dive.dives.find((dive) => routeKey(dive.socs) === routeKey(chosen))
      : undefined;
    return {
      chosenPlan: chosenDive ? planOfDive(chosenDive) : null,
      keptPlans: Object.fromEntries(
        calls.dive.dives
          .filter((dive) => dive !== chosenDive)
          .map((dive) => [routeKey(dive.socs), planOfDive(dive)])
      )
    };
  };
  const reportsServer = createReportsServer(
    calls.versions as never,
    () => ({
      displayName: currentProfile().displayName,
      pdfName: calls.account.pdfName,
      jobTitle: currentProfile().jobTitle
    }),
    reports,
    {
      read: () => {
        const soc = treeSocOf();
        if (!calls.paths.unlocked || calls.paths.reportDeleted || !soc) {
          return null;
        }
        const profile = currentProfile();
        const ready = pathsReady(profile);
        const userPay = calls.salary.salary;
        const chosen = calls.paths.chosen;
        return {
          socCode: soc,
          country: profile.country === 'usa' ? 'usa' : 'uk',
          currency: profile.payCurrency,
          workAreaName: profile.location ?? null,
          jobTitle: profile.jobTitle,
          jobGroupTitle:
            soc === profile.socCode && ready.status === 'ready'
              ? ready.jobGroupTitle
              : (PATHS_TREE_JOBS[soc]?.g ?? soc),
          userPay,
          isCurrentJobGroup: soc === profile.socCode,
          chosenPath: chosen ? treePathView(chosen, userPay) : null,
          chosenEndNationalPay: chosen ? (PATHS_TREE_JOBS[chosen.at(-1)!]?.p ?? null) : null,
          keptPaths: [
            ...calls.paths.kept,
            ...[...calls.dive.dives.map((dive) => dive.socs), ...calls.paths.compared].filter(
              (socs, index, all) =>
                !calls.paths.kept.some((kept) => routeKey(kept) === routeKey(socs)) &&
                all.findIndex((other) => routeKey(other) === routeKey(socs)) === index
            )
          ].map((socs) => treePathView(socs, userPay)),
          paidKeptKeys: [
            ...calls.dive.dives.map((dive) => routeKey(dive.socs)),
            ...calls.paths.compared.map(routeKey)
          ],
          // newest first, each with its favourite version
          comparisons: [...calls.dive.comparisons].reverse().map((entry) => ({
            compareId: entry.id,
            routeAKey: entry.routeAKey,
            routeBKey: entry.routeBKey,
            endTitleA: entry.endTitleA,
            endTitleB: entry.endTitleB,
            favouriteVersion: entry.favouriteVersion,
            versionCount: entry.versionCount,
            result: entry.versions.find((version) => version.version === entry.favouriteVersion)!
              .result
          })),
          ...reportPlans(chosen),
          topPaths: ready.status === 'ready' ? ready.paths : [],
          essentialSkills: PATHS_TREE_SKILLS,
          cvMatchedSkillIds: calls.paths.cvSkills,
          updatedAt: calls.paths.reportUpdatedAt
        };
      },
      delete: (): void => {
        calls.paths.reportDeleted = true;
      }
    }
  );
  calls.reports = reportsServer.state;
  const diveServer = createPathDiveServer(calls.dive, {
    tree: () => (treeIsCurrent() ? treeSocOf() : null),
    startTitle: () => currentProfile().jobTitle ?? '',
    stepOf: (soc) => ({
      soc,
      title: PATHS_TREE_JOBS[soc]?.t ?? soc,
      groupTitle: PATHS_TREE_JOBS[soc]?.g ?? soc,
      overlap: 0.3
    }),
    isTreeRoute: (socs) => PATHS_TREE_ROUTES.some((entry) => routeKey(entry.s) === routeKey(socs)),
    cost: (moves) => creditCostFor('define_your_path_dive', moves, calls.toolCosts),
    isOffered: isOfferedDiveLength,
    balance: creditsBalance,
    charge: (cost, diveId, title, tool = 'define_your_path_dive') =>
      spendCredits(tool, cost, diveId, title) !== null,
    // a path kept free and then dived is kept by its plan now, outside the five
    onReady: (dive) => {
      calls.paths.kept = calls.paths.kept.filter((socs) => routeKey(socs) !== routeKey(dive.socs));
      if (!calls.paths.reportDeleted) {
        calls.paths.reportUpdatedAt = new Date().toISOString();
      }
    },
    priceAboveShown,
    compareCost: () => creditCostFor('define_your_path_compare', null, calls.toolCosts),
    // both paths are kept by the comparison, outside the five (openspec paths-compare)
    onCompared: (socsA, socsB) => {
      const keys = [routeKey(socsA), routeKey(socsB)];
      calls.paths.kept = calls.paths.kept.filter((socs) => !keys.includes(routeKey(socs)));
      calls.paths.compared = [
        ...calls.paths.compared.filter((socs) => !keys.includes(routeKey(socs))),
        [...socsA],
        [...socsB]
      ];
      if (!calls.paths.reportDeleted) {
        calls.paths.reportUpdatedAt = new Date().toISOString();
      }
    }
  });
  const store = calls.saved;
  let nextId = 1;
  // CI runs a production build pointed at the live GA property (CODE_STANDARDS §10)
  await blockAnalytics(page);
  await page.route(/firestore\.googleapis\.com/, (route) => route.abort());
  await page.route(/algolia\.net|algolianet\.com/, (route) => route.abort());
  await page.route(/identitytoolkit\.googleapis\.com|securetoken\.googleapis\.com/, (route) =>
    route.abort()
  );
  const session = {
    idToken: idToken(calls.verified),
    email: EMAIL,
    refreshToken: 'refresh-token',
    expiresIn: '3600',
    localId: UID
  };
  await page.route(/accounts:signInWithPassword/, (route) =>
    route.fulfill({
      json: { kind: 'identitytoolkit#VerifyPasswordResponse', registered: true, ...session }
    })
  );
  await page.route(/accounts:lookup/, (route) =>
    route.fulfill({
      json: {
        users: [
          {
            localId: UID,
            email: EMAIL,
            emailVerified: calls.verified,
            providerUserInfo: [{ providerId: 'password', email: EMAIL, federatedId: EMAIL }],
            createdAt: String(Date.now()),
            lastLoginAt: String(Date.now())
          }
        ]
      }
    })
  );
  await page.route(/securetoken\.googleapis\.com/, (route) =>
    route.fulfill({
      json: {
        access_token: idToken(calls.verified),
        id_token: idToken(calls.verified),
        expires_in: '3600',
        token_type: 'Bearer',
        refresh_token: 'refresh-token',
        user_id: UID
      }
    })
  );
  await page.route('**/api/__session', (route) => route.fulfill({ status: 200, body: '' }));
  // the role title lookup the career profile's auto-match runs first
  await page.route(/\/api\/engine\/match-title/, (route) => {
    const title = new URL(route.request().url()).searchParams.get('title') ?? '';
    return route.fulfill({ json: { matches: titleMatches[title] ?? [] } });
  });

  // a public report link (openspec report-framework): no sign-in
  await page.route(/\/api\/reports\/public\//, (route) => reportsServer.handlePublic(route));

  await page.route(/\/api\/account(\/|$)/, async (route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    const method = request.method();
    const isUpload = path === '/api/account/cv/upload';
    const body = isUpload || !request.postData() ? null : request.postDataJSON();
    calls.push({ call: `${method} ${path}`, body });
    if (!request.headers().authorization?.startsWith('Bearer ')) {
      return route.fulfill({ status: 401, json: { statusMessage: 'Sign in to continue.' } });
    }
    if (path.startsWith('/api/account/reports')) {
      if (await reportsServer.handle(route, path, method, body)) {
        return;
      }
    }
    if (path === '/api/account/credits') {
      if (credits.read && (await credits.read(route)) !== false) {
        return;
      }
      const sessionId = new URL(request.url()).searchParams.get('sessionId');
      return route.fulfill({ json: creditsResponse(sessionId) });
    }
    if (path === '/api/account/credits/checkout') {
      if (credits.checkout) {
        return credits.checkout(route);
      }
      const { bundleId, consentAccepted, returnTo } = body as {
        bundleId: string;
        consentAccepted: boolean;
        returnTo?: unknown;
      };
      if (consentAccepted !== true) {
        return fail(route, 400, 'consent-required');
      }
      // like the server: null or '' means no return page
      const hasReturn = returnTo !== undefined && returnTo !== null && returnTo !== '';
      const back = hasReturn ? safeConsumerReturnPath(returnTo) : null;
      if (hasReturn && !back) {
        return fail(route, 400, 'invalid-return-path');
      }
      pendingBundle = bundleId;
      polls = 0;
      // stands in for Stripe's hosted page sending the visitor straight back
      const origin = new URL(request.url()).origin;
      const tail = back ? `&returnTo=${encodeURIComponent(back)}` : '';
      return route.fulfill({
        json: {
          url: `${origin}/account/credits?checkout=success&session_id=${CHECKOUT_SESSION_ID}${tail}`
        }
      });
    }
    if (isUpload) {
      if (store.length >= 10) {
        return fail(route, 409, 'cv-limit-reached');
      }
      return upload ? upload(route) : route.fulfill({ json: PREVIEW });
    }
    if (path === '/api/account/cv/confirm') {
      const confirm = body as { employerMode: string; editedText?: string };
      if (confirm.employerMode === 'remove_for_me') {
        return route.fulfill({
          json: {
            anonymisedText: ANONYMISED,
            employerMode: 'remove_for_me',
            employerMap: { 'Employer 1': 'Thamesford Manufacturing Ltd' },
            proposedTitle: 'Finance Director'
          }
        });
      }
      return route.fulfill({
        json: {
          anonymisedText: confirm.editedText ?? '[Candidate] ACA\nThamesford Manufacturing Ltd',
          employerMode: confirm.employerMode,
          employerMap: {},
          proposedTitle: null
        }
      });
    }
    if (path === '/api/account/cv/read') {
      if (read) {
        return read(route);
      }
      const { cvId, depth, makeDefault, expectedCost } = body as {
        cvId: string;
        depth: AiDepth;
        makeDefault?: boolean;
        expectedCost?: unknown;
      };
      const readAt = new Date().toISOString();
      const target = store.find((cv) => cv.id === cvId);
      // after the free read, priced and spent the way the server does (spend-credits)
      let paid: { creditsBalance: number } | null = null;
      if (calls.account.freeCvReadUsedAt) {
        const cost = creditCostFor('cv_reread', depth, calls.toolCosts);
        // a price above the one the page showed is refused before anything is charged
        if (priceAboveShown(cost, expectedCost)) {
          return priceChanged(route, cost);
        }
        const plan = planCreditSpend(creditsBalance(), calls.credits, cost);
        if (!plan) {
          return fail(route, 402, 'insufficient-credits');
        }
        for (const update of plan.bundleUpdates) {
          const bundle = calls.credits.find((entry) => entry.id === update.id)!;
          bundle.remainingCredits = update.remainingCredits;
        }
        calls.credits.push(
          ledgerEntry(`spend-${calls.credits.length}`, 'spend', -cost, plan.balanceAfter, readAt, {
            actorType: 'user',
            toolId: 'cv_reread',
            depth,
            targetId: cvId,
            targetName: target?.name ?? null,
            allocations: plan.allocations
          })
        );
        paid = { creditsBalance: plan.balanceAfter };
      } else {
        calls.account.freeCvReadUsedAt = readAt;
      }
      if (makeDefault) {
        calls.account.defaultAiDepth = depth;
      }
      if (target) {
        target.read = { data: CV_READ_DATA, depth, readAt };
      }
      return route.fulfill({ json: { cvId, cv: CV_READ_DATA, depth, readAt, ...paid } });
    }
    if (path === '/api/account/cv') {
      if (method === 'GET') {
        return list ? list(route) : route.fulfill({ json: { cvs: store } });
      }
      if (save) {
        return save(route);
      }
      if (store.length >= 10) {
        return fail(route, 409, 'cv-limit-reached');
      }
      const request = body as { name: string; inUse?: boolean; employerMode: string };
      const inUse = store.length === 0 ? true : (request.inUse ?? true);
      const now = new Date().toISOString();
      const created: MockSavedCv = {
        id: `new-${nextId++}`,
        name: request.name,
        anonymisedText: ANONYMISED,
        wordCount: ANONYMISED.split(/\s+/).length,
        employerMode: request.employerMode,
        inUse,
        read: null,
        createdAt: now,
        updatedAt: now
      };
      if (inUse) {
        store.forEach((cv) => (cv.inUse = false));
      }
      store.unshift(created);
      return route.fulfill({ status: 201, json: { cv: created } });
    }
    // the career profile (openspec cv-confirm-form), worked out the way the server does
    const scorePath = /^\/api\/account\/cv\/versions\/(\d+)\/score$/.exec(path);
    if (scorePath) {
      return scorer.handle(route, method, Number(scorePath[1]), body);
    }
    if (path === '/api/account/cv/versions') {
      if (method === 'GET') {
        // a latest version saved before scoring asks for consent, as the server shows it
        const consent = scorer.meta().aiConsentGiven;
        const listed = calls.versions.map((version, index) =>
          index === 0 && version.scoreStatus === null
            ? { ...version, scoreStatus: consent ? 'ai_unavailable' : 'consent_required' }
            : version
        );
        return route.fulfill({ json: { versions: listed, ...scorer.meta() } });
      }
      const request = body as {
        source: MockVersion['source'];
        sourceCvId: string | null;
        profile: MockVersion['profile'];
        aiConsent?: boolean;
      };
      if (!scorer.readyToSave(request)) {
        return fail(route, 400, 'ai-consent-required');
      }
      // the server refuses a source CV that's no longer saved
      if (request.sourceCvId !== null && !store.some((cv) => cv.id === request.sourceCvId)) {
        return fail(route, 404, 'cv-not-found');
      }
      const next = Math.max(0, ...calls.versions.map((item) => item.version)) + 1;
      const created = savedVersion(
        next,
        request.profile,
        {
          source: request.source,
          sourceCvId: request.sourceCvId,
          sourceCvName: store.find((cv) => cv.id === request.sourceCvId)?.name ?? null,
          skillsFallback: skillsUnavailable,
          createdAt: new Date().toISOString(),
          // the user's answers carry on to the next version
          answers: structuredClone(calls.versions[0]?.answers ?? unscored().answers)
        },
        skillsUnavailable ? {} : factors
      );
      calls.versions.unshift(created);
      calls.versions.splice(10);
      scorer.scoreNew(created as never);
      return route.fulfill({
        status: 201,
        json: { version: created, versions: calls.versions, ...scorer.meta() }
      });
    }
    if (path === '/api/account/skills/suggest') {
      const soc = new URL(request.url()).searchParams.get('soc');
      return route.fulfill({
        json: skillsUnavailable
          ? { soc, skills: [], unavailable: true }
          : {
              soc,
              skills: SKILL_SUGGESTIONS.map((label) => ({ label, importance: 'essential' })),
              unavailable: false
            }
      });
    }
    if (path === '/api/account/cv/transfer-factors') {
      const { otherSocs } = body as { currentSoc: string; otherSocs: string[] };
      return route.fulfill({
        json: {
          factors: Object.fromEntries(otherSocs.map((soc) => [soc, factors[soc] ?? 0.1])),
          unavailable: skillsUnavailable
        }
      });
    }
    const one = /^\/api\/account\/cv\/([^/]+)$/.exec(path);
    if (one) {
      const index = store.findIndex((cv) => cv.id === one[1]);
      const target = store[index];
      if (!target) {
        return fail(route, 404, 'cv-not-found');
      }
      if (method === 'PATCH') {
        const patch = body as { name?: string; inUse?: true };
        if (patch.name !== undefined) {
          target.name = patch.name;
        }
        if (patch.inUse) {
          store.forEach((cv) => (cv.inUse = cv.id === target.id));
        }
        return route.fulfill({ json: { cv: target, cvs: store } });
      }
      if (method === 'DELETE') {
        store.splice(index, 1);
        if (target.inUse && store[0]) {
          store[0].inUse = true;
        }
        return route.fulfill({
          json: { deleted: true, inUseId: store.find((cv) => cv.inUse)?.id ?? null }
        });
      }
    }
    if (path === '/api/account/pay') {
      if (pay) {
        return pay(route);
      }
      const salary = calls.salary.salary ?? 0;
      return route.fulfill({
        json: ukPayReady({ ...PAY_WORK, salary })
      });
    }
    // "How far your pay goes" (openspec money-and-place): the real calculation
    if (path === '/api/account/money-and-place') {
      if (moneyAndPlace) {
        return moneyAndPlace(route);
      }
      // living in the US (openspec us-take-home-living): the US calculation, or "coming soon"
      // while the server's switch is off
      const place = placeContextOf(currentProfile());
      if (place?.living.gss.startsWith('US-')) {
        return route.fulfill({
          json: usAccountsOff
            ? { status: 'coming_soon', place }
            : withAbroadTakeHome(
                computeUsMoneyAndPlace({
                  ...usMoneyFigures,
                  profile: currentProfile(),
                  entries: calls.salary.entries
                }),
                currentProfile()
              )
        });
      }
      return route.fulfill({
        json: withAbroadTakeHome(
          computeMoneyAndPlace({
            ...MONEY_FIGURES,
            profile: currentProfile(),
            entries: calls.salary.entries
          }),
          currentProfile()
        )
      });
    }
    // Other roles for you (openspec other-roles): five roles with official pay where they work
    if (path === '/api/account/other-roles') {
      if (otherRoles) {
        return otherRoles(route);
      }
      const profile = currentProfile();
      if (profile.country === 'usa' && usAccountsOff) {
        return route.fulfill({ json: { status: 'coming_soon' } });
      }
      const scored = calls.versions[0]?.scoreStatus === 'scored';
      return route.fulfill({ json: otherRolesReady(profile, scored) });
    }
    // Define Your Path (openspec define-your-path): the free five and the locked counts, or the
    // whole tree once unlocked (openspec paths-unlock)
    const pathsAnswer = (): CareerPathsResponse =>
      treeIsCurrent()
        ? pathsUnlocked(currentProfile(), {
            ...calls.paths,
            dives: calls.dive.dives,
            comparisons: calls.dive.comparisons
          })
        : pathsReady(currentProfile());
    if (path === '/api/account/paths') {
      if (paths) {
        return paths(route);
      }
      const profile = currentProfile();
      if (profile.country === 'usa' && usAccountsOff) {
        return route.fulfill({ json: { status: 'coming_soon' } });
      }
      return route.fulfill({ json: pathsAnswer() });
    }
    // "How do I get here?" (openspec paths-dive)
    if (
      path.startsWith('/api/account/paths/dive') ||
      path.startsWith('/api/account/paths/compare')
    ) {
      if (!calls.verified) {
        return fail(route, 403, 'email-verification-required');
      }
      if (await diveServer.handle(route, path, method, body)) {
        return;
      }
    }
    // the unlock, charged like the server: once, from free credits first, refused when short
    if (path === '/api/account/paths/unlock') {
      if (!calls.verified) {
        return fail(route, 403, 'email-verification-required');
      }
      if (treeIsCurrent()) {
        return route.fulfill({
          json: { ...pathsAnswer(), creditsBalance: creditsBalance(), alreadyUnlocked: true }
        });
      }
      const cost = creditCostFor('define_your_path', null, calls.toolCosts);
      if (priceAboveShown(cost, (body as { expectedCost?: unknown } | null)?.expectedCost)) {
        return priceChanged(route, cost);
      }
      const balanceAfter = spendCredits(
        'define_your_path',
        cost,
        currentProfile().socCode,
        'Finance and investment analysts and advisers'
      );
      if (balanceAfter === null) {
        return fail(route, 402, 'insufficient-credits');
      }
      calls.paths.unlocked = true;
      return route.fulfill({
        json: { ...pathsAnswer(), creditsBalance: balanceAfter, alreadyUnlocked: false }
      });
    }
    if (path === '/api/account/paths/chosen') {
      if (!treeIsCurrent()) {
        return fail(route, 403, 'paths-locked');
      }
      const chosen = body as { socs?: string[]; clear?: true };
      const known =
        chosen.socs &&
        PATHS_TREE_ROUTES.some((entry) => routeKey(entry.s) === routeKey(chosen.socs!));
      if (!chosen.clear && !known) {
        return route.fulfill({ status: 400, json: { statusMessage: 'Choose one of your paths.' } });
      }
      calls.paths.chosen = chosen.clear ? null : chosen.socs!;
      // a new chosen path brings a deleted report back; clearing only moves its date
      if (!chosen.clear) {
        calls.paths.reportDeleted = false;
      }
      calls.paths.reportUpdatedAt = new Date().toISOString();
      const view = calls.paths.chosen
        ? treePathView(calls.paths.chosen, calls.salary.salary)
        : null;
      return route.fulfill({
        json: { chosenPath: view, pays: treePays(calls.paths.chosen ?? []) }
      });
    }
    // Keep going and kept paths (openspec paths-gaps-and-report)
    if (path === '/api/account/paths/keep-going') {
      if (!treeIsCurrent()) {
        return fail(route, 403, 'paths-locked');
      }
      const soc = new URL(request.url()).searchParams.get('soc') ?? '';
      return route.fulfill({ json: keepGoingFrom(soc, calls.salary.salary) });
    }
    if (path === '/api/account/paths/kept') {
      const input = body as { socCode?: string; socs?: string[]; remove?: string[] };
      const socCode = input.socCode ?? currentProfile().socCode;
      if (!calls.paths.unlocked || socCode !== treeSocOf()) {
        return fail(route, 403, 'paths-locked');
      }
      const wanted = input.socs ?? input.remove ?? [];
      const known = PATHS_TREE_ROUTES.some((entry) => routeKey(entry.s) === routeKey(wanted));
      if (!known) {
        return route.fulfill({ status: 400, json: { statusMessage: 'Choose one of your paths.' } });
      }
      const kept = calls.paths.kept;
      const already = kept.some((socs) => routeKey(socs) === routeKey(wanted));
      if (input.socs && !already) {
        if (kept.length >= MAX_KEPT_PATHS) {
          return fail(route, 409, 'kept-paths-limit');
        }
        calls.paths.kept = [...kept, wanted];
      } else if (input.remove) {
        if (calls.dive.dives.some((dive) => routeKey(dive.socs) === routeKey(wanted))) {
          return fail(route, 409, 'cannot-remove-dived-path');
        }
        if (calls.paths.compared.some((socs) => routeKey(socs) === routeKey(wanted))) {
          return fail(route, 409, 'cannot-remove-paid-path');
        }
        calls.paths.kept = kept.filter((socs) => routeKey(socs) !== routeKey(wanted));
      }
      if (!calls.paths.reportDeleted) {
        calls.paths.reportUpdatedAt = new Date().toISOString();
      }
      return route.fulfill({
        json: {
          socCode,
          keptPathKeys: [
            ...new Set([
              ...calls.paths.kept.map(routeKey),
              ...calls.dive.dives.map((dive) => routeKey(dive.socs)),
              ...calls.paths.compared.map(routeKey)
            ])
          ],
          keptCount: calls.paths.kept.length
        }
      });
    }
    if (path === '/api/account/paths/pay') {
      if (!treeIsCurrent()) {
        return fail(route, 403, 'paths-locked');
      }
      const socs = (new URL(request.url()).searchParams.get('socs') ?? '').split(',');
      return route.fulfill({ json: { pays: treePays(socs) } });
    }
    // "Where your job goes furthest" (openspec regions-ranking): the real ranking
    if (path === '/api/account/regions-ranking') {
      if (regionsRanking) {
        return regionsRanking(route);
      }
      const profile = currentProfile();
      const living = placeContextOf(profile)?.living.gss;
      if (living?.startsWith('US-')) {
        return route.fulfill({
          json: usAccountsOff
            ? { status: 'unsupported_country' }
            : computeUsRegionsRanking({ profile, states: stateFigures })
        });
      }
      return route.fulfill({
        json: computeRegionsRanking({
          country: profile.country,
          profile,
          regions: regionFigures,
          livingRent:
            living === 'N92000002'
              ? NORTHERN_IRELAND_RENT
              : (regionFigures.find((region) => region.gss === living)?.rent ?? null)
        })
      });
    }
    // today's rate, worked out from the ECB's euro rates (openspec exchange-rates)
    if (path === '/api/account/exchange-rate') {
      return exchangeRate
        ? route.fulfill({ json: { source: 'ECB', ...exchangeRate } })
        : fail(route, 503, 'rate-unavailable');
    }
    // salary history and the nudge (openspec dashboard-history), with the server's own rules
    if (path === '/api/account/salary-history') {
      if (method === 'GET') {
        return salaryHistory
          ? salaryHistory(route)
          : route.fulfill({
              json: { entries: calls.salary.entries, dismissal: calls.salary.dismissal }
            });
      }
      const write = body as {
        action: 'save' | 'unchanged' | 'previous';
        salary?: number;
        month?: string;
      };
      // an earlier salary (openspec money-and-place): before the newest entry, nothing else changes
      if (write.action === 'previous') {
        const newest = calls.salary.entries[0];
        if (!newest) {
          return fail(route, 400, 'no-salary');
        }
        if (!write.month || write.month >= newest.date.slice(0, 7)) {
          return fail(route, 400, 'previous-not-earlier');
        }
        calls.salary.entries = sortSalaryEntries([
          {
            id: `previous-${nextSalaryId++}`,
            amount: write.salary ?? 0,
            date: `${write.month}-01T00:00:00.000Z`,
            source: 'previous',
            roleTitle: null
          },
          ...calls.salary.entries
        ]);
        return route.fulfill({
          status: 201,
          json: {
            profile: currentProfile(),
            entries: calls.salary.entries,
            dismissal: calls.salary.dismissal
          }
        });
      }
      const amount = write.action === 'save' ? (write.salary ?? null) : calls.salary.salary;
      if (amount === null) {
        return fail(route, 400, 'no-salary');
      }
      calls.salary.entries = sortSalaryEntries([
        {
          id: `nudge-${nextSalaryId++}`,
          amount,
          date: new Date().toISOString(),
          source: amount === calls.salary.salary ? 'unchanged' : 'nudge',
          roleTitle: currentRoleTitleOf(latestProfile())
        },
        ...calls.salary.entries
      ]);
      calls.salary.salary = amount;
      calls.salary.dismissal = null;
      return route.fulfill({
        status: 201,
        json: { profile: currentProfile(), entries: calls.salary.entries, dismissal: null }
      });
    }
    if (path === '/api/account/salary-nudge/dismiss') {
      const now = new Date();
      const nudge = evaluateSalaryNudge({
        latestEntry: calls.salary.entries[0] ?? null,
        latestProfile: latestProfile(),
        now,
        dismissal: calls.salary.dismissal
      });
      if (nudge.due) {
        calls.salary.dismissal = dismissalFor(nudge, now.toISOString());
      }
      return route.fulfill({ json: { dismissal: calls.salary.dismissal } });
    }
    if (method === 'POST' || method === 'GET') {
      return route.fulfill({ json: { profile: currentProfile(), created: false } });
    }
    // settings' AI depth (spend-credits), the PDF name and the report style (report-framework);
    // other fields keep their own mocks
    const patch = (body ?? {}) as {
      defaultAiDepth?: string | null;
      pdfName?: string | null;
      reportStyle?: 'bold' | 'light';
      workRegionGss?: string;
      homeRegionGss?: string | null;
      liveWhereYouWork?: boolean;
      studentLoan?: StudentLoanPlan | 'none' | null;
      pensionPct?: number | '' | null;
      pensionMethod?: PensionMethod | null;
      filingStatus?: UsFilingStatus;
      retirement401kPct?: number | null;
      salary?: number;
    };
    // places and take-home settings (openspec money-and-place), as the server resolves them
    const PLACE_KEYS = [
      'workRegionGss',
      'homeRegionGss',
      'liveWhereYouWork',
      'studentLoan',
      'pensionPct',
      'pensionMethod',
      'filingStatus',
      'retirement401kPct'
    ];
    if (
      method === 'PATCH' &&
      path === '/api/account' &&
      Object.keys(patch).some((key) => PLACE_KEYS.includes(key))
    ) {
      const region = (gss: string | null | undefined): { name: string; gss: string } | null =>
        UK_REGIONS.find((item) => item.gss === gss) ?? null;
      const account = calls.account;
      // the profile form sends its salary too: a change is recorded, as the server does
      if (typeof patch.salary === 'number' && patch.salary !== calls.salary.salary) {
        calls.salary.entries = sortSalaryEntries([
          {
            id: `settings-${nextSalaryId++}`,
            amount: patch.salary,
            date: new Date().toISOString(),
            source: 'settings',
            roleTitle: currentRoleTitleOf(latestProfile())
          },
          ...calls.salary.entries
        ]);
        calls.salary.salary = patch.salary;
      }
      if (patch.workRegionGss) {
        account.location = region(patch.workRegionGss)?.name ?? null;
        account.locationGss = region(patch.workRegionGss)?.gss ?? null;
      }
      if (patch.liveWhereYouWork !== undefined) {
        account.liveWhereYouWork = patch.liveWhereYouWork;
      }
      if (patch.homeRegionGss !== undefined) {
        account.homeLocation = region(patch.homeRegionGss)?.name ?? null;
        account.homeLocationGss = region(patch.homeRegionGss)?.gss ?? null;
        if (patch.homeRegionGss) {
          account.liveWhereYouWork = false;
        }
      }
      if (account.liveWhereYouWork) {
        account.homeLocation = null;
        account.homeLocationGss = null;
      }
      if (patch.studentLoan !== undefined) {
        account.studentLoan = patch.studentLoan === 'none' ? null : patch.studentLoan;
      }
      if (patch.pensionPct !== undefined) {
        account.pensionPct = patch.pensionPct === '' ? null : patch.pensionPct;
      }
      if (patch.pensionMethod !== undefined) {
        account.pensionMethod = patch.pensionMethod;
      }
      if (patch.filingStatus !== undefined) {
        account.filingStatus = patch.filingStatus;
      }
      if (patch.retirement401kPct !== undefined) {
        account.retirement401kPct = patch.retirement401kPct;
      }
      return route.fulfill({ json: { profile: currentProfile() } });
    }
    if (
      method === 'PATCH' &&
      path === '/api/account' &&
      ('defaultAiDepth' in patch || 'pdfName' in patch || 'reportStyle' in patch)
    ) {
      if ('defaultAiDepth' in patch) {
        calls.account.defaultAiDepth = patch.defaultAiDepth ?? null;
      }
      if ('pdfName' in patch) {
        calls.account.pdfName = patch.pdfName ?? null;
      }
      if (patch.reportStyle) {
        calls.account.reportStyle = patch.reportStyle;
      }
      return route.fulfill({ json: { profile: currentProfile() } });
    }
    // deleting the account deletes its public links too
    if (method === 'DELETE' && path === '/api/account') {
      reportsServer.forgetAll();
      return route.fulfill({ json: { deleted: true, authDeleted: true } });
    }
    return route.fulfill({ status: 404, json: { statusMessage: 'Not found.' } });
  });
  return calls;
};

/**
 * Signs in on the UK site, or the US one when `origin` is given (e.g. http://ami-us.localhost:3000),
 * as a visitor who has already declined analytics. The banner slides in 500 ms after the page
 * mounts, so a check straight after `goto` finds nothing and the banner then covers the bottom of
 * the screen, where a click can land on it while it slides in (CODE_STANDARDS §10).
 */
export const signInTo = async (page: Page, path: string, origin = ''): Promise<void> => {
  const site = origin || test.info().project.use.baseURL || 'http://localhost:3000';
  await declineAnalyticsFor(page, [site]);
  await page.goto(`${origin}/account/login?redirect=${encodeURIComponent(path)}`);
  await page.getByLabel('Email', { exact: true }).fill(EMAIL);
  await page.getByLabel('Password').fill('correct-horse');
  await page.getByRole('button', { name: 'Log in', exact: true }).click();
  await expect(page).toHaveURL(new RegExp(`${path.replace(/[?]/g, '\\?')}$`));
};

export const chooseCvAndConsent = async (page: Page): Promise<void> => {
  await page.getByTestId('cv-file-input').setInputFiles(await cvFile());
  await page.getByTestId('cv-ai-consent-input').check();
};

/** Upload, confirm the name and remove employers for me, as far as the anonymised preview. */
export const reachPreview = async (page: Page): Promise<void> => {
  await chooseCvAndConsent(page);
  await page.getByTestId('cv-upload-submit').click();
  await page.getByTestId('cv-name-input').fill('Elizabeth Ward');
  await page.getByTestId('cv-employer-remove_for_me').check();
  await page.getByTestId('cv-confirm').click();
  await expect(page.getByTestId('cv-anonymised-text')).toBeVisible();
};

/** Save the career profile and land on the CV score, where every save goes (openspec cv-score). */
export const saveProfile = async (page: Page): Promise<void> => {
  await page.getByTestId('cv-profile-save').click();
  await expect(page).toHaveURL(/\/account\/score$/);
};

/** On to the saved step, keeping the suggested name. */
export const reachSaved = async (page: Page): Promise<void> => {
  await reachPreview(page);
  await page.getByTestId('cv-save-submit').click();
  await expect(page.getByTestId('cv-saved')).toBeVisible();
};
