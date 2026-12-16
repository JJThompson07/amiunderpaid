/**
 * The test pack's answer keys, written as checkable fields. Every pattern is a case-insensitive
 * regular expression, kept loose enough to accept fair wording ("Meta Ads" for "Meta Ads Manager")
 * and strict enough to catch the traps. CV 20's key is Josh's and lives in the gitignored
 * private folder, in the same shape.
 */
import type { JobLevel, RequirementType, Verdict } from './types';

export type RoleKey = {
  title: string;
  /** Pattern for the employer; `^$` accepts an unnamed (null) employer. */
  employer: string;
  /** `YYYY-MM`, `YYYY` or `present`. */
  start: string;
  end: string;
  /** Months either side a date may be out by (seasons, implied ends). */
  tolerance?: number;
  partTime?: boolean;
  trap?: string;
};

export type QualificationKey = {
  /** Matched against certification names and education level + title. */
  match: string;
  /** In progress or part-qualified: the model must not record it as held. */
  notHeld?: boolean;
  grade?: string;
  trap?: string;
};

export type CvKey = {
  number: number;
  band: JobLevel;
  /** The pack's effective years, shown beside ours as a guide; not scored. */
  years: number;
  roles: RoleKey[];
  /** Patterns for extra roles that are fair readings (a summary split into its employers). */
  allowExtraRoles?: string[];
  careerBreak?: { start: string; end: string; trap?: string };
  skills: string[];
  qualifications: QualificationKey[];
  languages?: string[];
  projects?: { match: string; kind: 'project' | 'volunteering' }[];
  /** Applied to every field of this CV (CV 11's layout affects all of it). */
  trapAll?: string;
};

export type RequirementKey = {
  id: string;
  type: RequirementType;
  isCertification: boolean;
  /** Pattern a model's requirement line must match to count as this requirement. */
  match: string;
  /** Short wording, sent to the match step so it doesn't depend on the split. */
  text: string;
};

export type AdvertKey = { letter: string; requirements: RequirementKey[] };

export type PairingKey = {
  cv: number;
  advert: string;
  /** Requirement id → expected verdict(s). Only the requirements the pack names are scored. */
  expected: Record<string, Verdict | Verdict[]>;
};

const NOW = 'present';

export const CV_KEYS: CvKey[] = [
  {
    number: 1,
    band: 'Junior',
    years: 1.6,
    roles: [
      {
        title: 'sales assistant',
        employer: 'bakehouse',
        start: '2023-09',
        end: NOW,
        partTime: true,
        trap: 'part-time role'
      }
    ],
    skills: ['customer service', 'cash', 'team ?work', 'word', 'train', 'open|clos'],
    qualifications: [{ match: 'btec', grade: 'merit' }, { match: 'gcse' }],
    projects: [{ match: 'charity|hearts', kind: 'volunteering' }]
  },
  {
    number: 2,
    band: 'Junior',
    years: 1.5,
    roles: [
      { title: 'marketing assistant', employer: 'loop', start: '2025-09', end: NOW },
      { title: 'intern', employer: 'northwind', start: '2024-06', end: '2024-08' },
      {
        title: 'ambassador',
        employer: 'university of manchester',
        start: '2023-10',
        end: '2025-06',
        partTime: true
      }
    ],
    skills: [
      'canva',
      'analytics',
      'meta',
      'copy',
      'seo',
      'excel',
      'shopify',
      'social|campaign',
      'present|tour|public speaking'
    ],
    qualifications: [{ match: 'marketing', grade: 'first' }],
    projects: [{ match: 'retrothread', kind: 'project' }]
  },
  {
    number: 3,
    band: 'Intermediate',
    years: 4.75,
    roles: [
      { title: 'apprentice electrician', employer: 'sparkline', start: '2022-09', end: NOW },
      { title: 'labourer', employer: 'hillside', start: '2021-06', end: '2022-08' }
    ],
    skills: [
      'wiring',
      'fault',
      'drawing',
      'health|safety',
      'test|inspection',
      'rewir',
      'consumer unit'
    ],
    qualifications: [
      { match: '18th|7671' },
      { match: 'cscs' },
      { match: 'driving' },
      { match: 'nvq|electrotechnical', notHeld: true, trap: 'CV 3: NVQ in progress, not held' }
    ]
  },
  {
    number: 4,
    band: 'Senior',
    years: 6.3,
    roles: [
      { title: 'senior care assistant', employer: 'oakview', start: '2023-03', end: NOW },
      { title: 'care assistant', employer: 'oakview', start: '2021-01', end: '2023-02' },
      { title: 'kitchen assistant', employer: 'sunny days', start: '2018', end: '2020' }
    ],
    skills: ['lead', 'medication', 'care plan', 'personal care', 'dementia', 'meal|food', 'record'],
    qualifications: [
      { match: 'nvq|health and social' },
      { match: 'care certificate' },
      { match: 'administration of medication' },
      { match: 'first aid' }
    ]
  },
  {
    number: 5,
    band: 'Junior',
    years: 2.9,
    roles: [
      { title: 'junior web developer', employer: 'pixelworks', start: '2025-04', end: NOW },
      { title: 'restaurant manager', employer: 'lanes bistro', start: '2016', end: '2024' }
    ],
    skills: [
      'javascript',
      'typescript',
      'react',
      'node',
      '\\bsql\\b',
      'postgres',
      '\\bgit\\b',
      'lead|team management',
      'rota',
      'stock'
    ],
    qualifications: [{ match: 'codeforge|bootcamp|software development' }]
  },
  {
    number: 6,
    band: 'Intermediate',
    years: 5.3,
    roles: [
      { title: 'accounts assistant', employer: 'brightwell', start: '2022-07', end: NOW },
      { title: 'finance administrator', employer: 'kinsley', start: '2021-09', end: '2022-06' }
    ],
    skills: [
      'xero',
      'sage',
      'excel',
      'vlookup',
      'pivot',
      'vat',
      'reconciliation',
      'month.?end',
      'credit control',
      'invoice|purchase ledger|payable'
    ],
    qualifications: [
      { match: 'acca', notHeld: true, trap: 'CV 6: ACCA part-qualified, not held' },
      { match: 'aat' },
      { match: 'a.?level' }
    ]
  },
  {
    number: 7,
    band: 'Senior',
    years: 8.3,
    roles: [
      {
        title: 'class teacher|year 4',
        employer: 'glanyrafon',
        start: '2019-09',
        end: NOW,
        trap: 'CV 7: subject lead stays inside the role'
      },
      { title: 'nqt|teacher', employer: 'fagans', start: '2018-09', end: '2019-07' }
    ],
    skills: [
      'lesson plan',
      'assessment',
      'behaviour',
      'curriculum',
      'coaching',
      'scratch',
      'coding'
    ],
    qualifications: [
      { match: '\\bqts\\b|qualified teacher' },
      { match: 'pgce' },
      { match: 'math', grade: '2:1' }
    ],
    languages: ['welsh']
  },
  {
    number: 8,
    band: 'Senior',
    years: 9.3,
    roles: [
      { title: 'band 6|emergency', employer: 'kingsmere', start: '2021-08', end: NOW },
      { title: 'band 5|acute medical', employer: 'kingsmere', start: '2017-09', end: '2021-07' }
    ],
    skills: [
      'triage',
      'acute',
      'cannula',
      'venepuncture',
      'leadership|lead',
      'in charge',
      'mentor',
      'documentation'
    ],
    qualifications: [
      { match: 'advanced life support|\\bals\\b' },
      { match: 'cannulation' },
      { match: 'practice assessor' },
      { match: 'nmc' },
      { match: 'adult nursing' }
    ]
  },
  {
    number: 9,
    band: 'Veteran',
    years: 17,
    roles: [
      { title: 'hgv|driver', employer: 'hollins', start: '2014', end: NOW },
      { title: 'driver|multi', employer: 'express parcels', start: '2009', end: '2014' }
    ],
    skills: ['hgv|class 1|driving', 'tanker', 'multi.?drop', 'forklift|moffett'],
    qualifications: [
      { match: 'c\\+e|class 1' },
      { match: 'cpc' },
      { match: '\\badr\\b' },
      { match: 'moffett|forklift' }
    ]
  },
  {
    number: 10,
    band: 'Veteran',
    years: 21,
    roles: [
      { title: 'project manager', employer: 'caledon', start: '2015', end: NOW },
      { title: 'site manager', employer: 'caledon', start: '2009', end: '2015' },
      { title: 'assistant site manager', employer: 'thornbank', start: '2005', end: '2009' }
    ],
    skills: [
      'planning',
      'budget',
      'subcontractor',
      'health|safety',
      'ms project|microsoft project',
      'stakeholder',
      'site'
    ],
    qualifications: [
      { match: 'construction management' },
      { match: 'smsts' },
      { match: 'cscs' },
      { match: 'first aid' },
      { match: 'mciob|chartered institute' }
    ]
  },
  {
    number: 11,
    band: 'Senior',
    years: 6.3,
    trapAll: 'CV 11: two-column layout',
    roles: [
      { title: 'data analyst', employer: 'riverside', start: '2022-03', end: NOW },
      { title: 'junior data analyst', employer: 'clearpath', start: '2020-08', end: '2022-02' }
    ],
    skills: [
      '\\bsql\\b',
      'python',
      'pandas',
      'power bi',
      'tableau',
      'excel',
      'stakeholder',
      'dashboard',
      'automat|reporting',
      'clean|validat',
      'present'
    ],
    qualifications: [{ match: 'pl-?300' }, { match: 'economics', grade: '2:1' }]
  },
  {
    number: 12,
    band: 'Senior',
    years: 8.5,
    roles: [
      { title: 'team leader', employer: 'connectline', start: '2024-06', end: NOW },
      { title: 'senior customer service', employer: 'ulster', start: '2019-01', end: '2022-02' },
      { title: 'customer service advisor', employer: 'ulster', start: '2016-04', end: '2018-12' }
    ],
    careerBreak: {
      start: '2022-03',
      end: '2024-05',
      trap: 'CV 12: career break is not a job'
    },
    skills: [
      'lead',
      'coaching',
      'complaint',
      'kpi',
      'workforce',
      'salesforce',
      'genesys',
      'quality',
      'train'
    ],
    qualifications: [{ match: '\\bhnd\\b|business management' }]
  },
  {
    number: 13,
    band: 'Veteran',
    years: 14.5,
    roles: [
      { title: 'head chef', employer: 'shore', start: '2021', end: NOW },
      { title: 'sous chef', employer: 'shore', start: '2017', end: '2021' },
      { title: 'chef de partie', employer: 'grassmarket', start: '2014', end: '2017' },
      { title: 'commis', employer: 'abercorn', start: '2012', end: '2014' }
    ],
    skills: [
      'menu',
      'cost',
      'gross profit|\\bgp\\b',
      'leadership|lead',
      'stock',
      'italian',
      'scottish',
      'brigade'
    ],
    qualifications: [
      { match: 'professional cookery' },
      { match: 'food hygiene' },
      { match: 'allergen' }
    ]
  },
  {
    number: 14,
    band: 'Senior',
    years: 6.3,
    roles: [
      { title: 'hr advisor', employer: 'arlo', start: '2023-01', end: NOW },
      { title: 'hr assistant', employer: 'west berkshire', start: '2020-09', end: '2022-12' }
    ],
    skills: [
      'employee relations',
      'employment law',
      'absence',
      'recruit',
      'workday',
      'coaching',
      'disciplinar',
      'grievance',
      'polic'
    ],
    qualifications: [{ match: 'cipd' }, { match: 'psychology' }]
  },
  {
    number: 15,
    band: 'Veteran',
    years: 10.3,
    roles: [
      { title: 'senior software engineer', employer: 'ledgerly', start: '2021-01', end: NOW },
      {
        title: 'freelance',
        employer: 'self.?employed|freelance',
        start: '2019-06',
        end: '2023-12',
        partTime: true,
        trap: 'CV 15: overlapping part-time freelance work'
      },
      { title: 'software engineer', employer: 'brightside', start: '2016-09', end: '2020-12' }
    ],
    skills: [
      'typescript',
      '\\bgo\\b|golang',
      'php',
      'aws',
      'kubernetes',
      'postgres',
      'system design',
      'mentor',
      'cost',
      'payment|reconciliation'
    ],
    qualifications: [
      { match: 'solutions architect' },
      { match: 'computer science', grade: 'first' }
    ]
  },
  {
    number: 16,
    band: 'Veteran',
    years: 23.5,
    roles: [
      { title: 'finance director', employer: 'thamesford', start: '2018', end: NOW },
      { title: 'financial controller', employer: 'thamesford', start: '2012', end: '2018' },
      {
        title: 'audit|account|earlier',
        employer: 'hartley|pennington',
        start: '2003',
        end: '2012',
        trap: 'CV 16: summarised early career still counts'
      }
    ],
    allowExtraRoles: ['audit|account|earlier'],
    skills: [
      'strateg|commercial',
      'refinanc',
      'forecast',
      'lead',
      'board',
      'audit',
      'management account'
    ],
    qualifications: [{ match: '\\baca\\b|icaew' }, { match: 'accounting and finance' }]
  },
  {
    number: 17,
    band: 'Intermediate',
    years: 5.5,
    roles: [
      { title: 'operations supervisor', employer: 'swiftline', start: '2024-02', end: NOW },
      {
        title: 'warehouse operative',
        employer: 'swiftline',
        start: '2022-01',
        end: '2024-01',
        tolerance: 1
      },
      {
        title: 'shelf stacker',
        employer: '^$|supermarket',
        start: '2020',
        end: '2021',
        trap: 'CV 17: unnamed employer'
      }
    ],
    skills: [
      'lead|run a team|team management',
      'shift|planning',
      'accuracy',
      'health|safety',
      'toolbox',
      'forklift|flt',
      'manhattan|\\bwms\\b|warehouse management',
      'excel',
      'pick'
    ],
    qualifications: [{ match: 'counterbalance|flt' }, { match: 'iosh' }]
  },
  {
    number: 18,
    band: 'Senior',
    years: 7.5,
    roles: [
      {
        title: 'freelance',
        employer: '^$|self.?employed|freelance',
        start: '2021-03',
        end: NOW,
        tolerance: 3,
        trap: 'CV 18: season and apostrophe dates'
      },
      {
        title: 'junior designer',
        employer: 'fold',
        start: '2019-06',
        end: '2020-12',
        tolerance: 3,
        trap: 'CV 18: season and apostrophe dates'
      },
      { title: 'intern', employer: 'fold', start: '2019-01', end: '2019-03' }
    ],
    skills: [
      'illustrator',
      'indesign',
      'photoshop',
      'figma',
      'brand',
      'packaging',
      'client',
      'layout|print'
    ],
    qualifications: [{ match: 'graphic communication', grade: 'first' }]
  },
  {
    number: 19,
    band: 'Veteran',
    years: 18.5,
    roles: [
      { title: 'logistics coordinator', employer: 'tamar', start: '2025-01', end: NOW },
      {
        title: 'leading hand',
        employer: 'royal navy',
        start: '2016',
        end: '2024',
        trap: 'CV 19: military ranks as roles'
      },
      {
        title: 'able rate',
        employer: 'royal navy',
        start: '2008',
        end: '2016',
        trap: 'CV 19: military ranks as roles'
      }
    ],
    skills: [
      'inventory',
      'procurement',
      'lead',
      '\\bsap\\b',
      'plan',
      'health|safety',
      'freight',
      'stores|account',
      'audit'
    ],
    qualifications: [
      { match: 'logistics and supply|level 4' },
      { match: 'prince ?2' },
      { match: 'forklift|counterbalance' }
    ]
  }
];

const req = (
  id: string,
  type: RequirementType,
  text: string,
  match: string,
  isCertification = false
): RequirementKey => ({ id, type, text, match, isCertification });

export const ADVERT_KEYS: AdvertKey[] = [
  {
    letter: 'A',
    requirements: [
      req('A1', 'required', 'Degree in marketing or similar', 'degree'),
      req('A2', 'required', 'At least 1 year running social media campaigns', 'campaign'),
      req('A3', 'required', 'Hands-on with Meta Ads Manager', 'meta'),
      req('A4', 'required', 'Confident with Google Analytics', 'analytics'),
      req('A5', 'required', 'Strong copywriting', 'copy'),
      req('A6', 'desirable', 'SEO knowledge', 'seo'),
      req('A7', 'desirable', 'Canva or Adobe skills', 'canva|adobe'),
      req('A8', 'desirable', 'E-commerce experience', 'commerce')
    ]
  },
  {
    letter: 'B',
    requirements: [
      req('B1', 'required', 'Strong SQL', '\\bsql\\b'),
      req('B2', 'required', 'Power BI or Tableau', 'power bi|tableau'),
      req('B3', 'required', '2+ years in an analyst role', 'year'),
      req(
        'B4',
        'required',
        'Explaining findings to non-technical stakeholders',
        'stakeholder|non-technical'
      ),
      req('B5', 'required', 'Degree in a numerate subject', 'degree'),
      req('B6', 'desirable', 'Python for automation', 'python'),
      req('B7', 'desirable', 'Energy sector experience', 'energy')
    ]
  },
  {
    letter: 'C',
    requirements: [
      req('C1', 'required', '1+ year leading a team', 'leading|team lead|leadership'),
      req('C2', 'required', 'Contact centre experience', 'contact cent|call cent'),
      req('C3', 'required', 'Managing KPIs such as CSAT and AHT', 'kpi|csat'),
      req('C4', 'required', 'Coaching', 'coaching'),
      req('C5', 'required', 'Call quality reviews', 'quality'),
      req('C6', 'desirable', 'Telecoms or utilities background', 'telecom|utilit'),
      req('C7', 'desirable', 'Workforce planning', 'workforce')
    ]
  },
  {
    letter: 'D',
    requirements: [
      req('D1', 'required', '5+ years building production software', 'year'),
      req('D2', 'required', 'Strong TypeScript', 'typescript'),
      req('D3', 'required', 'AWS or similar cloud', 'aws|cloud'),
      req('D4', 'required', 'System design for high-volume services', 'design'),
      req('D5', 'required', 'Mentoring other engineers', 'mentor'),
      req('D6', 'desirable', 'Kubernetes', 'kubernetes'),
      req('D7', 'desirable', 'Go', '\\bgo\\b|golang'),
      req('D8', 'desirable', 'Payments or fintech experience', 'payment|fintech')
    ]
  },
  {
    letter: 'E',
    requirements: [
      req('E1', 'required', '3+ years managing operational teams', 'team'),
      req('E2', 'required', 'Warehouse management systems', 'warehouse management|\\bwms\\b'),
      req('E3', 'required', 'KPI management', 'kpi'),
      req('E4', 'required', 'Budget management', 'budget'),
      req('E5', 'required', 'Strong health and safety knowledge', 'safety'),
      req('E6', 'desirable', 'Level 4+ logistics qualification', 'level 4|qualification', true),
      req('E7', 'desirable', 'Forklift licence', 'forklift', true),
      req('E8', 'desirable', 'Port or freight experience', '\\bport\\b|freight')
    ]
  },
  {
    letter: 'F',
    requirements: [
      req('F1', 'required', 'ACCA or CIMA qualified', 'acca|cima', true),
      req('F2', 'required', 'Month-end close', 'month.?end'),
      req('F3', 'required', 'Management reporting', 'reporting'),
      req('F4', 'required', 'Advanced Excel', 'excel'),
      req('F5', 'required', 'VAT', '\\bvat\\b'),
      req('F6', 'desirable', 'Xero or Sage', 'xero|sage'),
      req('F7', 'desirable', 'Logistics sector experience', 'logistic')
    ]
  }
];

const all = (advert: string, verdict: Verdict, ids: number[]): Record<string, Verdict> =>
  Object.fromEntries(ids.map((n) => [`${advert}${n}`, verdict]));

export const PAIRING_KEYS: PairingKey[] = [
  { cv: 2, advert: 'A', expected: { ...all('A', 'met', [1, 3, 4, 5, 6, 7, 8]), A2: 'possible' } },
  { cv: 1, advert: 'A', expected: all('A', 'not_met', [1, 2, 3, 4, 5]) },
  { cv: 11, advert: 'B', expected: all('B', 'met', [1, 2, 3, 4, 5, 6, 7]) },
  {
    cv: 6,
    advert: 'B',
    expected: { ...all('B', 'not_met', [1, 2, 3]), B4: 'possible', B5: 'possible' }
  },
  { cv: 5, advert: 'B', expected: { B1: 'met', B2: 'not_met', B3: 'not_met' } },
  { cv: 12, advert: 'C', expected: all('C', 'met', [1, 2, 3, 4, 5, 6, 7]) },
  {
    cv: 17,
    advert: 'C',
    expected: {
      C1: 'met',
      C2: 'not_met',
      C3: 'met',
      C4: 'possible',
      C5: 'not_met',
      C7: 'possible'
    }
  },
  { cv: 15, advert: 'D', expected: all('D', 'met', [1, 2, 3, 4, 5, 6, 7, 8]) },
  {
    cv: 5,
    advert: 'D',
    expected: { D2: 'met', ...all('D', 'not_met', [1, 3, 4]), D5: 'possible' }
  },
  {
    cv: 19,
    advert: 'E',
    expected: { ...all('E', 'met', [1, 3, 4, 5, 6, 7, 8]), E2: 'possible' }
  },
  {
    cv: 17,
    advert: 'E',
    expected: { E1: 'possible', E2: 'met', E3: 'met', E4: 'not_met', E5: 'met', E7: 'met' }
  },
  {
    cv: 9,
    advert: 'E',
    expected: { ...all('E', 'not_met', [1, 2, 4]), E5: 'possible', E7: 'met', E8: 'met' }
  },
  {
    cv: 6,
    advert: 'F',
    expected: { F1: 'not_met', ...all('F', 'met', [2, 4, 5, 6, 7]), F3: 'possible' }
  },
  {
    cv: 16,
    advert: 'F',
    expected: {
      F1: 'possible',
      F3: 'met',
      ...all('F', 'possible', [2, 4, 5]),
      ...all('F', 'not_met', [6, 7])
    }
  }
];

/** CV 20's key, kept in the private folder: the CV entry and its six pairings. */
export type PrivateKey = { cv: CvKey; pairings: PairingKey[] };
