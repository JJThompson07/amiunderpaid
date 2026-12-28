import { describe, expect, it } from 'vitest';
import type { EscoOccupation, EscoRelation } from '../map';
import {
  buildCrosswalkSocProfiles,
  buildUsGroupProfiles,
  DONOR_SHARE,
  onetToSoc2018Map,
  parseOnetCrosswalkCsv,
  widerPrefixes
} from '../onet';
import type { CrosswalkLink, UsSkillsProfile } from '../onet';

const occ = (id: string): string => `http://data.europa.eu/esco/occupation/${id}`;
const skill = (id: string): string => `http://data.europa.eu/esco/skill/${id}`;

const occupation = (id: string): EscoOccupation => ({
  uri: occ(id),
  label: `${id} label`,
  labels: [`${id} label`],
  isco: '2512'
});

const relation = (occupationId: string, skillId: string, essential: boolean): EscoRelation => ({
  occupationUri: occ(occupationId),
  skillUri: skill(skillId),
  essential
});

describe('parseOnetCrosswalkCsv', () => {
  const header =
    'O*NET Id,O*NET Title,O*NET Description,ESCO or ISCO URI,ESCO or ISCO Title,ESCO or ISCO Description,Type of Match';

  it('skips the metadata block and reads each link', () => {
    const text = [
      'Mapping project name,ESCO-O*NET Crosswalk,,,,,',
      'Classification 2 Version,v1.1.0,,,,,',
      ',,,,,,',
      header,
      `15-1252.00,Software Developers,"Research, design, and develop",${occ('a')},software developer,"multi\nline",broadMatch`,
      ',,,,,,'
    ].join('\n');
    expect(parseOnetCrosswalkCsv(text)).toEqual([
      { onetId: '15-1252.00', escoUri: occ('a'), tier: 'broadMatch' }
    ]);
  });

  it('refuses a file with no header row or a missing column', () => {
    expect(() => parseOnetCrosswalkCsv('a,b\n1,2')).toThrow('no "O*NET Id" header row');
    expect(() => parseOnetCrosswalkCsv('O*NET Id,O*NET Title\n1,2')).toThrow(
      'no "ESCO or ISCO URI" column'
    );
  });
});

describe('onetToSoc2018Map', () => {
  it('maps O*NET-SOC 2019 codes to 2018 SOC codes, skipping title and header rows', () => {
    const rows = [
      ['O*NET-SOC 2019 Occupation Listings'],
      [],
      ['O*NET-SOC 2019 Code', 'O*NET-SOC 2019 Title', '2018 SOC Code', '2018 SOC Title'],
      ['15-1252.00', 'Software Developers', '15-1252', 'Software Developers'],
      ['29-1229.01', 'Allergists', ' 29-1229 ', 'Physicians, All Other']
    ];
    expect(onetToSoc2018Map(rows)).toEqual(
      new Map([
        ['15-1252.00', '15-1252'],
        ['29-1229.01', '29-1229']
      ])
    );
  });
});

describe('buildCrosswalkSocProfiles', () => {
  const occupations = ['a', 'b', 'c', 'd'].map(occupation);
  const relations = [
    relation('a', 'code', true),
    relation('a', 'test', false),
    relation('b', 'code', true),
    relation('c', 'draw', true),
    relation('d', 'sell', true)
  ];
  const onetToSoc = new Map([
    ['15-1252.00', '15-1252'],
    ['15-1252.01', '15-1252'],
    ['27-1024.00', '27-1024'],
    ['41-2031.00', '41-2031']
  ]);
  const link = (onetId: string, id: string, tier: string): CrosswalkLink => ({
    onetId,
    escoUri: occ(id),
    tier
  });

  it('uses the close tier when there is one, counting each occupation once and equally', () => {
    const { profiles, counts } = buildCrosswalkSocProfiles(
      [
        link('15-1252.00', 'a', 'closeMatch'),
        // a second O*NET code of the same 2018 SOC code: combined, `a` counted once
        link('15-1252.01', 'a', 'exactMatch'),
        link('15-1252.01', 'b', 'narrowMatch'),
        // ignored: 15-1252 has close matches
        link('15-1252.00', 'c', 'broadMatch')
      ],
      onetToSoc,
      occupations,
      relations
    );
    const developers = profiles.get('15-1252')!;
    expect(developers).toMatchObject({
      method: 'crosswalk-close',
      // the tier recorded last for `a` wins; both are close
      matchTiers: ['exactMatch', 'narrowMatch'],
      occupations: ['a label', 'b label'],
      matchedShare: 1
    });
    expect(developers.skills).toEqual(
      new Map([
        [skill('code'), 1],
        [skill('test'), 0.25]
      ])
    );
    expect(developers.essential).toEqual(
      new Map([
        [skill('code'), 1],
        [skill('test'), 0]
      ])
    );
    expect(counts).toMatchObject({ close: 1, broad: 0 });
  });

  it('falls back to broad matches, and skips exactISCO links and occupations ESCO no longer has', () => {
    const { profiles, counts } = buildCrosswalkSocProfiles(
      [
        link('27-1024.00', 'c', 'broadMatch'),
        {
          onetId: '27-1024.00',
          escoUri: 'http://data.europa.eu/esco/isco/C2166',
          tier: 'exactISCO'
        },
        // the only close link is to a retired occupation, so the job drops to its broad tier
        link('27-1024.00', 'gone', 'closeMatch'),
        link('41-2031.00', 'gone', 'exactMatch')
      ],
      onetToSoc,
      occupations,
      relations
    );
    expect(profiles.get('27-1024')).toMatchObject({
      method: 'crosswalk-broad',
      matchTiers: ['broadMatch'],
      occupations: ['c label']
    });
    expect(profiles.has('41-2031')).toBe(false);
    expect(counts).toEqual({
      links: 4,
      skippedExactIsco: 1,
      skippedMissingUris: 2,
      close: 0,
      broad: 1
    });
  });

  it('refuses an unknown match type or an O*NET code with no 2018 SOC code', () => {
    expect(() =>
      buildCrosswalkSocProfiles(
        [link('15-1252.00', 'a', 'relatedMatch')],
        onetToSoc,
        occupations,
        relations
      )
    ).toThrow('Unknown crosswalk match type "relatedMatch"');
    expect(() =>
      buildCrosswalkSocProfiles(
        [link('99-9999.00', 'a', 'closeMatch')],
        onetToSoc,
        occupations,
        relations
      )
    ).toThrow('O*NET code 99-9999.00 has no 2018 SOC code');
  });
});

describe('widerPrefixes', () => {
  it.each([
    ['15-1252', ['15-125', '15-1', '15-']],
    ['19-1099', ['19-109', '19-1', '19-']],
    ['15-1250', ['15-125', '15-1', '15-']],
    ['15-1200', ['15-1', '15-']],
    // a minor group shaped XX-X000 takes all its jobs, 29-1011 to 29-1299 (agy review run 1)
    ['29-1000', ['29-1', '29-']],
    ['29-1141', ['29-114', '29-1', '29-']],
    ['11-1000', ['11-1', '11-']],
    ['11-0000', ['11-']],
    ['00-0000', []]
  ])('%s looks in %j', (soc, prefixes) => {
    expect(widerPrefixes(soc)).toEqual(prefixes);
  });
});

describe('buildUsGroupProfiles', () => {
  const linked = (soc: string, skills: [string, number, number][]): UsSkillsProfile => ({
    soc,
    method: 'crosswalk-close',
    matchTiers: ['closeMatch'],
    occupations: [`${soc} occupation`],
    skills: new Map(skills.map(([id, weight]) => [skill(id), weight])),
    essential: new Map(skills.map(([id, , share]) => [skill(id), share])),
    matchedShare: 1
  });
  const linkedProfiles = new Map([
    [
      '19-1011',
      linked('19-1011', [
        ['research', 1, 1],
        ['animals', 1, 1]
      ])
    ],
    [
      '19-1012',
      linked('19-1012', [
        ['research', 1, 1],
        ['plants', 0.5, 0]
      ])
    ],
    [
      '19-1013',
      linked('19-1013', [
        ['research', 0.5, 0],
        ['soil', 1, 1]
      ])
    ],
    ['19-2011', linked('19-2011', [['stars', 1, 1]])]
  ]);

  it('keeps a linked job’s own profile', () => {
    const profiles = buildUsGroupProfiles([{ soc: '19-1011' }], linkedProfiles);
    expect(profiles.get('19-1011')).toBe(linkedProfiles.get('19-1011'));
  });

  it('borrows only the skills at least half the wider group’s jobs list, averaged over all of them', () => {
    expect(DONOR_SHARE).toBe(0.5);
    // 19-1099 has no link: its broad group 19-109 has no linked jobs, its minor group 19-1 has three
    const profile = buildUsGroupProfiles([{ soc: '19-1099' }], linkedProfiles).get('19-1099')!;
    expect(profile).toMatchObject({
      method: 'group-fallback',
      occupations: ['19-1011', '19-1012', '19-1013'],
      matchedShare: 1
    });
    // research is listed by all three; animals, plants and soil by one each, so they're left out
    expect([...profile.skills.keys()]).toEqual([skill('research')]);
    expect(profile.skills.get(skill('research'))).toBeCloseTo(2.5 / 3);
    expect(profile.essential.get(skill('research'))).toBeCloseTo(2 / 3);
  });

  it('widens to the major group, and gives all occupations nothing', () => {
    const profiles = buildUsGroupProfiles(
      [{ soc: '19-0000' }, { soc: '19-2000' }, { soc: '00-0000' }],
      linkedProfiles
    );
    expect(profiles.get('19-0000')!.occupations).toEqual([
      '19-1011',
      '19-1012',
      '19-1013',
      '19-2011'
    ]);
    // a minor group borrows from its own jobs first
    expect(profiles.get('19-2000')!.occupations).toEqual(['19-2011']);
    expect(profiles.get('00-0000')).toMatchObject({
      method: 'group-fallback',
      occupations: [],
      skills: new Map(),
      matchedShare: 0
    });
  });
});
