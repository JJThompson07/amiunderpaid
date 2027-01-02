import { describe, expect, it } from 'vitest';
import { csvObjects, parseCsv } from '../csv';
import { FIELDS } from '../fields';
import {
  buildBranches,
  buildIscoProfiles,
  buildLadder,
  buildSocProfiles,
  buildTitleGroups,
  buildTitleProfiles,
  CLOSE_OVERLAP,
  coreSkillCount,
  coverageOf,
  exactTitleMatcher,
  normaliseIsco,
  overlap,
  overlapQuantiles,
  semanticTitleMatcher,
  sharedSkills,
  skillLevelOf,
  transferFactor
} from '../map';
import type { EscoOccupation, EscoRelation, IndexEntry, Unit } from '../map';
import { escapeHtml, formatEntries, formatPay, renderReport } from '../report';
import {
  countIndex,
  escoOccupations,
  escoRelations,
  escoSkills,
  IGNORED_ESCO_LABELS,
  mediansFromAshe,
  ukMinorGroupsFromAshe,
  unitsFromFramework,
  usMinorGroupsFromOews
} from '../sources';

const weights = (entries: [string, number][]): Map<string, number> => new Map(entries);

describe('parseCsv', () => {
  it('reads quoted fields, doubled quotes, line breaks inside quotes and a BOM', () => {
    expect(parseCsv('﻿a,b\r\n"x, y","say ""hi""\nagain"\nlast,')).toEqual([
      ['a', 'b'],
      ['x, y', 'say "hi"\nagain'],
      ['last', '']
    ]);
  });

  it('keeps a final row without a line break, and reads nothing from an empty file', () => {
    expect(parseCsv('a,b\n1,2')).toEqual([
      ['a', 'b'],
      ['1', '2']
    ]);
    expect(parseCsv('')).toEqual([]);
  });

  it('turns rows into objects by header, skipping blank rows and filling short ones', () => {
    expect(csvObjects('a,b\n1,2\n\n3\n')).toEqual([
      { a: '1', b: '2' },
      { a: '3', b: '' }
    ]);
    expect(csvObjects('')).toEqual([]);
  });

  it('keeps a stray quote inside an unquoted field as text', () => {
    expect(parseCsv('5" screen,b\n')).toEqual([['5" screen', 'b']]);
  });
});

describe('normaliseIsco and skillLevelOf', () => {
  it('pads numeric ISCO codes and refuses anything else', () => {
    expect(normaliseIsco(110)).toBe('0110');
    expect(normaliseIsco('2512')).toBe('2512');
    expect(normaliseIsco('')).toBeNull();
    expect(normaliseIsco(undefined)).toBeNull();
    expect(normaliseIsco('25120')).toBeNull();
  });

  it('maps SOC major groups to ONS skill levels', () => {
    expect([1, 2, 3, 4, 5, 6, 7, 8, 9].map(skillLevelOf)).toEqual([4, 4, 3, 2, 3, 2, 2, 2, 1]);
    expect(skillLevelOf(0)).toBe(0);
  });
});

const OCCUPATIONS: EscoOccupation[] = [
  {
    uri: 'o1',
    label: 'software developer',
    labels: ['software developer', 'programmer'],
    isco: '2512'
  },
  { uri: 'o2', label: 'web developer', labels: ['web developer', 'programmer'], isco: '2512' },
  { uri: 'o3', label: 'warehouse worker', labels: ['warehouse worker', 'programmer'], isco: '9333' }
];
const RELATIONS: EscoRelation[] = [
  { occupationUri: 'o1', skillUri: 'code', essential: true },
  { occupationUri: 'o1', skillUri: 'test', essential: false },
  { occupationUri: 'o1', skillUri: 'test', essential: true },
  { occupationUri: 'o2', skillUri: 'code', essential: true },
  { occupationUri: 'o2', skillUri: 'html', essential: false },
  { occupationUri: 'o3', skillUri: 'lift', essential: true }
];
const UNITS: Unit[] = [
  { soc: '2134', title: 'Programmers', major: 2 },
  { soc: '2139', title: 'IT n.e.c.', major: 2 },
  { soc: '9252', title: 'Warehouse operatives', major: 9 },
  { soc: '1111', title: 'No index entries', major: 1 }
];
const ISCO_COUNTS = new Map([
  ['2134', new Map([['2512', 3]])],
  ['2139', new Map([['2512', 3]])],
  [
    '9252',
    new Map([
      ['9333', 3],
      ['9999', 1]
    ])
  ]
]);

describe('profiles', () => {
  const isco = buildIscoProfiles(OCCUPATIONS, RELATIONS);
  const soc = buildSocProfiles(UNITS, ISCO_COUNTS, isco);

  it('averages each skill over the ISCO group, keeping the higher weight of a duplicate', () => {
    expect(isco.get('2512')).toEqual({
      occupations: ['software developer', 'web developer'],
      skills: weights([
        ['code', 1],
        ['test', 0.5],
        ['html', 0.25]
      ]),
      // essential in both; essential in one of two (o1 lists it twice, once as essential); optional
      essential: weights([
        ['code', 1],
        ['test', 0.5],
        ['html', 0]
      ])
    });
  });

  it("keeps ESCO's essential flag apart from the weight", () => {
    // one occupation: an optional skill weighs exactly 0.5 but is never essential
    const single = buildIscoProfiles(
      [{ uri: 'o', label: 'florist', labels: ['florist'], isco: '7549' }],
      [
        { occupationUri: 'o', skillUri: 'arrange', essential: true },
        { occupationUri: 'o', skillUri: 'sell', essential: false }
      ]
    ).get('7549')!;
    expect(single.skills).toEqual(
      weights([
        ['arrange', 1],
        ['sell', 0.5]
      ])
    );
    expect(single.essential).toEqual(
      weights([
        ['arrange', 1],
        ['sell', 0]
      ])
    );
  });

  it("mixes a unit's ISCO groups by entry share and re-weights over the matched ones", () => {
    const warehouse = soc.get('9252')!;
    expect(warehouse.matchedShare).toBe(0.75);
    expect(warehouse.iscoShares).toEqual([
      { isco: '9333', share: 0.75, matched: true },
      { isco: '9999', share: 0.25, matched: false }
    ]);
    expect(warehouse.skills).toEqual(weights([['lift', 1]]));
    expect(warehouse.essential).toEqual(weights([['lift', 1]]));
    expect(soc.get('1111')).toMatchObject({ matchedShare: 0, skills: new Map(), occupations: [] });
  });

  it('counts coverage, usable lists and identical profiles', () => {
    expect(coreSkillCount(soc.get('2134')!)).toBe(2);
    expect(coverageOf([...soc.values()])).toEqual({
      units: 4,
      withAnySkills: 3,
      usable: 0,
      fullyMatched: 2,
      sharingProfile: 2,
      distinctProfiles: 2,
      titleJoined: 0,
      rejected: 0
    });
  });

  it('builds branches best first, flags identical profiles and lists shared skills', () => {
    const branches = buildBranches('2134', soc, 5);
    expect(branches.map((branch) => [branch.soc, branch.score, branch.identical])).toEqual([
      ['2139', 1, true],
      ['9252', 0, false]
    ]);
    expect(branches[0]!.transfer).toBe(0.5);
    expect(branches[0]!.shared.map((entry) => entry.skill)).toEqual(['code', 'test', 'html']);
    expect(buildBranches('1111', soc, 5)).toEqual([]);
    expect(buildBranches('0000', soc, 5)).toEqual([]);
  });

  it('gives the spread of pairwise overlaps', () => {
    expect(overlapQuantiles([...soc.values()], [0, 0.99])).toEqual([
      { quantile: 0, score: 0 },
      { quantile: 0.99, score: 1 }
    ]);
    expect(overlapQuantiles([], [0.5])).toEqual([{ quantile: 0.5, score: 0 }]);
  });
});

const ENTRIES: IndexEntry[] = [
  { soc: '2134', isco: '2512', title: ' Software Developer ' },
  { soc: '2134', isco: '2512', title: 'programmer' },
  { soc: '2134', isco: '2512', title: 'no such title' },
  { soc: '2139', isco: '2512', title: 'warehouse worker' },
  { soc: '9252', isco: '9333', title: 'warehouse worker' }
];

describe('buildTitleProfiles', () => {
  const isco = buildSocProfiles(UNITS, ISCO_COUNTS, buildIscoProfiles(OCCUPATIONS, RELATIONS));
  const title = buildTitleProfiles(UNITS, ENTRIES, exactTitleMatcher(OCCUPATIONS), RELATIONS, isco);

  it('mixes matched occupations by entries, splitting a title shared by several', () => {
    const programmers = title.get('2134')!;
    expect(programmers.method).toBe('title');
    expect(programmers.matchedShare).toBeCloseTo(2 / 3);
    expect(programmers.titleMatches).toEqual([
      { label: 'software developer', entries: 1.5 },
      { label: 'web developer', entries: 0.5 }
    ]);
    expect(programmers.skills).toEqual(
      weights([
        ['code', 1],
        ['test', 0.75],
        ['html', 0.125]
      ])
    );
    // the essential share is blended with the same shares: software developer (0.75) lists test as
    // essential, web developer's html is optional
    expect(programmers.essential).toEqual(
      weights([
        ['code', 1],
        ['test', 0.75],
        ['html', 0]
      ])
    );
    expect(programmers.rejected).toBe(0);
  });

  it('drops a match in another ISCO group and falls back to the ISCO profile', () => {
    const itOther = title.get('2139')!;
    expect(itOther).toMatchObject({ method: 'isco-fallback', rejected: 1 });
    expect(itOther.skills).toEqual(isco.get('2139')!.skills);
    expect(title.get('1111')).toMatchObject({ method: 'isco-fallback', rejected: 0 });
    expect(title.get('9252')!.occupations).toEqual(['warehouse worker']);
  });

  it('counts title coverage and tells the joined units apart', () => {
    expect(coverageOf([...title.values()])).toEqual({
      units: 4,
      withAnySkills: 3,
      usable: 0,
      fullyMatched: 2,
      sharingProfile: 0,
      distinctProfiles: 3,
      titleJoined: 2,
      rejected: 1
    });
    expect(buildBranches('2134', title, 5)[0]).toMatchObject({ soc: '2139', identical: false });
  });

  it('fails loudly when a unit has no ISCO profile to fall back on', () => {
    expect(() =>
      buildTitleProfiles(UNITS, ENTRIES, exactTitleMatcher(OCCUPATIONS), RELATIONS, new Map())
    ).toThrow('No ISCO profile for SOC');
  });
});

describe('semanticTitleMatcher', () => {
  const vector = (x: number, y: number): Float32Array => Float32Array.from([x, y]);
  const vectors = new Map([
    ['software developer', vector(1, 0)],
    ['programmer', vector(0, 1)],
    ['web developer', vector(0.8, 0.6)],
    ['warehouse worker', vector(0, 1)],
    ['coder', vector(0.96, 0.28)],
    ['knitter', vector(0.6, -0.8)]
  ]);
  const match = semanticTitleMatcher(OCCUPATIONS, vectors, 0.9);
  const entry = (title: string, isco = '2512'): IndexEntry => ({ soc: '2134', isco, title });
  const labels = (title: string, isco?: string): string[] =>
    match(entry(title, isco)).occupations.map((occupation) => occupation.label);

  it('takes the occupation whose label is most similar, within the entry’s ISCO group', () => {
    expect(labels(' Coder ')).toEqual(['software developer']);
    expect(labels('warehouse worker')).toEqual(['software developer', 'web developer']);
    expect(labels('warehouse worker', '9333')).toEqual(['warehouse worker']);
  });

  it('shares an entry between occupations tied at the best score', () => {
    expect(labels('programmer')).toEqual(['software developer', 'web developer']);
  });

  it('turns away a title under the threshold, but not one it can’t compare', () => {
    expect(match(entry('knitter'))).toEqual({ occupations: [], rejected: true });
    expect(match(entry('no vector'))).toEqual({ occupations: [], rejected: false });
    expect(match(entry('coder', '9999'))).toEqual({ occupations: [], rejected: false });
    expect(
      semanticTitleMatcher(OCCUPATIONS, new Map([...vectors, ['', vector(1, 0)]]), 0.9)(entry('  '))
    ).toEqual({ occupations: [], rejected: false });
  });

  it('refuses to compare embeddings of different lengths', () => {
    const mixed = new Map([...vectors, ['three dims', Float32Array.from([1, 0, 0])]]);
    expect(() => semanticTitleMatcher(OCCUPATIONS, mixed, 0.9)(entry('three dims'))).toThrow(
      'Embedding lengths differ: 3 and 2'
    );
  });

  it('remembers each title and group it has matched', () => {
    expect(match(entry('coder'))).toBe(match(entry('CODER')));
  });

  it('builds title profiles the same way the exact matcher does', () => {
    const isco = buildSocProfiles(UNITS, ISCO_COUNTS, buildIscoProfiles(OCCUPATIONS, RELATIONS));
    const profiles = buildTitleProfiles(UNITS, [entry('coder')], match, RELATIONS, isco);
    expect(profiles.get('2134')).toMatchObject({
      method: 'title',
      matchedShare: 1,
      titleMatches: [{ label: 'software developer', entries: 1 }]
    });
  });
});

describe('overlap and transferFactor', () => {
  it('is the weighted Jaccard of two skill sets', () => {
    const a = weights([
      ['x', 1],
      ['y', 0.5]
    ]);
    const b = weights([
      ['x', 0.5],
      ['z', 1]
    ]);
    expect(overlap(a, b)).toBeCloseTo(0.5 / 2.5);
    expect(overlap(new Map(), new Map())).toBe(0);
  });

  it('runs from 0.1 for no overlap to 0.5 at the close cut-off, capped', () => {
    expect(transferFactor(0)).toBe(0.1);
    expect(transferFactor(-1)).toBe(0.1);
    expect(CLOSE_OVERLAP).toBe(0.3);
    expect(transferFactor(0.15)).toBe(0.3);
    expect(transferFactor(0.3)).toBe(0.5);
    expect(transferFactor(0.5)).toBe(0.5);
    expect(transferFactor(0.9)).toBe(0.5);
  });

  it('lists shared skills by their smaller weight, up to a limit', () => {
    const a = weights([
      ['b', 1],
      ['a', 1],
      ['c', 0.5]
    ]);
    const b = weights([
      ['a', 0.5],
      ['b', 0.5],
      ['c', 1]
    ]);
    expect(sharedSkills(a, b, 2)).toEqual([
      { skill: 'a', weight: 0.5 },
      { skill: 'b', weight: 0.5 }
    ]);
  });
});

describe('buildLadder', () => {
  it('orders by skill level, then median pay with unpublished last, then code', () => {
    const units: Unit[] = [
      { soc: '1243', title: 'Managers', major: 1 },
      { soc: '9252', title: 'Operatives', major: 9 },
      { soc: '9253', title: 'Delivery', major: 9 },
      { soc: '9259', title: 'n.e.c.', major: 9 },
      { soc: '9251', title: 'Supervisors', major: 9 }
    ];
    const medians = new Map<string, number | null>([
      ['9252', 29000],
      ['9253', 28000],
      ['9259', null],
      ['1243', 50000]
    ]);
    const ladder = buildLadder(units, medians, new Map());
    expect(ladder.map((rung) => rung.unit.soc)).toEqual(['9253', '9252', '9251', '9259', '1243']);
    expect(ladder[0]).toMatchObject({ skillLevel: 1, median: 28000, coreSkills: 0 });
  });
});

describe('sources', () => {
  it('reads unit groups from the framework sheet', () => {
    expect(
      unitsFromFramework([
        ['Unique ID', 'Major'],
        [null, 1, null, null, null, 'MANAGERS'],
        [null, null, null, null, 2134, ' Programmers '],
        [null, null, null, null, '9252', 'Warehouse operatives']
      ])
    ).toEqual([
      { soc: '2134', title: 'Programmers', major: 2 },
      { soc: '9252', title: 'Warehouse operatives', major: 9 }
    ]);
  });

  it('counts index entries by unit and ISCO code, skipping bad codes', () => {
    const row = (soc: unknown, sub: string, isco: unknown): unknown[] => {
      const cells: unknown[] = new Array(13).fill(null);
      cells[6] = soc;
      cells[7] = sub;
      cells[12] = isco;
      return cells;
    };
    const counts = countIndex([
      ['header'],
      row(2134, '2134/01', 2512),
      row(2134, '2134/02', 2512),
      row('2134', '2134/02', 2513),
      row('}}}}', 'x', 2512),
      row(9252, '9252/00', null),
      [null, null, null, null, null, null, 2134, undefined, null, null, null, null, 2512]
    ]);
    expect(counts.rows).toBe(4);
    expect(counts.entries[0]).toEqual({ soc: '2134', isco: '2512', title: '' });
    expect(counts.subUnits).toBe(2);
    expect(counts.iscoCounts.get('2134')).toEqual(
      new Map([
        ['2512', 3],
        ['2513', 1]
      ])
    );
  });

  it('reads full-time medians, with suppressed cells as null', () => {
    expect(
      mediansFromAshe([
        ['Description', 'Code', 'Jobs', 'Median'],
        ['All employees', '', 1, 40000],
        ['Managers', "'1", 1, 60000],
        ['Programmers', "'2134", 1, 59862.5],
        ['Elected', "'1112", 'x', 'x']
      ])
    ).toEqual(
      new Map([
        ['2134', 59862.5],
        ['1112', null]
      ])
    );
  });

  it('reads the UK job families (minor groups) from ASHE Table 14.7a', () => {
    expect(
      ukMinorGroupsFromAshe([
        ['Description', 'Code'],
        ['Managers, Directors and Senior Officials', "'1"],
        ['Corporate Managers and Directors', "'11"],
        [' Functional Managers and Directors ', "'113"],
        ['Finance Professionals', ' 242 '],
        ['Programmers', "'2134"]
      ])
    ).toEqual(
      new Map([
        ['113', 'Functional Managers and Directors'],
        ['242', 'Finance Professionals']
      ])
    );
  });

  it('reads the US job families (minor groups) from the OEWS national file by its headers', () => {
    expect(
      usMinorGroupsFromOews([
        ['AREA', 'OCC_CODE', 'OCC_TITLE', 'O_GROUP'],
        [99, '00-0000', 'All Occupations', 'total'],
        [99, '15-0000', 'Computer and Mathematical Occupations', 'major'],
        [99, '15-1200', ' Computer Occupations ', 'minor'],
        [99, '15-1250', 'Software Developers', 'broad'],
        [99, '11-3000', 'Operations Specialties Managers', 'minor']
      ])
    ).toEqual(
      new Map([
        ['15-1200', 'Computer Occupations'],
        ['11-3000', 'Operations Specialties Managers']
      ])
    );
    expect(() => usMinorGroupsFromOews([['OCC_CODE', 'OCC_TITLE']])).toThrow('O_GROUP');
    expect(() => usMinorGroupsFromOews([])).toThrow('OCC_CODE');
  });

  it('reads ESCO occupations and relations', () => {
    expect(
      escoOccupations([
        {
          conceptUri: 'o1',
          preferredLabel: 'Developer',
          altLabels: 'Coder\n\n programmer ',
          iscoGroup: '2512'
        },
        { conceptUri: 'o2', preferredLabel: 'no group', iscoGroup: '' }
      ])
    ).toEqual([
      { uri: 'o1', label: 'Developer', labels: ['developer', 'coder', 'programmer'], isco: '2512' }
    ]);
    expect(
      escoRelations([
        { occupationUri: 'o1', skillUri: 's1', relationType: 'essential' },
        { occupationUri: 'o1', skillUri: 's2', relationType: 'optional' },
        { occupationUri: 'o1', skillUri: 's3', relationType: 'other' }
      ])
    ).toEqual([
      { occupationUri: 'o1', skillUri: 's1', essential: true },
      { occupationUri: 'o1', skillUri: 's2', essential: false }
    ]);
    expect(() => escoRelations([{ relation: 'essential' }])).toThrow(
      'ESCO file has no "relationType" column'
    );
  });

  it('drops ignored generic labels but keeps the occupation for the ISCO join', () => {
    expect([...IGNORED_ESCO_LABELS]).toEqual(['driver']);
    expect(
      escoOccupations([
        {
          conceptUri: 'o1',
          preferredLabel: 'hearse driver',
          altLabels: 'Driver\nfuneral driver',
          iscoGroup: '8322'
        },
        {
          conceptUri: 'o2',
          preferredLabel: 'mover',
          altLabels: 'furniture mover',
          iscoGroup: '9333'
        },
        { conceptUri: 'o3', preferredLabel: 'Driver', altLabels: '', iscoGroup: '8322' }
      ])
    ).toEqual([
      {
        uri: 'o1',
        label: 'hearse driver',
        labels: ['hearse driver', 'funeral driver'],
        isco: '8322'
      },
      { uri: 'o2', label: 'mover', labels: ['mover', 'furniture mover'], isco: '9333' },
      { uri: 'o3', label: 'Driver', labels: [], isco: '8322' }
    ]);
    expect(
      escoOccupations(
        [{ conceptUri: 'o1', preferredLabel: 'driver', altLabels: '', iscoGroup: '8322' }],
        new Set()
      )[0]!.labels
    ).toEqual(['driver']);
  });

  it('reads ESCO skills, keeping the latest row of a skill listed twice', () => {
    const row = (modifiedDate: string, label: string): Record<string, string> => ({
      conceptUri: 'http://data.europa.eu/esco/skill/s1',
      preferredLabel: label,
      altLabels: 'pump work\n\n run pumps ',
      skillType: 'skill/competence',
      reuseLevel: 'sector-specific',
      description: 'Operate pumps.',
      modifiedDate
    });
    expect(
      escoSkills([
        row('2025-11-26T10:07:57.331Z', 'latest'),
        row('2025-07-31T09:41:33.786Z', 'older'),
        {
          ...row('2025-01-01T00:00:00.000Z', 'knowledge'),
          conceptUri: 'http://data.europa.eu/esco/skill/s2',
          skillType: '',
          reuseLevel: ''
        }
      ])
    ).toEqual([
      {
        conceptUri: 'http://data.europa.eu/esco/skill/s1',
        skillId: 's1',
        preferredLabel: 'latest',
        altLabels: ['pump work', 'run pumps'],
        skillType: 'skill/competence',
        reuseLevel: 'sector-specific',
        description: 'Operate pumps.',
        modifiedDate: '2025-11-26T10:07:57.331Z'
      },
      expect.objectContaining({ skillId: 's2', skillType: '', reuseLevel: '' })
    ]);
  });

  it('refuses an ESCO skill it can’t read', () => {
    const good = {
      conceptUri: 'http://data.europa.eu/esco/skill/s1',
      preferredLabel: 'x',
      altLabels: '',
      skillType: 'knowledge',
      reuseLevel: 'transversal',
      description: '',
      modifiedDate: ''
    };
    expect(() => escoSkills([{ ...good, skillType: 'other' }])).toThrow(
      'ESCO skill has an unknown skillType: "other"'
    );
    expect(() => escoSkills([{ ...good, reuseLevel: 'other' }])).toThrow(
      'ESCO skill has an unknown reuseLevel: "other"'
    );
    expect(() => escoSkills([{ ...good, conceptUri: 'not a uri' }])).toThrow(
      'Not an ESCO skill URI'
    );
    const missing: Record<string, string> = { ...good };
    delete missing.description;
    expect(() => escoSkills([missing])).toThrow('ESCO file has no "description" column');
  });
});

describe('FIELDS', () => {
  it('lists 4-digit SOC codes, each once', () => {
    for (const field of FIELDS) {
      expect(field.socs.every((soc) => /^\d{4}$/.test(soc))).toBe(true);
      expect(new Set(field.socs).size).toBe(field.socs.length);
    }
  });
});

describe('renderReport', () => {
  const isco = buildSocProfiles(UNITS, ISCO_COUNTS, buildIscoProfiles(OCCUPATIONS, RELATIONS));
  const title = buildTitleProfiles(UNITS, ENTRIES, exactTitleMatcher(OCCUPATIONS), RELATIONS, isco);
  const joins = [
    { key: 'isco', name: 'Through ISCO-08', profiles: isco },
    { key: 'title', name: 'By job title', profiles: title }
  ].map((entry) => ({
    ...entry,
    coverage: coverageOf([...entry.profiles.values()]),
    quantiles: [{ quantile: 0.5, score: 0.25 }]
  }));
  const units = new Map(UNITS.map((unit) => [unit.soc, unit]));
  const field = { key: 'software', name: 'Software & <test>', socs: ['2134', '2139', '1111'] };
  const branchesFor = (soc: string): Map<string, Map<string, ReturnType<typeof buildBranches>>> =>
    new Map(
      joins.map((join) => [join.key, new Map([[soc, buildBranches(soc, join.profiles, 3)]])])
    );
  const html = renderReport({
    generated: '2026-12-17T00:00:00.000Z',
    index: { rows: 7, subUnits: 3 },
    units,
    skillLabels: new Map([['code', 'write <code>']]),
    joins,
    fields: [
      {
        field,
        ladder: buildLadder(
          [units.get('2134')!, units.get('2139')!],
          new Map([['2134', 59862.5]]),
          isco
        ),
        branches: branchesFor('2134')
      }
    ],
    branchCount: 3,
    semantic: { model: 'test-model', threshold: 0.85 }
  });

  it('shows both joins’ coverage, the ESCO credit, the ladder and branches, escaped', () => {
    expect(html).toContain('This page uses the ESCO classification of the European Commission');
    expect(html).toContain('<th>Through ISCO-08</th><th>By job title</th>');
    expect(html).toContain('<td><b>3</b> of 4</td><td><b>3</b> of 4</td>');
    expect(html).toContain('<td>—</td><td><b>2</b> of 4</td>');
    expect(html).toContain('50% ≤ 0.250');
    expect(html).toContain('Software &amp; &lt;test&gt;');
    expect(html).toContain(
      '2134 Programmers · £59,863 · core skills: Through ISCO-08 2 / By job title 2'
    );
    expect(html).toContain('2139 IT n.e.c. · not published');
    expect(html).toContain('write &lt;code&gt; (1.00)');
    expect(html).toContain('same field; identical skills');
    expect(html).toContain('2512 100%');
    expect(html).toContain('(by job title, 2 core skills)');
    expect(html).toContain('Titles matched:</b> 67% of the unit');
    expect(html).toContain('software developer (1.5), web developer (0.5)');
    expect(html).toContain('(no title matched, so through ISCO-08, 2 core skills)');
    expect(html).toContain('embedded with test-model (run on this machine)');
    expect(html).toContain('cosine similarity is at least 0.85');
  });

  it('marks dropped titles, unmatched ISCO codes and units without a profile', () => {
    const partial = { ...title.get('2134')!, rejected: 2 };
    const page = renderReport({
      generated: 'now',
      index: { rows: 1, subUnits: 1 },
      units,
      skillLabels: new Map(),
      joins: [
        { ...joins[0]!, profiles: new Map([['9252', isco.get('9252')!]]) },
        { ...joins[1]!, profiles: new Map([['9252', partial]]) }
      ],
      fields: [
        {
          field: { key: 'w', name: 'W', socs: ['9252', '0000'] },
          ladder: buildLadder(
            [units.get('9252')!, { soc: '0000', title: 'Ghost', major: 9 }],
            new Map(),
            isco
          ),
          branches: new Map()
        }
      ],
      branchCount: 3
    });
    expect(page).toContain('9999 25% (no ESCO occupations)');
    expect(page).toContain('2 more turned away (another ISCO group, or too dissimilar)');
    expect(page).not.toContain('matched by meaning');
    expect(page).toContain('<p>No profile.</p>');
    expect(page).toContain('0000 unknown unit');
  });

  it('escapes and formats', () => {
    expect(escapeHtml(`<a href="x">'&'</a>`)).toBe(
      '&lt;a href=&quot;x&quot;&gt;&#39;&amp;&#39;&lt;/a&gt;'
    );
    expect(formatPay(null)).toBe('not published');
    expect(formatPay(29379.2)).toBe('£29,379');
    expect(formatEntries(3)).toBe('3');
    expect(formatEntries(1 / 3)).toBe('0.3');
  });
});

describe('buildTitleGroups', () => {
  const entries: IndexEntry[] = [
    { soc: '2134', isco: '2512', title: 'Programmer' },
    { soc: '2134', isco: '2512', title: 'programmer' },
    { soc: '2134', isco: '2512', title: 'Software developer' },
    { soc: '2134', isco: '2512', title: 'Web developer' },
    { soc: '2134', isco: '2512', title: 'no such title' },
    { soc: '2134', isco: '2512', title: 'HEO' },
    { soc: '2139', isco: '2512', title: 'IT helper' },
    { soc: '2139', isco: '2512', title: 'Information technology specialist' },
    { soc: '2139', isco: '2512', title: 'Band 3' }
  ];
  const groups = buildTitleGroups(UNITS, entries, exactTitleMatcher(OCCUPATIONS), RELATIONS);

  it("groups titles by the occupations they match, with those occupations' skills", () => {
    const programmers = groups.get('2134')!;
    expect(programmers.map((group) => group.titles)).toEqual([
      // "programmer" is a label of both developers: one group, matched to both
      ['Programmer'],
      ['Software developer'],
      ['Web developer']
    ]);
    const both = programmers[0]!;
    expect(both.occupations).toEqual(['software developer', 'web developer']);
    expect(both.skills).toEqual(
      weights([
        ['code', 1],
        ['test', 0.5],
        ['html', 0.25]
      ])
    );
    expect(both.essential).toEqual(
      weights([
        ['code', 1],
        ['test', 0.5],
        ['html', 0]
      ])
    );
    // a unit with matched titles drops the unmatched one and the code
    expect(programmers.flatMap((group) => group.titles)).not.toContain('no such title');
  });

  it('gives a unit with no matched title one group of its titles, closest to its name first', () => {
    expect(groups.get('2139')).toEqual([
      {
        titles: ['IT helper', 'Information technology specialist'],
        occupations: [],
        skills: new Map(),
        essential: new Map()
      }
    ]);
  });

  it('puts a title that is an occupation label first, then the one sharing most words', () => {
    const more = buildTitleGroups(
      [{ soc: '2134', title: 'Programmers', major: 2 }],
      [
        { soc: '2134', isco: '2512', title: 'Lead software developer' },
        { soc: '2134', isco: '2512', title: 'Software developer' },
        { soc: '2134', isco: '2512', title: 'Coder' }
      ],
      () => ({ occupations: [OCCUPATIONS[0]!], rejected: false }),
      RELATIONS
    );
    expect(more.get('2134')![0]!.titles).toEqual([
      'Software developer',
      'Lead software developer',
      'Coder'
    ]);
  });

  it('leaves a unit with no titles empty', () => {
    expect(groups.get('9252')).toEqual([]);
    expect(groups.get('1111')).toEqual([]);
  });
});
