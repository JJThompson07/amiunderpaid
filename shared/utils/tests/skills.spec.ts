import { describe, expect, it } from 'vitest';
import {
  CLOSE_OVERLAP,
  DEFAULT_MEDIAN_CORE_SKILLS,
  escoSkillDocId,
  essentialCountOf,
  extractEscoSkillId,
  isUsUmbrellaSoc,
  JOB_LINKS_MAX,
  JOB_SKILLS_NEIGHBOUR_MAX,
  medianCoreSkillCountOf,
  neighbourSkillsFor,
  overlap,
  skillImportanceOf,
  skillWeightMap,
  SOC_SKILLS_COLLECTIONS,
  socConnectionsFor,
  socSkillsCollectionFor,
  socSkillsDocId,
  socSkillsSummaryDocId,
  transferFactor,
  transferFactorBetween,
  usLinkExcluded
} from '../skills';
import type { SocSkillEntry } from '../skills';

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
