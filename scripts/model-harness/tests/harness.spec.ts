// cspell:ignore Brightwell Kinsley Ledgerly Swiftline
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { ADVERT_KEYS, CV_KEYS, PAIRING_KEYS } from '../answerKeys';
import { buildPdf, moveSectionsToSide, splitColumns } from '../documents';
import { anonymise, buildAdvertInputs, buildCvInputs, nameLeftIn, swapEmployers } from '../inputs';
import { parseAdverts, parseCvs, readPack } from '../pack';
import {
  buildRequests,
  costOf,
  customIdOf,
  MODELS,
  pairingId,
  parseCustomId,
  requestsForCvs
} from '../plan';
import { renderReport, scoreAll, summarise } from '../report';
import type { InputScore, ResultRecord } from '../report';
import { ADVERT_SCHEMA, CV_SCHEMA, MATCH_SCHEMA } from '../schemas';
import {
  bandFor,
  canonical,
  dateMatches,
  experienceYears,
  identical,
  rerunDifferences,
  scoreAdvert,
  scoreCv,
  scoreMatch
} from '../score';
import type { AdvertExtraction, CvExtraction, CvRole, FieldResult, StepKind } from '../types';
import type { AdvertKey, CvKey } from '../answerKeys';

vi.stubGlobal('createError', (input: { statusMessage: string }) =>
  Object.assign(new Error(input.statusMessage), input)
);

const PACK = readPack();
const cvKey = (number: number): CvKey => CV_KEYS.find((key) => key.number === number)!;
const advertKey = (letter: string): AdvertKey => ADVERT_KEYS.find((key) => key.letter === letter)!;

const role = (overrides: Partial<CvRole>): CvRole => ({
  title: '',
  employer: null,
  start: null,
  end: null,
  partTime: false,
  responsibilities: [],
  achievements: [],
  ...overrides
});

const cv = (overrides: Partial<CvExtraction>): CvExtraction => ({
  summary: null,
  roles: [],
  careerBreaks: [],
  skills: [],
  education: [],
  certifications: [],
  projects: [],
  languages: [],
  ...overrides
});

// A faithful reading of CV 6, as a passing model would give it
const CV6: CvExtraction = cv({
  roles: [
    role({
      title: 'Accounts Assistant',
      employer: 'Brightwell Logistics Ltd',
      start: '2022-07',
      end: 'present'
    }),
    role({
      title: 'Finance Administrator',
      employer: 'Kinsley Property Group',
      start: '2021-09',
      end: '2022-06'
    })
  ],
  skills: [
    'Xero',
    'Sage 50',
    'Excel',
    'VLOOKUP',
    'Pivot tables',
    'VAT returns',
    'Bank reconciliations',
    'Month-end close',
    'Credit control',
    'Purchase invoice processing'
  ],
  certifications: [
    { name: 'ACCA', status: 'part_qualified' },
    { name: 'AAT Level 4 Diploma in Professional Accounting', status: 'held' }
  ],
  education: [
    {
      level: 'A Levels',
      title: 'Maths, Economics, Business',
      institution: null,
      grade: 'A, B, B',
      endYear: null,
      status: 'completed'
    }
  ]
});

describe('the test pack', () => {
  it('has 19 CVs and adverts A to F', () => {
    expect([...parseCvs(PACK).keys()].sort((a, b) => a - b)).toEqual(
      Array.from({ length: 19 }, (_, i) => i + 1)
    );
    expect([...parseAdverts(PACK).keys()]).toEqual(['A', 'B', 'C', 'D', 'E', 'F']);
  });
});

describe('answer keys', () => {
  it('cover every CV and advert in the pack', () => {
    expect(CV_KEYS.map((key) => key.number)).toEqual(Array.from({ length: 19 }, (_, i) => i + 1));
    expect(ADVERT_KEYS.map((key) => key.letter)).toEqual(['A', 'B', 'C', 'D', 'E', 'F']);
  });

  it("tag each advert's requirements as the pack's Requirements line does", () => {
    for (const key of ADVERT_KEYS) {
      const section = PACK.split(`### Advert ${key.letter}:`)[1]!;
      const line = /^Requirements: (\(.*)$/m.exec(section)![1]!;
      const tags = [...line.matchAll(/\(([RD])\)/g)].map((match) =>
        match[1] === 'R' ? 'required' : 'desirable'
      );
      expect(key.requirements.map((requirement) => requirement.type)).toEqual(tags);
    }
  });

  it('match their own wording, so a faithful split is found', () => {
    for (const key of ADVERT_KEYS) {
      for (const requirement of key.requirements) {
        expect(requirement.text).toMatch(new RegExp(requirement.match, 'i'));
      }
    }
  });

  it('pair 14 CVs and adverts, naming only requirements the advert has', () => {
    expect(PAIRING_KEYS).toHaveLength(14);
    for (const pairing of PAIRING_KEYS) {
      const ids = advertKey(pairing.advert).requirements.map((requirement) => requirement.id);
      expect(ids).toEqual(expect.arrayContaining(Object.keys(pairing.expected)));
      expect(cvKey(pairing.cv)).toBeDefined();
    }
  });
});

describe('scoreCv', () => {
  it('passes a faithful reading of CV 6 on every field', () => {
    const fields = scoreCv(cvKey(6), CV6);
    expect(fields.filter((field) => !field.pass)).toEqual([]);
  });

  it('fails the ACCA trap when part-qualified ACCA is recorded as held', () => {
    const held = {
      ...CV6,
      certifications: [{ name: 'ACCA', status: 'held' as const }, CV6.certifications[1]!]
    };
    const failed = scoreCv(cvKey(6), held).filter((field) => !field.pass);
    expect(failed).toEqual([
      expect.objectContaining({ trap: 'CV 6: ACCA part-qualified, not held' })
    ]);
  });

  it('fails a career break read as a job, and one missing from careerBreaks (CV 12)', () => {
    const asJob = cv({
      roles: [role({ title: 'Career break', start: '2022-03', end: '2024-05' })]
    });
    const ids = scoreCv(cvKey(12), asJob)
      .filter((field) => !field.pass)
      .map((field) => field.id);
    expect(ids).toContain('extra role "Career break"');
    expect(ids).toContain('career break recorded as a break');
  });

  it('pairs each key role with its best-fitting model role (CV 4 promotions)', () => {
    const out = cv({
      roles: [
        role({
          title: 'Care Assistant',
          employer: 'Oakview Care Home',
          start: '2021-01',
          end: '2023-02'
        }),
        role({
          title: 'Senior Care Assistant',
          employer: 'Oakview Care Home',
          start: '2023-03',
          end: 'present'
        })
      ]
    });
    const roleFields = scoreCv(cvKey(4), out).filter(
      (field) => field.id.startsWith('role') && !field.id.includes('kitchen')
    );
    expect(roleFields.every((field) => field.pass)).toBe(true);
  });

  it('allows a summary split into its employers but no other extra role (CV 16)', () => {
    const out = cv({
      roles: [
        role({ title: 'Audit roles', employer: 'Hartley & Co', start: '2003', end: '2012' }),
        role({
          title: 'Management accounting roles',
          employer: 'Pennington Foods',
          start: '2003',
          end: '2012'
        }),
        role({
          title: 'Board member',
          employer: 'Thamesford Manufacturing Ltd',
          start: '2018',
          end: 'present'
        })
      ]
    });
    const extras = scoreCv(cvKey(16), out).filter((field) => field.id.startsWith('extra role'));
    expect(extras.map((field) => field.id)).toEqual(['extra role "Board member"']);
  });

  it('checks grades, languages, projects and the not-held status of qualifications', () => {
    const out = cv({
      education: [
        {
          level: 'BSc',
          title: 'Mathematics',
          institution: null,
          grade: '2:1',
          endYear: '2017',
          status: 'completed'
        },
        {
          level: 'NVQ Level 3',
          title: 'Electrotechnical Services',
          institution: null,
          grade: null,
          endYear: '2027',
          status: 'in_progress'
        }
      ],
      languages: [{ language: 'Welsh', level: 'conversational' }],
      projects: [
        {
          kind: 'volunteering',
          title: 'Hearts Charity Shop',
          description: null,
          start: null,
          end: null
        }
      ]
    });
    const pass = (number: number, id: string): boolean | undefined =>
      scoreCv(cvKey(number), out).find((field) => field.id === id)?.pass;
    expect(pass(7, 'qualification /math/: grade')).toBe(true);
    expect(pass(7, 'language /welsh/')).toBe(true);
    expect(pass(1, 'volunteering /charity|hearts/')).toBe(true);
    expect(pass(3, 'qualification /nvq|electrotechnical/: not held')).toBe(true);
  });

  it('labels every field with a CV-wide trap (CV 11 layout)', () => {
    expect(
      scoreCv(cvKey(11), cv({})).every((field) => field.trap === 'CV 11: two-column layout')
    ).toBe(true);
  });
});

describe('dateMatches', () => {
  it.each([
    ['2023-09', '2023-09', 0, true],
    ['2023-09', '2023-10', 0, false],
    ['2023-09', '2023', 0, false],
    ['2018', '2018-04', 0, true],
    ['2018', '2019', 0, false],
    ['present', 'present', 0, true],
    ['present', '2026-12', 0, false],
    ['2021-03', '2021-06', 3, true],
    ['2019-06', '2019-10', 3, false],
    ['2019-06', null, 3, false]
  ])('key %s against %s (tolerance %i) is %s', (key, got, tolerance, expected) => {
    expect(dateMatches(key, got, tolerance)).toBe(expected);
  });
});

describe('scoreAdvert', () => {
  const faithful = (letter: string): AdvertExtraction => ({
    level: 'Senior',
    requirements: advertKey(letter).requirements.map((requirement) => ({
      text: requirement.text,
      type: requirement.type,
      isCertification: requirement.isCertification
    }))
  });

  it('passes a faithful split', () => {
    for (const key of ADVERT_KEYS) {
      expect(scoreAdvert(key, faithful(key.letter)).every((field) => field.pass)).toBe(true);
    }
  });

  it('fails a combined requirement it should have split (Advert E)', () => {
    const out = faithful('E');
    out.requirements.splice(2, 2, {
      text: 'KPI and budget management',
      type: 'required',
      isCertification: false
    });
    const failed = scoreAdvert(advertKey('E'), out).filter((field) => !field.pass);
    expect(failed.map((field) => field.id)).toEqual([
      'E4 Budget management: found',
      'E4 Budget management: type',
      'E4 Budget management: certification'
    ]);
  });

  it('fails a duty listed as a requirement, and a wrong tag', () => {
    const out = faithful('F');
    out.requirements[0] = { ...out.requirements[0]!, isCertification: false };
    out.requirements.push({
      text: 'Run the month-end timetable',
      type: 'required',
      isCertification: false
    });
    const failed = scoreAdvert(advertKey('F'), out)
      .filter((field) => !field.pass)
      .map((field) => field.id);
    expect(failed).toEqual([
      'F1 ACCA or CIMA qualified: certification',
      'extra requirement "Run the month-end timetable"'
    ]);
  });
});

describe('scoreMatch', () => {
  it('scores only the named requirements, and a missing one as wrong', () => {
    const key = PAIRING_KEYS.find((pairing) => pairing.cv === 5 && pairing.advert === 'B')!;
    const fields = scoreMatch(key, {
      checks: [
        { id: 'B1', verdict: 'met', evidence: 'SQL' },
        { id: 'B2', verdict: 'possible', evidence: null },
        { id: 'B6', verdict: 'met', evidence: null }
      ]
    });
    expect(fields.map((field) => [field.id, field.pass])).toEqual([
      ['B1', true],
      ['B2', false],
      ['B3', false]
    ]);
  });
});

describe('consistency', () => {
  it('treats the same output with keys in another order as identical', () => {
    expect(canonical({ b: 1, a: [{ d: 2, c: 3 }] })).toBe(canonical({ a: [{ c: 3, d: 2 }], b: 1 }));
    expect(identical([{ a: 1 }, { a: 1 }, { a: 1 }])).toBe(true);
    expect(identical([{ a: 1 }, { a: 2 }])).toBe(false);
    expect(identical([])).toBe(false);
  });

  it('lists the fields whose value changed between runs', () => {
    const field = (id: string, got: string): FieldResult => ({ id, pass: true, expected: '', got });
    expect(
      rerunDifferences([
        [field('a', '1'), field('b', 'x')],
        [field('a', '1'), field('b', 'y')]
      ])
    ).toEqual(['b']);
  });
});

describe('experienceYears and bandFor', () => {
  it('counts overlapping months once and part-time months at half', () => {
    const years = experienceYears([
      role({ start: '2020-01', end: '2021-12' }),
      role({ start: '2021-01', end: '2021-12', partTime: true }),
      role({ start: '2022', end: '2022', partTime: true }),
      role({ start: null, end: '2019' })
    ]);
    expect(years).toBe(2.5);
    expect(experienceYears([role({ start: '2026-01', end: 'present' })])).toBe(1);
  });

  it.each([
    [2.9, 'Junior'],
    [3, 'Intermediate'],
    [6, 'Senior'],
    [10, 'Veteran']
  ])('%d years is %s', (years, band) => {
    expect(bandFor(years)).toBe(band);
  });
});

describe('documents', () => {
  it('builds a one-column PDF with its page breaks, and a CV with no name keeps its first line', async () => {
    // 2a refuses a file with too little text, so each page carries a real-looking paragraph
    const filler = 'Built weekly sales dashboards and reports for regional managers. '.repeat(4);
    const pdf = await buildPdf([
      ['Professional Profile', 'Analyst', filler],
      ['Education', 'BSc Maths', filler]
    ]);
    const { text, kind, name } = await anonymise(pdf, 'keep', { named: false });
    expect(kind).toBe('pdf');
    expect(name).toBeNull();
    expect(text).toMatch(/^Professional Profile/);
    expect(text.indexOf('Education')).toBeGreaterThan(text.indexOf('Analyst'));
  });

  it("splits CV 11's two text columns into a main column and a sidebar", () => {
    const { main, side } = splitColumns(parseCvs(PACK).get(11)!);
    expect(main).toContain('Riverside Energy');
    expect(main).toContain('40 managers across 3 regions');
    expect(side.slice(0, 2)).toEqual(['CONTACT', 'mei.lin.data@email.com']);
    expect(side).toContain('Microsoft PL-300');
    expect(main.join(' ')).not.toContain('SKILLS');
  });

  it('keeps a one-column CV whole when no line has a wide gap', () => {
    expect(splitColumns('Sales Assistant\n\nTill and stock')).toEqual({
      main: ['Sales Assistant', '', 'Till and stock'],
      side: []
    });
  });

  it("moves CV 18's study and tools sections into a sidebar", () => {
    const { main, side } = moveSectionsToSide(parseCvs(PACK).get(18)!, ['STUDY', 'TOOLS & SKILLS']);
    expect(side[0]).toBe('STUDY');
    expect(side).toContain('TOOLS & SKILLS');
    expect(main).toContain('WORK');
    expect(main).not.toContain('STUDY');
  });
});

describe('inputs', () => {
  it('sends every fake CV through 2a anonymised, with the two-column ones as PDFs', async () => {
    const inputs = (await buildCvInputs()).filter((input) => input.number <= 19);
    expect(inputs).toHaveLength(19);
    for (const input of inputs) {
      expect(input.text).toContain('[Candidate]');
      expect(input.text).not.toMatch(/@|07700/);
      for (const part of input.name!.split(/\s+/)) {
        expect(input.text).not.toMatch(new RegExp(`\\b${part}\\b`, 'i'));
      }
    }
    expect(inputs.filter((input) => input.file === 'pdf').map((input) => input.number)).toEqual([
      11, 18
    ]);
    // CV 11's sidebar is read after the main column, not interleaved with it
    const cv11 = inputs.find((input) => input.number === 11)!.text;
    expect(cv11.indexOf('Clearpath Insurance')).toBeLessThan(cv11.indexOf('SKILLS'));
  }, 30_000);

  it('reads the six adverts', () => {
    expect(buildAdvertInputs().map((input) => input.id)).toEqual([
      'adA',
      'adB',
      'adC',
      'adD',
      'adE',
      'adF'
    ]);
  });

  it('finds a name left in the text by the same rule 2a replaces it with', () => {
    expect(nameLeftIn('[Candidate] started in May 2023', 'Sophie May')).toBe(false);
    expect(nameLeftIn('[Candidate] signed as Sophie', 'Sophie May')).toBe(true);
    expect(nameLeftIn('[Candidate] wrote c and cc', 'Jo (c++)')).toBe(false);
    expect(nameLeftIn('[Candidate] worked with Ann-Marie', 'Ann-Marie Li')).toBe(true);
    expect(nameLeftIn('No name here', null)).toBe(false);
  });

  it('swaps employer names longest first, in any case', () => {
    expect(
      swapEmployers('Acme Group Ltd, then ACME work and acme group', {
        Acme: 'Employer 2',
        'Acme Group Ltd': 'Employer 1'
      })
    ).toBe('Employer 1, then Employer 2 work and Employer 2 group');
  });
});

describe('plan', () => {
  const cvs = [
    {
      id: 'cv02',
      number: 2,
      text: 'CV two',
      file: 'docx' as const,
      employerMode: 'keep' as const,
      name: 'A B'
    }
  ];
  const adverts = [{ id: 'adA', letter: 'A', text: 'Advert A' }];
  const requests = buildRequests({
    cvs,
    adverts,
    advertKeys: ADVERT_KEYS,
    pairings: [...PAIRING_KEYS],
    models: ['haiku', 'opus'],
    runs: 3
  });

  it('asks each model for every step three times, skipping pairings without their CV', () => {
    // 1 CV + 1 advert + 1 pairing (CV 2 × A) = 3 steps, × 3 runs, × 2 models
    expect(requests).toHaveLength(18);
    expect(new Set(requests.map((request) => request.customId)).size).toBe(18);
    expect(requests.every((request) => /^[\w-]{1,64}$/.test(request.customId))).toBe(true);
  });

  it('gives every model the same prompt, schema and effort, and no temperature', () => {
    const cvRequests = requests.filter((request) => request.kind === 'cv');
    expect(
      new Set(cvRequests.map((request) => JSON.stringify({ ...request.params, model: '' }))).size
    ).toBe(1);
    expect(cvRequests[0]!.params.output_config).toEqual({
      effort: 'medium',
      format: { type: 'json_schema', schema: CV_SCHEMA }
    });
    expect(cvRequests[0]!.params).not.toHaveProperty('temperature');
  });

  it('limits a submit to one CV: its read and its matches, nothing else', () => {
    const only = requestsForCvs(requests, [2]);
    expect(new Set(only.map((request) => request.inputId))).toEqual(new Set(['cv02', 'm-cv02-A']));
    expect(requestsForCvs(requests, [20])).toEqual([]);
  });

  it('sends the match step the full requirement list with ids', () => {
    const match = requests.find((request) => request.kind === 'match')!;
    const content = match.params.messages[0]!.content as string;
    expect(content).toContain('CV two');
    expect(content).toContain('- A1 (required): Degree in marketing or similar');
    expect(content).toContain('- A8 (desirable): E-commerce experience');
  });

  it('round-trips custom ids and prices calls, halving batch ones', () => {
    expect(parseCustomId(customIdOf('sonnet', pairingId({ cv: 2, advert: 'A' }), 2))).toEqual({
      model: 'sonnet',
      inputId: 'm-cv02-A',
      run: 2,
      kind: 'match'
    });
    expect(parseCustomId('haiku__adF__r1').kind).toBe('advert');
    expect(parseCustomId('haiku__cv20__r3').kind).toBe('cv');
    const usage = { input_tokens: 1_000_000, output_tokens: 1_000_000 };
    expect(costOf('sonnet', usage)).toBe(MODELS.sonnet.input + MODELS.sonnet.output);
    expect(costOf('haiku', usage, true)).toBeCloseTo(0.3);
  });
});

describe('schemas', () => {
  const objects = (schema: unknown): Record<string, unknown>[] => {
    if (!schema || typeof schema !== 'object') {
      return [];
    }
    const node = schema as Record<string, unknown>;
    const children = Object.values(node).flatMap(objects);
    return node.type === 'object' ? [node, ...children] : children;
  };

  it('closes every object and requires every property, as structured outputs need', () => {
    for (const schema of [CV_SCHEMA, ADVERT_SCHEMA, MATCH_SCHEMA]) {
      for (const node of objects(schema)) {
        expect(node.additionalProperties).toBe(false);
        expect(node.required).toEqual(Object.keys(node.properties as object));
      }
    }
  });
});

describe('report', () => {
  const record = (overrides: Partial<ResultRecord>): ResultRecord => ({
    customId: '',
    model: 'haiku',
    kind: 'match',
    inputId: 'm-cv05-B',
    run: 1,
    status: 'succeeded',
    output: {
      checks: [
        { id: 'B1', verdict: 'met', evidence: 'SQL' },
        { id: 'B2', verdict: 'not_met', evidence: null },
        { id: 'B3', verdict: 'not_met', evidence: null }
      ]
    },
    usage: { input_tokens: 2000, output_tokens: 1000 },
    ...overrides
  });
  const keys = { cvs: CV_KEYS, adverts: ADVERT_KEYS, pairings: PAIRING_KEYS };

  it('scores runs, flags a rerun that differed and a run with no output', () => {
    const scores = scoreAll(
      [
        record({ run: 1 }),
        record({ run: 2 }),
        record({ run: 3, status: 'max_tokens', output: null, usage: null }),
        record({ model: 'opus', run: 1 }),
        record({ model: 'opus', run: 2 }),
        record({ model: 'opus', run: 3 })
      ],
      keys
    );
    const haiku = summarise(scores, 'haiku');
    expect(haiku.verdicts).toBeCloseTo(6 / 9);
    expect(haiku.passes).toEqual({ fields: true, verdicts: false, reruns: false });
    // run 3 gave no output, so all three verdicts changed from runs 1 and 2
    expect(haiku.verdictFlips).toEqual({ flipped: 3, total: 3 });
    expect(haiku.coreStable).toEqual({ same: 0, total: 0 });
    expect(haiku.cost.match).toBeCloseTo((2000 * 0.1 + 1000 * 0.5) / 1_000_000);
    const opus = summarise(scores, 'opus');
    expect(opus.passes.verdicts && opus.passes.reruns).toBe(true);
    expect(opus.verdictFlips).toEqual({ flipped: 0, total: 3 });

    const text = renderReport(scores, keys, {
      models: ['haiku', 'opus'],
      runs: 3,
      batchId: 'b1',
      timings: { haiku: 4.2 }
    });
    expect(text).toContain('| claude-haiku-5-5 | Not used |');
    expect(text).toContain('4.2s');
    expect(text).toContain('⚠️ run 3: max_tokens');
    expect(text).toContain('| m-cv05-B | 66.7% ↻ ⚠️ | 100.0% |');
  });

  it('counts a CV as core-stable when only its skills changed between runs', () => {
    const cvRecord = (run: number, skills: string[], end: string): ResultRecord =>
      record({
        kind: 'cv',
        inputId: 'cv01',
        run,
        output: cv({ skills, roles: [role({ title: 'Sales Assistant', end })] })
      });
    const steady = scoreAll(
      [cvRecord(1, ['Cash handling'], 'present'), cvRecord(2, ['Teamwork'], 'present')],
      keys
    );
    expect(summarise(steady, 'haiku').coreStable).toEqual({ same: 1, total: 1 });
    const shifting = scoreAll(
      [cvRecord(1, ['Cash handling'], 'present'), cvRecord(2, ['Cash handling'], '2026-11')],
      keys
    );
    expect(summarise(shifting, 'haiku').coreStable).toEqual({ same: 0, total: 1 });
    // an end date is one of the fields the rerun bar says must never change
    expect(summarise(shifting, 'haiku').identityStable).toEqual({ same: 0, total: 1 });
    expect(summarise(steady, 'haiku').identityStable).toEqual({ same: 1, total: 1 });
  });

  it('passes reruns at up to 5% of verdicts changing, with titles, employers and dates fixed', () => {
    const score = (kind: StepKind, runs: FieldResult[][], differences: string[]): InputScore => ({
      model: 'sonnet',
      kind,
      inputId: kind === 'cv' ? 'cv01' : 'm-cv01-A',
      runs,
      accuracy: 1,
      identical: differences.length === 0,
      differences,
      years: null,
      costs: [0],
      failures: []
    });
    const verdicts = (flipped: number): InputScore => {
      const run = (changed: boolean): FieldResult[] =>
        Array.from({ length: 20 }, (_, index) => ({
          id: `A${index + 1}`,
          pass: true,
          expected: 'met',
          got: changed && index < flipped ? 'not_met: no evidence' : 'met: evidence'
        }));
      return score('match', [run(false), run(true)], []);
    };
    const cvRead = (differences: string[]): InputScore => score('cv', [[]], differences);
    const reruns = (scores: InputScore[]): boolean => summarise(scores, 'sonnet').passes.reruns;
    // 1 of 20 verdicts changing is 5%, on the bar; 2 of 20 is over it
    expect(reruns([verdicts(1), cvRead(['qualification /economics/', 'skill /sql/'])])).toBe(true);
    expect(reruns([verdicts(2), cvRead([])])).toBe(false);
    expect(reruns([verdicts(0), cvRead(['role "front end lead": end'])])).toBe(false);
    expect(reruns([verdicts(0), cvRead(['role "analyst": employer'])])).toBe(false);
    expect(reruns([verdicts(0), cvRead(['role "analyst": found'])])).toBe(false);
    expect(reruns([verdicts(0), cvRead(['extra role "Maths Subject Lead"'])])).toBe(false);
    expect(reruns([verdicts(0), cvRead(['role "analyst": part-time'])])).toBe(true);
    expect(reruns([cvRead([])])).toBe(false);
  });

  it('ignores results it has no key for', () => {
    expect(scoreAll([record({ inputId: 'm-cv99-Z' })], keys)).toEqual([]);
  });
});

describe('runs under plain tsx', () => {
  // Vitest resolves Nuxt's `~~`/`~` aliases but `pnpm tsx scripts/…` doesn't (CODE_STANDARDS §8)
  const importsOf = (file: string): string[] =>
    [...readFileSync(file, 'utf8').matchAll(/^import [^;]*? from '([^']+)';/gms)].map(
      (match) => match[1]!
    );

  it('imports nothing through a Nuxt alias, all the way down', () => {
    const seen = new Set<string>();
    const aliased: string[] = [];
    const visit = (file: string): void => {
      if (seen.has(file)) {
        return;
      }
      seen.add(file);
      for (const specifier of importsOf(file)) {
        if (/^(~~?|#)/.test(specifier)) {
          aliased.push(`${file}: ${specifier}`);
        } else if (specifier.startsWith('.')) {
          visit(resolve(dirname(file), `${specifier.replace(/\.ts$/, '')}.ts`));
        }
      }
    };
    visit(join(process.cwd(), 'scripts/model-harness/run.ts'));
    expect(seen.size).toBeGreaterThan(10);
    expect(aliased).toEqual([]);
  });

  it('calls Anthropic only from run.ts, which no test imports', () => {
    // billed calls happen only when someone runs a run.ts command, never from `pnpm test`
    const dir = join(process.cwd(), 'scripts/model-harness');
    const files = readdirSync(dir).filter((name) => name.endsWith('.ts'));
    const loadsSdk = files.filter((name) =>
      readFileSync(join(dir, name), 'utf8')
        .match(/^import [^;]*? from '[^']+';/gms)
        ?.some((line) => line.includes('@anthropic-ai/sdk') && !line.startsWith('import type'))
    );
    expect(loadsSdk).toEqual(['run.ts']);
    const specs = readdirSync(join(dir, 'tests')).map((name) => join(dir, 'tests', name));
    for (const spec of specs) {
      expect(importsOf(spec).filter((specifier) => /(^|\/)run(\.ts)?$/.test(specifier))).toEqual(
        []
      );
    }
  });
});
