// cspell:ignore Orthopedic Payband Pediatric
import { describe, expect, it } from 'vitest';
import {
  activePathFilterCount,
  buildCareerPaths,
  careerPathView,
  chosenPathHiddenReasons,
  cleanRoleTitle,
  CLOSE_OVERLAP,
  DEFAULT_MEDIAN_CORE_SKILLS,
  DEFAULT_PATH_FILTERS,
  escoSkillDocId,
  essentialCountOf,
  evaluateTreeRoute,
  extractEscoSkillId,
  filterCareerPathTree,
  filterPreviewCounts,
  isManagementSoc,
  isUsUmbrellaSoc,
  JOB_LINKS_MAX,
  JOB_SKILLS_NEIGHBOUR_MAX,
  maxFreePathPay,
  medianCoreSkillCountOf,
  neighbourSkillsFor,
  OTHER_ROLES_MAX,
  overlap,
  parsePathFilters,
  PATH_FREE_MAX,
  PATH_MAX_PER_END_JOB,
  PATH_MAX_PER_FIRST_STEP,
  pathLabelOf,
  payShadeLevel,
  pickGroupDisplayTitle,
  rankOtherRoles,
  rateCareerPath,
  roleTitleWords,
  routeKey,
  routePassesFilters,
  singularTitle,
  skillImportanceOf,
  skillWeightMap,
  SOC_SKILLS_COLLECTIONS,
  socConnectionsFor,
  socSkillsCollectionFor,
  socSkillsDocId,
  socSkillsSummaryDocId,
  titleGroupWeightMap,
  transferFactor,
  transferFactorBetween,
  treeOverlap,
  treeRoutePath,
  UK_REGULATED_PROFESSIONS_COLLECTION,
  ukRegulatedProfessionDocId,
  usLinkExcluded
} from '../skills';
import type {
  CareerPathNode,
  OtherRolesGroupInput,
  SocJobLink,
  SocSkillEntry,
  TreeJobMeta,
  UnlockedCareerPathTree
} from '../skills';

const entry = (skillId: string, weight: number): SocSkillEntry => ({
  skillId,
  label: skillId,
  weight,
  essentialShare: 0,
  importance: 'desirable'
});

describe('ESCO ids', () => {
  it('takes the id from an ESCO skill URI', () => {
    expect(
      extractEscoSkillId('http://data.europa.eu/esco/skill/0005c151-5b5a-4a66-8aac-60e734beb1ab')
    ).toBe('0005c151-5b5a-4a66-8aac-60e734beb1ab');
  });

  it.each([
    'http://data.europa.eu/esco/occupation/abc',
    'http://data.europa.eu/esco/skill/',
    'http://data.europa.eu/esco/skill/a/b',
    'http://data.europa.eu/esco/skill/a b',
    ''
  ])('refuses %j', (uri) => {
    expect(() => extractEscoSkillId(uri)).toThrow('Not an ESCO skill URI');
  });

  it('builds versioned doc ids', () => {
    expect(escoSkillDocId('abc-1')).toBe('esco-v1.2.1-abc-1');
    expect(escoSkillDocId('abc', 'v1.2.2')).toBe('esco-v1.2.2-abc');
    expect(socSkillsDocId('2134')).toBe('uk-2134-esco-v1.2.1');
    expect(socSkillsDocId('2134', 'v1.2.2')).toBe('uk-2134-esco-v1.2.2');
    expect(socSkillsDocId('15-1252')).toBe('usa-15-1252-esco-v1.2.1');
    expect(socSkillsSummaryDocId('uk')).toBe('uk-summary-esco-v1.2.1');
    expect(socSkillsSummaryDocId('usa', 'v1.2.2')).toBe('usa-summary-esco-v1.2.2');
  });

  it('keeps each country in its own collection', () => {
    expect(SOC_SKILLS_COLLECTIONS).toEqual({ uk: 'uk_soc_skills', usa: 'usa_soc_skills' });
    expect(socSkillsCollectionFor('usa')).toBe('usa_soc_skills');
  });

  it('refuses ids that could break a doc path', () => {
    expect(() => escoSkillDocId('a/b')).toThrow('Invalid ESCO skill id');
    expect(() => escoSkillDocId('')).toThrow('Invalid ESCO skill id');
    expect(() => socSkillsDocId('213')).toThrow('Invalid SOC unit code');
    expect(() => socSkillsDocId('2134/x')).toThrow('Invalid SOC unit code');
    expect(() => socSkillsDocId('15-125')).toThrow('Invalid SOC unit code');
    expect(() => socSkillsDocId('15-1252/x')).toThrow('Invalid SOC unit code');
    expect(() => socSkillsSummaryDocId('uk', 'v/1')).toThrow('Invalid ESCO version');
    expect(() => escoSkillDocId('abc', 'v1/2')).toThrow('Invalid ESCO version');
    expect(() => socSkillsDocId('2134', '')).toThrow('Invalid ESCO version');
  });
});

describe('skillImportanceOf', () => {
  it('is essential from an essential share of one half', () => {
    expect(skillImportanceOf(1)).toBe('essential');
    expect(skillImportanceOf(0.5)).toBe('essential');
    expect(skillImportanceOf(0.446)).toBe('desirable');
    expect(skillImportanceOf(0)).toBe('desirable');
  });
});

describe('overlap', () => {
  it('is the weighted Jaccard of two skill maps', () => {
    const a = new Map([
      ['x', 1],
      ['y', 0.5]
    ]);
    const b = new Map([
      ['x', 0.5],
      ['z', 1]
    ]);
    // shared min(1, 0.5) = 0.5; union max(1, 0.5) + 0.5 + 1 = 2.5
    expect(overlap(a, b)).toBeCloseTo(0.2);
    expect(overlap(a, a)).toBe(1);
  });

  it('is 0 when both are empty', () => {
    expect(overlap(new Map(), new Map())).toBe(0);
  });
});

describe('transferFactor', () => {
  it('rises from 0.1 to 0.5 at the close overlap, capped there', () => {
    expect(CLOSE_OVERLAP).toBe(0.3);
    expect(transferFactor(-1)).toBe(0.1);
    expect(transferFactor(0)).toBe(0.1);
    expect(transferFactor(0.15)).toBe(0.3);
    expect(transferFactor(0.3)).toBe(0.5);
    expect(transferFactor(0.6)).toBe(0.5);
    expect(transferFactor(0.9)).toBe(0.5);
  });
});

describe('transferFactorBetween', () => {
  it('measures two units’ skills lists by weight', () => {
    const a = [entry('x', 1), entry('y', 0.5)];
    expect(skillWeightMap(a)).toEqual(
      new Map([
        ['x', 1],
        ['y', 0.5]
      ])
    );
    expect(transferFactorBetween(a, a)).toBe(0.5);
    expect(transferFactorBetween(a, [entry('x', 0.5), entry('z', 1)])).toBe(0.37);
    expect(transferFactorBetween(a, [])).toBe(0.1);
    expect(transferFactorBetween([], [])).toBe(0.1);
  });
});

const scored = (skillId: string, weight: number, essential: boolean): SocSkillEntry => ({
  ...entry(skillId, weight),
  essentialShare: essential ? 1 : 0,
  importance: essential ? 'essential' : 'desirable'
});

const withEssentials = (count: number): { skills: SocSkillEntry[] } => ({
  skills: Array.from({ length: count }, (_, i) => scored(`e${i}`, 1, true))
});

describe('medianCoreSkillCountOf', () => {
  it('counts only essential skills', () => {
    expect(essentialCountOf([scored('a', 1, true), scored('b', 0.5, false)])).toBe(1);
  });

  it('takes the median over usable jobs only', () => {
    expect(
      medianCoreSkillCountOf([
        withEssentials(4),
        withEssentials(5),
        withEssentials(9),
        withEssentials(20)
      ])
    ).toBe(9);
  });

  it('rounds an even middle pair', () => {
    expect(medianCoreSkillCountOf([withEssentials(5), withEssentials(8)])).toBe(7);
  });

  it('falls back to the default with no usable job', () => {
    expect(medianCoreSkillCountOf([withEssentials(2)])).toBe(DEFAULT_MEDIAN_CORE_SKILLS);
    expect(medianCoreSkillCountOf([])).toBe(DEFAULT_MEDIAN_CORE_SKILLS);
  });
});

describe('neighbourSkillsFor', () => {
  const shared = ['s1', 's2', 's3'].map((id) => scored(id, 1, true));

  it("takes close jobs' skills the job lacks, at their highest weight, by weight then id", () => {
    const result = neighbourSkillsFor([
      { soc: 'a', skills: [...shared] },
      { soc: 'b', skills: [...shared, scored('x', 0.5, false), scored('y', 1, true)] },
      { soc: 'c', skills: [...shared, scored('x', 1, true), scored('w', 1, true)] },
      // no overlap with a: its skills never reach a's neighbours
      { soc: 'd', skills: [scored('far', 1, true)] }
    ]);
    expect(result.get('a')).toEqual([
      { skillId: 'w', label: 'w', weight: 1 },
      { skillId: 'x', label: 'x', weight: 1 },
      { skillId: 'y', label: 'y', weight: 1 }
    ]);
    expect(result.get('d')).toEqual([]);
  });

  it('keeps the first label at a tied weight and stops at the cap', () => {
    const many = Array.from({ length: JOB_SKILLS_NEIGHBOUR_MAX + 5 }, (_, i) =>
      scored(`n${String(i).padStart(2, '0')}`, 0.5, false)
    );
    // 20 shared core skills keep b close despite its 45 extra optional ones (20 / 42.5)
    const core = Array.from({ length: 20 }, (_, i) => scored(`c${i}`, 1, true));
    const result = neighbourSkillsFor([
      { soc: 'a', skills: [...core] },
      { soc: 'b', skills: [...core, ...many] },
      { soc: 'c', skills: [...core, { ...many[0]!, label: 'other label' }] }
    ]);
    expect(result.get('a')).toHaveLength(JOB_SKILLS_NEIGHBOUR_MAX);
    expect(result.get('a')![0]).toEqual({ skillId: 'n00', label: 'n00', weight: 0.5 });
  });

  it('needs an overlap of at least CLOSE_OVERLAP', () => {
    const own = [scored('s1', 1, true)];
    // overlap 1/4: s1 shared, three skills only b has
    const other = [
      scored('s1', 1, true),
      scored('p', 1, true),
      scored('q', 1, true),
      scored('r', 1, true)
    ];
    expect(1 / 4).toBeLessThan(CLOSE_OVERLAP);
    expect(
      neighbourSkillsFor([
        { soc: 'a', skills: own },
        { soc: 'b', skills: other }
      ]).get('a')
    ).toEqual([]);
  });
});

// a job whose skills all weigh 1, so overlap is shared skills over all skills
const job = (
  soc: string,
  skills: string[],
  extra: { title?: string; skillLevel?: number } = {}
): { soc: string; title: string; skillLevel: number; skills: SocSkillEntry[] } => ({
  soc,
  title: extra.title ?? `Job ${soc}`,
  skillLevel: extra.skillLevel ?? 0,
  skills: skills.map((id) => entry(id, 1))
});
const ids = (prefix: string, count: number): string[] =>
  Array.from({ length: count }, (_, index) => `${prefix}${String(index)}`);

describe('socConnectionsFor', () => {
  const own = ids('s', 10);

  it('keeps the 10 closest jobs at overlap 0.1 or more, closest first, ties by code', () => {
    const targets = [10, 9, 8, 7, 6, 5, 5, 4, 3, 2, 1].map((shared, index) =>
      job(`T${String(index).padStart(2, '0')}`, own.slice(0, shared))
    );
    // 1 shared of 13 in all: 0.077, under the floor
    const weak = job('W', ['s0', 'x1', 'x2', 'x3']);
    const links = socConnectionsFor([job('A', own), ...targets, weak]).links.get('A')!;

    expect(links).toHaveLength(JOB_LINKS_MAX);
    expect(links.map((link) => link.overlap)).toEqual([
      1, 0.9, 0.8, 0.7, 0.6, 0.5, 0.5, 0.4, 0.3, 0.2
    ]);
    expect(links[5]!.soc).toBe('T05');
    expect(links[6]!.soc).toBe('T06');
    expect(links.some((link) => link.soc === 'W' || link.soc === 'T10')).toBe(false);
  });

  it('is one-way: a job can list another that lists closer jobs instead', () => {
    const hub = ids('h', 10);
    const close = hub.map((left) =>
      job(
        `N${left}`,
        hub.filter((id) => id !== left)
      )
    );
    const linksOf = socConnectionsFor([
      job('H', hub),
      ...close,
      job('L', ['h0', 'h1', 'z1', 'z2', 'z3'])
    ]).links;

    expect(linksOf.get('L')!.map((link) => link.soc)).toContain('H');
    expect(linksOf.get('H')!.map((link) => link.soc)).not.toContain('L');
  });

  it("carries the target's title, skill level and pay, and the pay change", () => {
    const { links } = socConnectionsFor(
      [
        job('A', own),
        job('B', own.slice(0, 5), { title: 'Bee', skillLevel: 3 }),
        job('C', own.slice(0, 4))
      ],
      {
        nationalPay: new Map([
          ['A', 30000],
          ['B', 36000]
        ])
      }
    );
    const [b, c] = links.get('A')!;

    expect(b).toEqual({
      soc: 'B',
      title: 'Bee',
      overlap: 0.5,
      nationalPay: 36000,
      payChange: 6000,
      payChangePct: 0.2,
      skillLevel: 3
    });
    expect(c).toMatchObject({ soc: 'C', nationalPay: null, payChange: null, payChangePct: null });
    // the source has no figure: the target's pay stays, the change doesn't
    expect(links.get('C')!.find((link) => link.soc === 'B')).toMatchObject({
      nationalPay: 36000,
      payChange: null
    });
  });

  it('treats a pay figure of 0 as no figure', () => {
    const { links } = socConnectionsFor([job('A', own), job('B', own.slice(0, 5))], {
      nationalPay: new Map([
        ['A', 30000],
        ['B', 0]
      ])
    });

    expect(links.get('A')![0]).toMatchObject({ nationalPay: null, payChange: null });
  });

  it('leaves a job with no skills, or none close enough, with no links', () => {
    const { links } = socConnectionsFor([
      job('A', own),
      job('E', []),
      { soc: 'F', skills: [entry('f0', 1)] }
    ]);

    expect(links.get('E')).toEqual([]);
    expect(links.get('F')).toEqual([]);
  });

  it('defaults a unit with no title or level to an empty title and level 0', () => {
    const { links } = socConnectionsFor([
      job('A', own),
      { soc: 'B', skills: own.map((id) => entry(id, 1)) }
    ]);

    expect(links.get('A')![0]).toMatchObject({ soc: 'B', title: '', skillLevel: 0 });
  });

  it('leaves out the links excludeLink refuses, and only those', () => {
    const { links } = socConnectionsFor(
      [job('A', own), job('B', own.slice(0, 5)), job('X', own.slice(0, 6))],
      {
        excludeLink: (_from, to) => to === 'X'
      }
    );

    expect(links.get('A')!.map((link) => link.soc)).toEqual(['B']);
    expect(links.get('X')!.map((link) => link.soc)).toEqual(['B', 'A']);
  });

  it('works out the same neighbour skills as neighbourSkillsFor', () => {
    const units = [job('A', own), job('B', [...own.slice(0, 6), 'b1']), job('C', ['c1'])];

    expect(socConnectionsFor(units).neighbours).toEqual(neighbourSkillsFor(units));
    expect(
      neighbourSkillsFor(units)
        .get('A')!
        .map((skill) => skill.skillId)
    ).toEqual(['b1']);
  });
});

describe('isUsUmbrellaSoc', () => {
  const socs = new Set([
    '00-0000',
    '15-0000',
    '15-1200',
    '15-1250',
    '15-1252',
    '13-1020',
    '29-1140'
  ]);

  it.each([
    ['00-0000', true],
    ['15-0000', true],
    ['15-1200', true],
    ['15-1250', true],
    ['15-1252', false],
    // a code ending in 0 with nothing under it is a job (BLS consolidated codes)
    ['13-1020', false],
    ['29-1140', false]
  ])('%s is an umbrella: %s', (soc, expected) => {
    expect(isUsUmbrellaSoc(soc, socs)).toBe(expected);
  });
});

describe('usLinkExcluded', () => {
  const excluded = usLinkExcluded(
    new Set(['15-0000', '15-1200', '15-1250', '15-1252', '15-1211', '13-1020'])
  );

  it('never links to an umbrella group', () => {
    expect(excluded('15-1252', '15-1250')).toBe(true);
    expect(excluded('15-1211', '15-0000')).toBe(true);
  });

  it('keeps a broad occupation off its own sub-jobs but not off other jobs', () => {
    expect(excluded('15-1250', '15-1252')).toBe(true);
    expect(excluded('15-1250', '15-1211')).toBe(false);
  });

  it('lets wider groups and ordinary jobs link to jobs within them', () => {
    expect(excluded('15-1200', '15-1252')).toBe(false);
    expect(excluded('15-0000', '15-1211')).toBe(false);
    expect(excluded('15-1252', '15-1211')).toBe(false);
    expect(excluded('15-1252', '13-1020')).toBe(false);
  });
});

describe('cleanRoleTitle', () => {
  it.each([
    ['Business analyst', 'Business analyst'],
    ['  Head   chef ', 'Head chef'],
    ['Registrar of births, deaths and marriages', 'Registrar of births, deaths and marriages'],
    ['3D artist', '3D artist'],
    ['111 health adviser', '111 health adviser'],
    ['Chief Executive Officer', 'Chief Executive Officer']
  ])('keeps %j', (raw, expected) => {
    expect(cleanRoleTitle(raw)).toBe(expected);
  });

  it.each([
    'A',
    'A1',
    'HEO',
    'AP(T)',
    'Band 3',
    'Band 1b',
    'Grade 7',
    'Payband 2',
    'Pay band 4',
    '1 technician',
    '2b technician',
    'Higher (d) executive officer',
    'x',
    ''
  ])('drops %j', (raw) => {
    expect(cleanRoleTitle(raw)).toBeNull();
  });
});

describe('titleGroupWeightMap', () => {
  it('weights essential skills 1 and desirable 0.5', () => {
    const weights = titleGroupWeightMap(
      { titles: ['Chef'], essentialSkillIds: ['a'], desirableSkillIds: ['b', 'a'] },
      new Map([['z', 1]])
    );
    expect([...weights]).toEqual([
      ['b', 0.5],
      ['a', 1]
    ]);
  });

  it('takes the fallback, as a copy, when the group has no skill ids', () => {
    const fallback = new Map([['z', 0.75]]);
    const weights = titleGroupWeightMap({ titles: ['Chef'] }, fallback);
    expect([...weights]).toEqual([['z', 0.75]]);
    weights.set('y', 1);
    expect(fallback.has('y')).toBe(false);
  });

  it('reads one list without the other', () => {
    expect([
      ...titleGroupWeightMap({ titles: ['x'], desirableSkillIds: ['d'] }, new Map())
    ]).toEqual([['d', 0.5]]);
  });
});

describe('rankOtherRoles', () => {
  const group = (
    soc: string,
    titleGroups: OtherRolesGroupInput['titleGroups'],
    linkOverlap = 0.2,
    skills: SocSkillEntry[] = []
  ): OtherRolesGroupInput => ({ soc, title: `Group ${soc}`, linkOverlap, skills, titleGroups });
  const cv = (
    ...ids: (string | null)[]
  ): { matchedSkillId: string | null; shownInExperience: boolean }[] =>
    ids.map((id) => ({ matchedSkillId: id, shownInExperience: true }));

  it('ranks by how many CV skills each title uses, and counts them', () => {
    const roles = rankOtherRoles({
      groups: [
        group('1', [{ titles: ['Few'], essentialSkillIds: ['a'] }]),
        group('2', [{ titles: ['Many'], essentialSkillIds: ['a', 'b', 'c'] }]),
        group('3', [{ titles: ['None'], essentialSkillIds: ['q'] }])
      ],
      userGroupSkills: [],
      cvSkills: cv('a', 'b', 'c', null)
    });
    expect(roles).toEqual([
      { soc: '2', title: 'Many', groupTitle: 'Group 2', matchedSkillCount: 3 },
      { soc: '1', title: 'Few', groupTitle: 'Group 1', matchedSkillCount: 1 },
      { soc: '3', title: 'None', groupTitle: 'Group 3', matchedSkillCount: null }
    ]);
  });

  it('breaks a tie on the count by overlap with the CV, then the closer link', () => {
    const roles = rankOtherRoles({
      groups: [
        group('1', [{ titles: ['Broad'], essentialSkillIds: ['a', 'x', 'y', 'z'] }], 0.5),
        group('2', [{ titles: ['Narrow'], essentialSkillIds: ['a'] }], 0.1),
        group('3', [{ titles: ['Narrow twin'], essentialSkillIds: ['a'] }], 0.3)
      ],
      userGroupSkills: [],
      cvSkills: cv('a')
    });
    expect(roles.map((role) => role.title)).toEqual(['Narrow twin', 'Narrow', 'Broad']);
  });

  it('weights a CV skill not shown in work as 0.5', () => {
    const roles = rankOtherRoles({
      groups: [
        group('1', [{ titles: ['Listed'], essentialSkillIds: ['a', 'b'] }]),
        group('2', [{ titles: ['Shown'], essentialSkillIds: ['c', 'd'] }])
      ],
      userGroupSkills: [],
      cvSkills: [
        { matchedSkillId: 'a', shownInExperience: false },
        { matchedSkillId: 'c', shownInExperience: true },
        { matchedSkillId: 'c', shownInExperience: false }
      ]
    });
    expect(roles.map((role) => role.title)).toEqual(['Shown', 'Listed']);
  });

  it('ranks by the user group skills with no CV score, without counts', () => {
    const roles = rankOtherRoles({
      groups: [
        group('1', [{ titles: ['Far'], essentialSkillIds: ['x'] }]),
        group('2', [{ titles: ['Near'], essentialSkillIds: ['a', 'b'] }])
      ],
      userGroupSkills: [entry('a', 1), entry('b', 1)],
      cvSkills: null
    });
    expect(roles).toEqual([
      { soc: '2', title: 'Near', groupTitle: 'Group 2', matchedSkillCount: null },
      { soc: '1', title: 'Far', groupTitle: 'Group 1', matchedSkillCount: null }
    ]);
  });

  it('falls back to the group skills when no title uses a CV skill', () => {
    const roles = rankOtherRoles({
      groups: [
        group('1', [{ titles: ['Far'], essentialSkillIds: ['x'] }]),
        group('2', [{ titles: ['Near'], essentialSkillIds: ['a'] }])
      ],
      userGroupSkills: [entry('a', 1)],
      cvSkills: cv('q', null)
    });
    expect(roles.map((role) => [role.title, role.matchedSkillCount])).toEqual([
      ['Near', null],
      ['Far', null]
    ]);
  });

  it('gives a title group without skills its group skills', () => {
    const roles = rankOtherRoles({
      groups: [
        group('1', [{ titles: ['Fallback'] }], 0.2, [entry('a', 1)]),
        group('2', [{ titles: ['No skills at all'] }])
      ],
      userGroupSkills: [],
      cvSkills: cv('a')
    });
    expect(roles).toEqual([
      { soc: '1', title: 'Fallback', groupTitle: 'Group 1', matchedSkillCount: 1 }
    ]);
  });

  it('never suggests the user their own title, and shows a title once', () => {
    const roles = rankOtherRoles({
      groups: [
        group('1', [{ titles: ['software developer', 'Programmer'], essentialSkillIds: ['a'] }]),
        group('2', [{ titles: ['Software Developer'], essentialSkillIds: ['a'] }]),
        group('3', [{ titles: ['programmer'], essentialSkillIds: ['a'] }], 0.1)
      ],
      userGroupSkills: [],
      cvSkills: cv('a'),
      excludeTitle: ' Software developer '
    });
    expect(roles.map((role) => role.title)).toEqual(['Programmer']);
  });

  it('takes at most two from one group while others have roles', () => {
    const many = Array.from({ length: 4 }, (_, index) => ({
      titles: [`Strong ${String(index)}`],
      essentialSkillIds: ['a', 'b']
    }));
    const roles = rankOtherRoles({
      groups: [
        group('1', many),
        group('2', [{ titles: ['Weak 1'], essentialSkillIds: ['a'] }]),
        group('3', [
          { titles: ['Weak 2'], essentialSkillIds: ['a'] },
          { titles: ['Weak 3'], essentialSkillIds: ['a'] }
        ])
      ],
      userGroupSkills: [],
      cvSkills: cv('a', 'b')
    });
    expect(roles).toHaveLength(OTHER_ROLES_MAX);
    expect(roles.filter((role) => role.soc === '1')).toHaveLength(2);
    expect(roles.map((role) => role.title)).toEqual([
      'Strong 0',
      'Strong 1',
      'Weak 1',
      'Weak 2',
      'Weak 3'
    ]);
  });

  it('fills from one group when there are not five otherwise', () => {
    const many = Array.from({ length: 6 }, (_, index) => ({
      titles: [`Role ${String(index)}`],
      essentialSkillIds: ['a']
    }));
    const roles = rankOtherRoles({
      groups: [
        group('1', many),
        group('2', [{ titles: ['Other'], essentialSkillIds: ['a'] }], 0.1)
      ],
      userGroupSkills: [],
      cvSkills: cv('a')
    });
    expect(roles.map((role) => role.title)).toEqual([
      'Role 0',
      'Role 1',
      'Role 2',
      'Role 3',
      'Other'
    ]);
    // the list stays in rank order: the filled-in roles take their place by score
  });

  it('returns nothing for groups without titles', () => {
    expect(
      rankOtherRoles({ groups: [group('1', [])], userGroupSkills: [], cvSkills: null })
    ).toEqual([]);
  });
});

describe('rateCareerPath', () => {
  it('drops a route that pays less at the end than at a step on the way', () => {
    expect(
      rateCareerPath(97_550, [
        { overlap: 0.4, nationalPay: 236_590 },
        { overlap: 0.4, nationalPay: 135_880 }
      ])
    ).toBeNull();
    expect(rateCareerPath(50_000, [])).toBeNull();
  });

  it('keeps a route with a big dip on the way but ranks it below the same route without it', () => {
    const direct = rateCareerPath(97_550, [
      { overlap: 0.3, nationalPay: 120_000 },
      { overlap: 0.3, nationalPay: 236_590 }
    ]);
    const detour = rateCareerPath(97_550, [
      { overlap: 0.3, nationalPay: 42_260 },
      { overlap: 0.3, nationalPay: 236_590 }
    ]);
    expect(detour).not.toBeNull();
    expect(detour!.score).toBeLessThan(direct!.score);
  });

  it('leaves a small dip on the way alone', () => {
    const level = rateCareerPath(59_863, [
      { overlap: 0.3, nationalPay: 59_863 },
      { overlap: 0.3, nationalPay: 64_326 }
    ]);
    const small = rateCareerPath(59_863, [
      { overlap: 0.3, nationalPay: 56_591 },
      { overlap: 0.3, nationalPay: 64_326 }
    ]);
    expect(small!.score).toBe(level!.score);
  });

  it('counts an end job with no pay figure against the route, unless their job has none either', () => {
    const unknown = rateCareerPath(60_000, [{ overlap: 0.35, nationalPay: null }]);
    const same = rateCareerPath(60_000, [{ overlap: 0.35, nationalPay: 60_000 }]);
    expect(unknown!.score).toBeLessThan(same!.score);
    expect(unknown!.nationalGainPct).toBeNull();
    expect(rateCareerPath(null, [{ overlap: 0.35, nationalPay: 80_000 }])!.score).toBe(0.6);
  });

  it('lets a pay rise count only as far as the weakest move fits', () => {
    const weak = rateCareerPath(30_000, [{ overlap: 0.12, nationalPay: 90_000 }]);
    const strong = rateCareerPath(30_000, [{ overlap: 0.35, nationalPay: 90_000 }]);
    expect(weak!.score).toBeCloseTo(0.6 * (0.12 / 0.35), 3);
    expect(strong!.score).toBe(1);
    expect(strong!.label).toBe('strong');
    expect(strong!.nationalGainPct).toBe(2);
  });

  it('labels by the stored, rounded score', () => {
    // a full fit and a 6.25% rise: 0.6 + 0.4 × 0.12497 is 0.649988, stored as 0.65
    const nearStrong = rateCareerPath(30_000, [
      { overlap: 0.35, nationalPay: 30_000 * (1 + 0.5 * 0.12497) }
    ]);
    expect(nearStrong!.score).toBe(0.65);
    expect(nearStrong!.label).toBe('strong');
  });

  it('counts a pay cut in full and labels by score', () => {
    const cut = rateCareerPath(40_000, [{ overlap: 0.35, nationalPay: 30_000 }]);
    expect(cut!.score).toBeCloseTo(0.6 - 0.4 * (0.25 / 0.35), 3);
    expect(cut!.label).toBe('possible');
    expect(rateCareerPath(40_000, [{ overlap: 0.25, nationalPay: 40_000 }])!.label).toBe('good');
  });
});

describe('title helpers', () => {
  it('splits a title into words without a final s', () => {
    expect([...roleTitleWords('Chefs and Head Cooks')]).toEqual(['chef', 'and', 'head', 'cook']);
  });

  it('makes a group name singular', () => {
    expect(singularTitle('Physician Assistants')).toBe('Physician Assistant');
    expect(singularTitle('Nurse Midwives')).toBe('Nurse Midwife');
    expect(singularTitle('Actuaries')).toBe('Actuary');
    expect(singularTitle('Coaches')).toBe('Coach');
    expect(singularTitle('Clergy')).toBe('Clergy');
  });
});

describe('pickGroupDisplayTitle', () => {
  it("uses the group's name when there are no titles", () => {
    expect(pickGroupDisplayTitle('Clergy', undefined)).toBe('Clergy');
    expect(pickGroupDisplayTitle('Clergy', [{ titles: [' '] }])).toBe('Clergy');
  });

  it('takes a title that is the group name', () => {
    expect(pickGroupDisplayTitle('Chefs', [{ titles: ['Head chef', 'Chef'] }])).toBe('Chef');
  });

  it('prefers the title most like the group name over a niche first title', () => {
    expect(
      pickGroupDisplayTitle('Managers and directors in retail and wholesale', [
        { titles: ['Shop manager', 'Retail manager'] }
      ])
    ).toBe('Retail manager');
    expect(
      pickGroupDisplayTitle('Biological scientists', [
        { titles: ['Biologist', 'Agricultural scientist'] }
      ])
    ).toBe('Biologist');
  });

  it('uses a plain group name over a title with words it lacks', () => {
    expect(
      pickGroupDisplayTitle('Physician Assistants', [
        { titles: ['Pediatric Physician Assistant', 'Orthopedic Physician Assistant'] }
      ])
    ).toBe('Physician Assistant');
  });

  it('never lets a lone role noun stand for a longer name', () => {
    expect(
      pickGroupDisplayTitle('Directors in consultancy services', [
        { titles: ['Director', 'Company director'] }
      ])
    ).toBe('Company director');
    expect(
      pickGroupDisplayTitle('Charitable organisation managers', [{ titles: ['Manager'] }])
    ).toBe('Charitable organisation manager');
    expect(
      pickGroupDisplayTitle('Managers and directors in charities', [{ titles: ['Manager'] }])
    ).toBe('Managers and directors in charities');
  });

  it('keeps the first title when none shares a field word', () => {
    expect(
      pickGroupDisplayTitle('Senior officers in fire, ambulance and prison services', [
        { titles: ['Governor', 'Warden'] }
      ])
    ).toBe('Governor');
  });
});

const link = (soc: string, overlap: number): SocJobLink => ({
  soc,
  title: soc,
  overlap,
  nationalPay: null,
  payChange: null,
  payChangePct: null,
  skillLevel: 0
});

const nodeMap = (nodes: CareerPathNode[]): Map<string, CareerPathNode> =>
  new Map(nodes.map((node) => [node.soc, node]));

describe('buildCareerPaths', () => {
  it('walks up to three moves, never back to a job on the route or through an umbrella', () => {
    const nodes = nodeMap([
      { soc: 'A', title: 'A', nationalPay: 30_000, links: [link('B', 0.3), link('U', 0.5)] },
      { soc: 'B', title: 'B', nationalPay: 35_000, links: [link('A', 0.3), link('C', 0.3)] },
      { soc: 'C', title: 'C', nationalPay: 40_000, links: [link('D', 0.3)] },
      { soc: 'D', title: 'D', nationalPay: 45_000, links: [link('E', 0.3)] },
      { soc: 'E', title: 'E', nationalPay: 50_000, links: [] },
      { soc: 'U', title: 'U', nationalPay: 90_000, links: [link('E', 0.5)], isUmbrella: true }
    ]);
    const paths = buildCareerPaths('A', nodes);
    const chains = paths.free.map((path) => path.steps.map((step) => step.soc).join('>'));
    // all three start with B: with no other first move, the cap doesn't hold any back
    expect(chains).toEqual(['B>C>D', 'B>C', 'B']);
    expect(paths.moreRoutes).toBe(0);
    expect(paths.moreEndJobs).toBe(0);
  });

  it('breaks ties by fewer moves, keeps at most two per end job and counts the rest', () => {
    const nodes = nodeMap([
      {
        soc: 'S',
        title: 'Start',
        nationalPay: 30_000,
        links: [
          link('T', 0.35),
          link('M1', 0.35),
          link('M2', 0.35),
          link('M3', 0.35),
          link('X', 0.2)
        ]
      },
      { soc: 'T', title: 'Target', nationalPay: 45_000, links: [] },
      ...['M1', 'M2', 'M3'].map((soc) => ({
        soc,
        title: soc,
        nationalPay: 45_000,
        links: [link('T', 0.35)]
      })),
      { soc: 'X', title: 'X', nationalPay: 30_000, links: [] }
    ]);
    const paths = buildCareerPaths('S', nodes);
    const ends = paths.free.map((path) => path.steps.at(-1)!.soc);
    expect(paths.free[0]!.steps.map((step) => step.soc)).toEqual(['M1']);
    expect(ends.filter((end) => end === 'T')).toHaveLength(2);
    expect(paths.free).toHaveLength(PATH_FREE_MAX);
    expect(paths.moreRoutes).toBe(3);
    expect(paths.moreEndJobs).toBe(2);
  });

  it('fills the five from held-back routes when there are too few first moves', () => {
    // F is close and pays well, so every route through it scores the top mark
    const nodes = nodeMap([
      { soc: 'S', title: 'Start', nationalPay: 30_000, links: [link('F', 0.5), link('G', 0.2)] },
      {
        soc: 'F',
        title: 'F',
        nationalPay: 50_000,
        links: ['E1', 'E2', 'E3', 'E4'].map((soc) => link(soc, 0.5))
      },
      ...['E1', 'E2', 'E3', 'E4'].map((soc) => ({
        soc,
        title: soc,
        nationalPay: 60_000,
        links: []
      })),
      { soc: 'G', title: 'G', nationalPay: 31_000, links: [] }
    ]);
    const paths = buildCareerPaths('S', nodes);
    const chains = paths.free.map((path) => path.steps.map((step) => step.soc).join('>'));
    // F alone is their closest move paying more, so it keeps a place; F>E1 then reaches the
    // first-move cap, G beats the other F routes for a place, then F>E2 and F>E3 fill what's left
    expect(chains).toEqual(['F>E1', 'F>E2', 'F>E3', 'F', 'G']);
    expect(paths.moreRoutes).toBe(1);
  });

  it('keeps two per first move while other first moves can fill the five', () => {
    const nodes = nodeMap([
      {
        soc: 'S',
        title: 'Start',
        nationalPay: 30_000,
        links: [link('F', 0.5), link('G', 0.2), link('H', 0.2), link('K', 0.2)]
      },
      {
        soc: 'F',
        title: 'F',
        nationalPay: 50_000,
        links: ['E1', 'E2', 'E3'].map((soc) => link(soc, 0.5))
      },
      ...['E1', 'E2', 'E3'].map((soc) => ({ soc, title: soc, nationalPay: 60_000, links: [] })),
      ...['G', 'H', 'K'].map((soc) => ({ soc, title: soc, nationalPay: 31_000, links: [] }))
    ]);
    const paths = buildCareerPaths('S', nodes);
    const firsts = paths.free.map((path) => path.steps[0]!.soc);
    expect(firsts.filter((soc) => soc === 'F')).toHaveLength(2);
    expect(firsts.slice(2).sort()).toEqual(['G', 'H', 'K']);
    expect(paths.moreRoutes).toBe(2);
  });

  it('breaks an equal score by the closer weakest move, then the bigger pay rise', () => {
    // all four reach the top score: fit is full from 0.35 and pay from +50%
    const nodes = nodeMap([
      {
        soc: 'S',
        title: 'Start',
        nationalPay: 30_000,
        links: [link('A', 0.4), link('B', 0.6), link('C', 0.6), link('D', 0.6)]
      },
      { soc: 'A', title: 'A', nationalPay: 60_000, links: [] },
      { soc: 'B', title: 'B', nationalPay: 45_000, links: [] },
      { soc: 'C', title: 'C', nationalPay: 60_000, links: [] },
      { soc: 'D', title: 'D', nationalPay: 50_000, links: [] }
    ]);
    const paths = buildCareerPaths('S', nodes);
    expect(paths.free.every((path) => path.score === 1)).toBe(true);
    expect(paths.free.map((path) => path.steps[0]!.soc)).toEqual(['C', 'D', 'B', 'A']);
  });

  it('ranks a route with no published end pay after a tied one with a known cut', () => {
    // a 17.5% cut and an unknown end pay both score 0.4 at a full-fit 0.35 move
    const nodes = nodeMap([
      {
        soc: 'S',
        title: 'Start',
        nationalPay: 30_000,
        links: [link('N2', 0.35), link('P', 0.35), link('N1', 0.35)]
      },
      { soc: 'P', title: 'P', nationalPay: 24_750, links: [] },
      { soc: 'N1', title: 'N1', nationalPay: null, links: [] },
      { soc: 'N2', title: 'N2', nationalPay: null, links: [] }
    ]);
    const { free } = buildCareerPaths('S', nodes);
    expect(free.map((path) => path.score)).toEqual([0.4, 0.4, 0.4]);
    expect(free.map((path) => path.steps[0]!.soc)).toEqual(['P', 'N1', 'N2']);
  });

  it('shows each step by its display title and group, from the shared cache', () => {
    const nodes = nodeMap([
      { soc: 'S', title: 'Start', nationalPay: 30_000, links: [link('P', 0.3)] },
      {
        soc: 'P',
        title: 'Physician Assistants',
        nationalPay: 90_000,
        links: [],
        titleGroups: [{ titles: ['Pediatric Physician Assistant'] }]
      }
    ]);
    const titles = new Map<string, string>();
    const [path] = buildCareerPaths('S', nodes, titles).free;
    expect(path!.steps[0]).toEqual({
      soc: 'P',
      title: 'Physician Assistant',
      groupTitle: 'Physician Assistants',
      overlap: 0.3
    });
    expect(titles.get('P')).toBe('Physician Assistant');
    expect(buildCareerPaths('S', nodes, titles).free[0]!.steps[0]!.title).toBe(
      'Physician Assistant'
    );
  });

  it('has nothing for a job it does not know', () => {
    expect(buildCareerPaths('Z', new Map())).toEqual({ free: [], moreRoutes: 0, moreEndJobs: 0 });
  });
});

describe('pay shading', () => {
  const step = (typicalPay: number | null): { typicalPay: number | null } => ({ typicalPay });

  it('finds the best-paid free step when it beats their pay', () => {
    expect(
      maxFreePathPay(
        [{ steps: [step(40_000), step(null)] }, { steps: [step(60_000)] }] as never,
        30_000
      )
    ).toBe(60_000);
    expect(maxFreePathPay([{ steps: [step(20_000)] }] as never, 30_000)).toBeNull();
    expect(maxFreePathPay([{ steps: [step(null)] }] as never, null)).toBeNull();
  });

  it('shades in quarters from their pay up to the best-paid step', () => {
    expect(payShadeLevel(null, 30_000, 70_000)).toBe(0);
    expect(payShadeLevel(40_000, 30_000, null)).toBe(0);
    expect(payShadeLevel(30_000, 30_000, 70_000)).toBe(0);
    expect(payShadeLevel(35_000, 30_000, 70_000)).toBe(1);
    expect(payShadeLevel(45_000, 30_000, 70_000)).toBe(2);
    expect(payShadeLevel(55_000, 30_000, 70_000)).toBe(3);
    expect(payShadeLevel(70_000, 30_000, 70_000)).toBe(4);
    expect(payShadeLevel(15_000, null, 70_000)).toBe(1);
    expect(payShadeLevel(40_000, 80_000, 70_000)).toBe(0);
  });
});

describe('buildCareerPaths: the whole tree (paths-whole-tree-data)', () => {
  const nodes = nodeMap([
    {
      soc: '2134',
      title: 'Programmers',
      nationalPay: 40_000,
      links: [link('2133', 0.5), link('1137', 0.2)]
    },
    {
      soc: '2133',
      title: 'IT business analysts',
      nationalPay: 50_000,
      hasHardRequirement: true,
      links: [link('1137', 0.299_96)]
    },
    { soc: '1137', title: 'IT directors', nationalPay: 80_000, links: [] }
  ]);

  it('keeps every route, ranked as the free five are, with each job described once', () => {
    const paths = buildCareerPaths('2134', nodes);
    expect(paths.tree!.r.map((route) => route.s.join('>'))).toEqual(
      [...paths.tree!.r].sort((a, b) => b.sc - a.sc).map((route) => route.s.join('>'))
    );
    expect(paths.tree!.r.map((route) => route.s.join('>')).sort()).toEqual([
      '1137',
      '2133',
      '2133>1137'
    ]);
    expect(Object.keys(paths.tree!.j).sort()).toEqual(['1137', '2133']);
    expect(paths.tree!.j['2133']).toEqual({
      t: 'IT business analyst',
      g: 'IT business analysts',
      p: 50_000,
      m: false,
      h: true
    });
    expect(paths.tree!.j['1137']).toMatchObject({ m: true, h: false, p: 80_000 });
    for (const route of paths.tree!.r) {
      const free = paths.free.find(
        (path) => path.steps.map((step) => step.soc).join('>') === route.s.join('>')
      );
      expect(free?.score).toBe(route.sc);
    }
  });

  it('rounds overlaps down, so a move just under CLOSE_OVERLAP stays under it', () => {
    const route = buildCareerPaths('2134', nodes).tree!.r.find((r) => r.s.length === 2)!;
    expect(route.o).toEqual([0.5, 0.2999]);
    expect(route.o[1]!).toBeLessThan(CLOSE_OVERLAP);
    expect(treeOverlap(0.4321)).toBe(0.4321);
    expect(treeOverlap(0.3)).toBe(0.3);
    expect(treeOverlap(0.123_456)).toBe(0.1234);
  });

  it('stores no tree for a job with no routes', () => {
    const lonely = nodeMap([{ soc: 'A', title: 'A', nationalPay: 1, links: [] }]);
    expect(buildCareerPaths('A', lonely).tree).toBeUndefined();
  });

  it('tells management jobs apart in both countries', () => {
    expect(['1137', '1150', '11-1021', '11-9199'].every(isManagementSoc)).toBe(true);
    expect(['2134', '6135', '15-1252', '13-1111', '111'].some(isManagementSoc)).toBe(false);
  });
});

describe('buildCareerPaths: the closest move keeps a free place', () => {
  // UK home carers (6135): the rating's skills part stops at PATH_FIT_CAP, so five moves to
  // better-paid jobs outrank the closest moves (the bug found 29 Dec 2026)
  const better = ['P1', 'P2', 'P3', 'P4', 'P5'];
  const carers = (
    startPay: number | null,
    overrides: Partial<Record<string, number>> = {}
  ): Map<string, CareerPathNode> =>
    nodeMap([
      {
        soc: '6135',
        title: 'Care workers and home carers',
        nationalPay: startPay,
        links: [
          link('6134', overrides['6134'] ?? 0.4334),
          link('6136', overrides['6136'] ?? 0.4321),
          ...better.map((soc) => link(soc, 0.36))
        ]
      },
      { soc: '6134', title: 'Houseparents', nationalPay: 30_211, links: [] },
      { soc: '6136', title: 'Senior care workers', nationalPay: 31_341, links: [] },
      ...better.map((soc) => ({ soc, title: soc, nationalPay: 45_000, links: [] }))
    ]);
  /** The close moves that made the free five. */
  const singles = (paths: ReturnType<typeof buildCareerPaths>): string[] =>
    paths.free
      .map((path) => path.steps.map((step) => step.soc).join('>'))
      .filter((chain) => chain === '6134' || chain === '6136');

  it('gives senior care worker the place: a near-tie goes to the better route', () => {
    const paths = buildCareerPaths('6135', carers(28_738));
    expect(singles(paths)).toEqual(['6136']);
    expect(paths.free).toHaveLength(PATH_FREE_MAX);
    // without the reserved place, the five better-paid moves would fill it
    expect(paths.moreRoutes).toBe(2);
  });

  it('keeps the free five within the caps', () => {
    const paths = buildCareerPaths('6135', carers(28_738));
    const ends = new Map<string, number>();
    const firsts = new Map<string, number>();
    for (const path of paths.free) {
      const end = path.steps.at(-1)!.soc;
      const first = path.steps[0]!.soc;
      ends.set(end, (ends.get(end) ?? 0) + 1);
      firsts.set(first, (firsts.get(first) ?? 0) + 1);
    }
    expect(Math.max(...ends.values())).toBeLessThanOrEqual(PATH_MAX_PER_END_JOB);
    expect(Math.max(...firsts.values())).toBeLessThanOrEqual(PATH_MAX_PER_FIRST_STEP);
  });

  it('picks the strictly closer job when it is closer to 2 decimals', () => {
    expect(singles(buildCareerPaths('6135', carers(28_738, { '6134': 0.45 })))).toEqual(['6134']);
  });

  it('reserves nothing without their pay, a close move, or one paying the same or more', () => {
    // with no place reserved, the free five are just the five best-ranked routes
    const unreserved = (paths: ReturnType<typeof buildCareerPaths>): void => {
      expect(paths.free.map((path) => path.steps.map((step) => step.soc).join('>'))).toEqual(
        paths.tree!.r.slice(0, PATH_FREE_MAX).map((route) => route.s.join('>'))
      );
    };
    unreserved(buildCareerPaths('6135', carers(null)));
    unreserved(buildCareerPaths('6135', carers(35_000)));
    const far = buildCareerPaths('6135', carers(28_738, { '6134': 0.29, '6136': 0.25 }));
    unreserved(far);
    expect(singles(far)).toEqual([]);
  });

  it('counts a move paying exactly the same', () => {
    expect(singles(buildCareerPaths('6135', carers(31_341)))).toEqual(['6136']);
  });
});

describe('ukRegulatedProfessionDocId', () => {
  it('builds a year-aware id from the register slug', () => {
    expect(UK_REGULATED_PROFESSIONS_COLLECTION).toBe('uk_regulated_professions');
    expect(ukRegulatedProfessionDocId('registered-gas-engineer', 2026)).toBe(
      'uk-registered-gas-engineer-2026'
    );
  });

  it('refuses a slug or year that would make a bad id', () => {
    expect(() => ukRegulatedProfessionDocId('Gas Engineer', 2026)).toThrow();
    expect(() => ukRegulatedProfessionDocId('a/b', 2026)).toThrow();
    expect(() => ukRegulatedProfessionDocId('gas', 26)).toThrow();
    expect(() => ukRegulatedProfessionDocId('gas', 2026.5)).toThrow();
  });
});

describe('buildCareerPaths: hard-requirement reasons on the tree (paths-unlock)', () => {
  const reason = { k: 'rpr_licence' as const, n: 'Door Supervisor', u: 'https://example.test/r' };
  const nodes = nodeMap([
    { soc: '9231', title: 'Security guards', nationalPay: 25_000, links: [link('9232', 0.5)] },
    {
      soc: '9232',
      title: 'Door supervisors',
      nationalPay: 26_000,
      hasHardRequirement: true,
      requirementDetails: [reason],
      links: [link('9233', 0.4)]
    },
    // reasons without the flag never ride along
    { soc: '9233', title: 'Wardens', nationalPay: 27_000, requirementDetails: [reason], links: [] }
  ]);

  it('carries reasons only on flagged jobs', () => {
    const tree = buildCareerPaths('9231', nodes).tree!;
    expect(tree.j['9232']!.q).toEqual([reason]);
    expect(tree.j['9233']).not.toHaveProperty('q');
  });

  it('adds no q to a flagged job without reasons', () => {
    const bare = nodeMap([
      { soc: 'A', title: 'A', nationalPay: 1, links: [link('B', 0.5)] },
      { soc: 'B', title: 'B', nationalPay: 2, hasHardRequirement: true, links: [] }
    ]);
    expect(buildCareerPaths('A', bare).tree!.j.B).not.toHaveProperty('q');
  });
});

describe('path views (paths-unlock)', () => {
  const jobs: Record<string, TreeJobMeta> = {
    A: { t: 'Analyst', g: 'Analysts', p: 40_000, m: false, h: false },
    B: { t: 'Director', g: 'Directors', p: 60_000, m: true, h: true }
  };

  it('labels a score as the rating does', () => {
    expect(pathLabelOf(0.65)).toBe('strong');
    expect(pathLabelOf(0.4)).toBe('good');
    expect(pathLabelOf(0.39)).toBe('possible');
  });

  it('turns a tree route into a stored path and keys it by its job codes', () => {
    const path = treeRoutePath({ s: ['A', 'B'], o: [0.5, 0.25], sc: 0.7 }, jobs);
    expect(path).toEqual({
      steps: [
        { soc: 'A', title: 'Analyst', groupTitle: 'Analysts', overlap: 0.5 },
        { soc: 'B', title: 'Director', groupTitle: 'Directors', overlap: 0.25 }
      ],
      label: 'strong',
      weakestOverlap: 0.25
    });
    expect(treeRoutePath({ s: ['Z'], o: [0.3], sc: 0.1 }, jobs).steps[0]).toMatchObject({
      title: 'Z',
      groupTitle: 'Z'
    });
    expect(routeKey(['A', 'B'])).toBe('A>B');
  });

  it('prices each step against the one before, and their own pay first', () => {
    const path = treeRoutePath({ s: ['A', 'B'], o: [0.5, 0.25], sc: 0.7 }, jobs);
    const view = careerPathView(
      path,
      { A: { typicalPay: 44_000, national: false }, B: { typicalPay: 66_000, national: true } },
      40_000,
      (soc) => jobs[soc]?.q ?? (soc === 'B' ? [{ k: 'federal', n: 'Pilot' }] : undefined)
    );
    expect(view.steps[0]).toMatchObject({ payChange: 4_000, payChangePct: 0.1 });
    expect(view.steps[0]).not.toHaveProperty('hardRequirements');
    expect(view.steps[1]).toMatchObject({
      typicalPayNational: true,
      payChange: 22_000,
      payChangePct: 0.5,
      hardRequirements: [{ k: 'federal', n: 'Pilot' }]
    });
    expect(view).toMatchObject({ endPay: 66_000, gainOverUserPct: 0.65 });
  });

  it('leaves pay empty for a job not priced yet, or with no pay of their own', () => {
    const view = careerPathView(treeRoutePath({ s: ['A'], o: [0.5], sc: 0.5 }, jobs), {}, null);
    expect(view.steps[0]).toMatchObject({
      typicalPay: null,
      typicalPayNational: false,
      payChange: null,
      payChangePct: null
    });
    expect(view).toMatchObject({ endPay: null, gainOverUserPct: null });
  });
});

describe('path filters (paths-unlock)', () => {
  // start pays 50k: C dips 30% on the way, M manages, H needs a licence, L pays less at the end
  const tree: UnlockedCareerPathTree = {
    startPay: 50_000,
    j: {
      C: { t: 'C', g: 'C', p: 35_000, m: false, h: false },
      E: { t: 'E', g: 'E', p: 60_000, m: false, h: false },
      M: { t: 'M', g: 'M', p: 70_000, m: true, h: false },
      H: { t: 'H', g: 'H', p: 55_000, m: false, h: true },
      L: { t: 'L', g: 'L', p: 45_000, m: false, h: false },
      N: { t: 'N', g: 'N', p: null, m: false, h: false }
    },
    r: [
      { s: ['E'], o: [0.5], sc: 0.9 },
      { s: ['C', 'E'], o: [0.5, 0.5], sc: 0.8 },
      { s: ['M'], o: [0.2], sc: 0.7 },
      { s: ['H', 'E'], o: [0.2, 0.25], sc: 0.6 },
      { s: ['L'], o: [0.4], sc: 0.5 },
      { s: ['N'], o: [0.4], sc: 0.4 }
    ]
  };
  const keys = (filters: typeof DEFAULT_PATH_FILTERS): string[] =>
    filterCareerPathTree(tree, filters).routes.map((route) => routeKey(route.s));

  it('reads the same facts the import counts with', () => {
    expect(evaluateTreeRoute(tree.r[1]!, tree.j, tree.startPay)).toEqual({
      maxDip: expect.closeTo(0.3),
      gain: expect.closeTo(0.2),
      managing: false,
      bigChanges: 0,
      hard: false
    });
    expect(evaluateTreeRoute(tree.r[5]!, tree.j, null)).toMatchObject({ maxDip: 0, gain: null });
    expect(evaluateTreeRoute({ s: ['?'], o: [0.1] }, tree.j, 50_000)).toMatchObject({
      managing: false,
      hard: false,
      bigChanges: 1
    });
  });

  it('keeps every route with the filters off, and counts end jobs', () => {
    expect(keys(DEFAULT_PATH_FILTERS)).toEqual(['E', 'C>E', 'M', 'H>E', 'L', 'N']);
    expect(filterCareerPathTree(tree, DEFAULT_PATH_FILTERS).endJobs).toBe(4);
  });

  it('applies each filter on its own', () => {
    const on = (change: Partial<typeof DEFAULT_PATH_FILTERS>): string[] =>
      keys({ ...DEFAULT_PATH_FILTERS, ...change });
    expect(on({ maxPayCut: 0.2 })).toEqual(['E', 'M', 'H>E', 'L', 'N']);
    expect(on({ maxPayCut: 0.3 })).toContain('C>E');
    expect(on({ samePayOrMore: true })).toEqual(['E', 'C>E', 'M', 'H>E']);
    expect(on({ noManagement: true })).not.toContain('M');
    expect(on({ fewerBigChanges: true })).toEqual(['E', 'C>E', 'M', 'L', 'N']);
    expect(on({ noHardRequirements: true })).not.toContain('H>E');
    expect(
      routePassesFilters(
        tree.r[0]!,
        { ...DEFAULT_PATH_FILTERS, samePayOrMore: true },
        tree.j,
        50_000
      )
    ).toBe(true);
  });

  it('previews what each choice would leave with the others as they are', () => {
    const previews = filterPreviewCounts(tree, { ...DEFAULT_PATH_FILTERS, noManagement: true });
    expect(previews).toEqual({
      maxPayCut: { any: 5, '0.1': 4, '0.2': 4, '0.3': 5, '0.4': 5 },
      samePayOrMore: 3,
      noManagement: 5,
      fewerBigChanges: 4,
      noHardRequirements: 4
    });
  });

  it('names each filter hiding a path and the steps behind it', () => {
    const filters = {
      maxPayCut: 0.1 as const,
      samePayOrMore: true,
      noManagement: true,
      fewerBigChanges: true,
      noHardRequirements: true
    };
    expect(chosenPathHiddenReasons(tree.r[1]!, filters, tree.j, 50_000)).toEqual([
      { filter: 'maxPayCut', socs: ['C'] }
    ]);
    expect(chosenPathHiddenReasons(tree.r[3]!, filters, tree.j, 50_000)).toEqual([
      { filter: 'fewerBigChanges', socs: ['H', 'E'] },
      { filter: 'noHardRequirements', socs: ['H'] }
    ]);
    expect(chosenPathHiddenReasons(tree.r[2]!, filters, tree.j, 50_000)).toEqual([
      { filter: 'noManagement', socs: ['M'] }
    ]);
    expect(chosenPathHiddenReasons(tree.r[4]!, filters, tree.j, 50_000)).toEqual([
      { filter: 'samePayOrMore', socs: ['L'] }
    ]);
    expect(chosenPathHiddenReasons(tree.r[0]!, DEFAULT_PATH_FILTERS, tree.j, 50_000)).toEqual([]);
    expect(
      chosenPathHiddenReasons({ s: ['C'], o: [0.5] }, { ...filters, maxPayCut: 0.1 }, tree.j, null)
    ).toEqual([{ filter: 'samePayOrMore', socs: ['C'] }]);
  });

  it('reads filters back from the browser safely and counts the ones on', () => {
    expect(parsePathFilters(null)).toEqual(DEFAULT_PATH_FILTERS);
    expect(parsePathFilters({ maxPayCut: 0.25, noManagement: 'yes', samePayOrMore: true })).toEqual(
      { ...DEFAULT_PATH_FILTERS, samePayOrMore: true }
    );
    expect(parsePathFilters({ maxPayCut: 0.3, noHardRequirements: true })).toMatchObject({
      maxPayCut: 0.3,
      noHardRequirements: true
    });
    expect(activePathFilterCount(DEFAULT_PATH_FILTERS)).toBe(0);
    expect(
      activePathFilterCount({ ...DEFAULT_PATH_FILTERS, maxPayCut: 0.2, noManagement: true })
    ).toBe(2);
  });
});
