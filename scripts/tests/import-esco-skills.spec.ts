import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import type { Firestore } from 'firebase-admin/firestore';
import type {
  EscoOccupation,
  IndexEntry,
  SocProfile,
  TitleGroupProfile,
  Unit
} from '../career-map/map';
import type { EscoSkillRecord } from '../career-map/sources';
import type { UsSkillsProfile } from '../career-map/onet';
import type { SocSkillsDoc } from '../../shared/utils/skills';
import {
  BATCH_BYTES,
  BATCH_LIMIT,
  batchDocs,
  buildFamiliesView,
  buildImportPayload,
  buildUsImportPayload,
  changedFreePathsLines,
  dryRunNote,
  emulatorProblem,
  fetchRprSnapshots,
  joinCounts,
  joinUnits,
  labelReport,
  linkSummaryLines,
  nationalPayFromDocs,
  parseImportFlags,
  parseSalaryBenchmarksNdjson,
  parseSeedDocs,
  parseUsJobGroupsNdjson,
  pathSummaryLines,
  productionProblem,
  renderSummary,
  renderUsSummary,
  socTitleGroupsOf,
  storedFreePaths,
  titleGroupsOfUnits,
  titleSummaryLines,
  TREE_FILTERS,
  treeSummaryLines,
  ukRequirementLines,
  UNIT_COUNT,
  usRequirementLines,
  usTitleGroupsOf,
  withoutLabels,
  writeDocs
} from '../import-esco-skills';
import type { BenchmarkRow } from '../import-esco-skills';

const uri = (id: string): string => `http://data.europa.eu/esco/skill/${id}`;

const skill = (id: string, label = id): EscoSkillRecord => ({
  conceptUri: uri(id),
  skillId: id,
  preferredLabel: label,
  altLabels: [],
  skillType: 'skill/competence',
  reuseLevel: 'sector-specific',
  description: '',
  modifiedDate: ''
});

/** 412 units: 2134 and 5443 are real, the rest fill the count. */
const UNITS: Unit[] = [
  { soc: '2134', title: 'Programmers', major: 2 },
  { soc: '5443', title: 'Florists', major: 5 },
  ...Array.from({ length: UNIT_COUNT - 2 }, (_, i) => ({
    soc: String(6000 + i),
    title: `Unit ${String(i)}`,
    major: 6
  }))
];

const profile = (
  soc: string,
  skills: [string, number, number][],
  method: SocProfile['method'] = 'title'
): SocProfile => ({
  soc,
  iscoShares: [],
  matchedShare: 1,
  occupations: skills.length ? ['software developer'] : [],
  skills: new Map(skills.map(([id, weight]) => [uri(id), weight])),
  essential: new Map(skills.map(([id, , share]) => [uri(id), share])),
  method,
  signature: soc
});

const profilesFor = (overrides: SocProfile[] = []): Map<string, SocProfile> => {
  const profiles = new Map(
    UNITS.map((unit) => [unit.soc, profile(unit.soc, [['code', 1, 1]], 'isco-fallback')])
  );
  profiles.set(
    '2134',
    profile('2134', [
      ['code', 1, 1],
      // one occupation listing it as optional: weight 0.5, never essential
      ['test', 0.5, 0],
      ['html', 0.5, 0.5],
      ['tiny', 0.0000149, 0],
      // six optional listings at a sixth each: 0.49999999999999994, stored as 0.5
      ['float', [1, 2, 3, 4, 5, 6].reduce((sum) => sum + 0.5 / 6, 0), 0]
    ])
  );
  profiles.set('5443', profile('5443', [], 'isco-fallback'));
  overrides.forEach((entry) => profiles.set(entry.soc, entry));
  return profiles;
};

const SKILLS = ['code', 'test', 'html', 'tiny', 'float'].map((id) => skill(id));
const NOW = '2026-12-18T12:00:00.000Z';

describe('parseImportFlags', () => {
  it('is a dry run unless told to execute against one target', () => {
    expect(parseImportFlags([])).toEqual({
      execute: false,
      target: null,
      country: 'uk',
      fetchRpr: false
    });
    expect(parseImportFlags(['--emulator'])).toEqual({
      execute: false,
      target: 'emulator',
      country: 'uk',
      fetchRpr: false
    });
    expect(parseImportFlags(['--production', '--execute'])).toEqual({
      execute: true,
      target: 'production',
      country: 'uk',
      fetchRpr: false
    });
  });

  it('imports the US job groups with --usa', () => {
    expect(parseImportFlags(['--usa'])).toEqual({
      execute: false,
      target: null,
      country: 'usa',
      fetchRpr: false
    });
    expect(parseImportFlags(['--usa', '--production', '--execute'])).toMatchObject({
      target: 'production',
      country: 'usa'
    });
  });

  it('ignores the bare -- that pnpm passes through from `pnpm import:esco -- …`', () => {
    expect(parseImportFlags(['--', '--emulator', '--execute'])).toEqual({
      execute: true,
      target: 'emulator',
      country: 'uk',
      fetchRpr: false
    });
    expect(() => parseImportFlags(['--', '--bogus'])).toThrow('Unknown argument: --bogus');
  });

  it('runs --fetch-rpr on its own', () => {
    expect(parseImportFlags(['--', '--fetch-rpr'])).toMatchObject({
      fetchRpr: true,
      execute: false
    });
    expect(() => parseImportFlags(['--fetch-rpr', '--usa'])).toThrow(
      '--fetch-rpr runs on its own.'
    );
  });

  it('refuses an execute with no target, both targets, or anything unknown', () => {
    expect(() => parseImportFlags(['--execute'])).toThrow('--execute needs a target');
    expect(() => parseImportFlags(['--emulator', '--production'])).toThrow('not both');
    expect(() => parseImportFlags(['--force'])).toThrow('Unknown argument: --force');
  });
});

describe('dryRunNote', () => {
  it('asks for a target and --execute, or only --execute once a target is given', () => {
    expect(dryRunNote({ execute: false, target: null })).toBe(
      'Dry run: nothing written. Add --emulator or --production with --execute to write.'
    );
    // `pnpm import:esco:production` with no --execute (agy review run 3)
    expect(dryRunNote({ execute: false, target: 'production' })).toBe(
      'Dry run: nothing written. Add --execute to write to production.'
    );
    expect(dryRunNote({ execute: false, target: 'emulator' })).toBe(
      'Dry run: nothing written. Add --execute to write to the emulator.'
    );
  });
});

describe('write targets', () => {
  it('writes to an emulator only under a demo- project', () => {
    expect(emulatorProblem({})).toMatch('FIRESTORE_EMULATOR_HOST is not set');
    expect(
      emulatorProblem({ FIRESTORE_EMULATOR_HOST: '127.0.0.1:8080', GCLOUD_PROJECT: 'amiunderpaid' })
    ).toMatch("isn't a demo- project");
    expect(emulatorProblem({ FIRESTORE_EMULATOR_HOST: '127.0.0.1:8080' })).toMatch(
      "isn't a demo- project"
    );
    expect(
      emulatorProblem({
        FIRESTORE_EMULATOR_HOST: '127.0.0.1:8080',
        GCLOUD_PROJECT: 'demo-amiunderpaid'
      })
    ).toBeNull();
    expect(
      emulatorProblem({
        FIRESTORE_EMULATOR_HOST: '127.0.0.1:8080',
        FIREBASE_PROJECT_ID: 'demo-amiunderpaid'
      })
    ).toBeNull();
  });

  it('writes to production only with a service account and no emulator host', () => {
    expect(
      productionProblem({ FIRESTORE_EMULATOR_HOST: 'x', FIREBASE_SERVICE_ACCOUNT_BASE64: 'e30=' })
    ).toMatch('FIRESTORE_EMULATOR_HOST is set');
    expect(productionProblem({})).toMatch('FIREBASE_SERVICE_ACCOUNT_BASE64 is missing');
    expect(productionProblem({ FIREBASE_SERVICE_ACCOUNT_BASE64: 'e30=' })).toBeNull();
  });
});

describe('buildImportPayload', () => {
  const payload = buildImportPayload({ units: UNITS, skills: SKILLS }, profilesFor(), NOW);
  const programmers = payload.socSkills.find((doc) => doc.id === 'uk-2134-esco-v1.2.1')!.data;

  it('builds versioned docs for every skill and unit', () => {
    expect(payload.escoSkills).toHaveLength(5);
    expect(payload.escoSkills[0]).toEqual({
      id: 'esco-v1.2.1-code',
      data: {
        escoVersion: 'v1.2.1',
        skillId: 'code',
        conceptUri: uri('code'),
        preferredLabel: 'code',
        altLabels: [],
        skillType: 'skill/competence',
        reuseLevel: 'sector-specific',
        description: '',
        importedAt: NOW
      }
    });
    expect(payload.socSkills).toHaveLength(UNIT_COUNT);
    expect(programmers).toMatchObject({
      country: 'uk',
      escoVersion: 'v1.2.1',
      soc: '2134',
      title: 'Programmers',
      major: 2,
      skillLevel: 4,
      method: 'title',
      matchedShare: 1,
      // counted from the stored weights, so the float-error 0.5 counts (agy review run 2)
      coreSkillCount: 4,
      occupations: ['software developer'],
      importedAt: NOW
    });
  });

  it('takes essential from ESCO’s flag, not the weight, and sorts by weight', () => {
    expect(programmers.skills).toEqual([
      { skillId: 'code', label: 'code', weight: 1, essentialShare: 1, importance: 'essential' },
      {
        skillId: 'float',
        label: 'float',
        weight: 0.5,
        essentialShare: 0,
        importance: 'desirable'
      },
      { skillId: 'html', label: 'html', weight: 0.5, essentialShare: 0.5, importance: 'essential' },
      { skillId: 'test', label: 'test', weight: 0.5, essentialShare: 0, importance: 'desirable' },
      // a long-tail weight survives the rounding
      {
        skillId: 'tiny',
        label: 'tiny',
        weight: 0.000015,
        essentialShare: 0,
        importance: 'desirable'
      }
    ]);
  });

  it('adds the scoring view: neighbour skills on every doc and the UK summary doc', () => {
    expect(programmers.neighbourSkills).toEqual([]);
    expect(payload.summary).toEqual({
      id: 'uk-summary-esco-v1.2.1',
      data: {
        country: 'uk',
        escoVersion: 'v1.2.1',
        // no unit has five essential skills here: the default target
        medianCoreSkillCount: 10,
        unitCount: UNIT_COUNT,
        essentialSkillsParts: 1,
        importedAt: NOW
      }
    });
    // every job's essential skills, once, in the part docs the summary counts (6d-2b)
    expect(payload.essentialSkillParts.map((part) => part.id)).toEqual([
      'uk-summary-esco-v1.2.1-skills-0'
    ]);
    expect(Object.keys(payload.essentialSkillParts[0]!.data.jobs)).toHaveLength(UNIT_COUNT);
    expect(payload.essentialSkillParts[0]!.data.jobs['2134']).toEqual(
      programmers.skills
        .filter((skill) => skill.importance === 'essential')
        .map((skill) => ({ id: skill.skillId, l: skill.label }))
    );
    // the filler units all share `code`, so each is the others' close neighbour, and 2134's
    // other skills reach them
    const filler = payload.socSkills.find((doc) => doc.data.soc === '6000')!.data;
    expect(filler.neighbourSkills?.map((entry) => entry.skillId)).toEqual([
      'float',
      'html',
      'test',
      'tiny'
    ]);
  });

  it('imports a unit with no ESCO occupations with an empty list', () => {
    const florists = payload.socSkills.find((doc) => doc.data.soc === '5443')!.data;
    expect(florists).toMatchObject({ method: 'isco-fallback', skills: [], coreSkillCount: 0 });
  });

  it('counts joins, units with skills and units with five essential skills', () => {
    expect(joinCounts(payload.socSkills.map((doc) => doc.data))).toEqual({
      titleJoined: 1,
      iscoFallback: UNIT_COUNT - 1,
      withSkills: UNIT_COUNT - 1,
      withFiveEssential: 0
    });
  });

  it('refuses a payload that breaks an invariant, before anything is written', () => {
    const build =
      (overrides: SocProfile[], units = UNITS, skills = SKILLS): (() => unknown) =>
      () =>
        buildImportPayload({ units, skills }, profilesFor(overrides), NOW);
    expect(build([], UNITS.slice(1))).toThrow('Expected 412 distinct SOC units');
    expect(build([], [...UNITS.slice(1), UNITS[1]!])).toThrow('Expected 412 distinct SOC units');
    expect(() => buildImportPayload({ units: UNITS, skills: SKILLS }, new Map(), NOW)).toThrow(
      'No skills profile for SOC 2134'
    );
    expect(build([profile('2134', [['code', 1, 1]], 'isco')])).toThrow('plain ISCO join');
    expect(build([profile('2134', [['nope', 1, 1]])])).toThrow("skills file doesn't have");
    expect(build([profile('2134', [['code', 1.5, 1]])])).toThrow('outside (0, 1]');
    expect(build([profile('2134', [['code', 0, 0]])])).toThrow('outside (0, 1]');
    expect(build([profile('2134', [['code', 0.5, 0.9]])])).toThrow('outside [0, weight]');
    const many = Array.from({ length: 9000 }, (_, i) => skill(`s${String(i)}`, 'x'.repeat(80)));
    expect(
      build(
        [
          profile(
            '2134',
            many.map((entry) => [entry.skillId, 0.5, 0] as [string, number, number])
          )
        ],
        UNITS,
        [...SKILLS, ...many]
      )
    ).toThrow('over the limit');
  });
});

describe('joinUnits', () => {
  // unit vectors: the title is close to the label it should match and far from the generic one
  const vectors = new Map<string, Float32Array>([
    ['hearse driver', Float32Array.from([1, 0])],
    ['driver', Float32Array.from([0, 1])]
  ]);
  const occupations: EscoOccupation[] = [
    { uri: 'o1', label: 'hearse driver', labels: ['hearse driver', 'driver'], isco: '8322' }
  ];
  const entries: IndexEntry[] = [{ soc: '8214', isco: '8322', title: 'Driver' }];
  const sources = {
    units: [{ soc: '8214', title: 'Delivery drivers', major: 8 }],
    index: {
      rows: 1,
      subUnits: 0,
      entries,
      iscoCounts: new Map([['8214', new Map([['8322', 1]])]])
    },
    relations: [{ occupationUri: 'o1', skillUri: uri('hearse'), essential: true }]
  };

  it('joins a title by meaning, and falls back to ISCO once the generic label is ignored', () => {
    expect(joinUnits(sources, occupations, vectors).get('8214')!.method).toBe('title');
    const ignored = withoutLabels(occupations, new Set(['driver']));
    expect(ignored[0]!.labels).toEqual(['hearse driver']);
    expect(joinUnits(sources, ignored, vectors).get('8214')!.method).toBe('isco-fallback');
  });
});

describe('labelReport', () => {
  const hearse: EscoOccupation = {
    uri: 'o1',
    label: 'hearse driver',
    labels: ['hearse driver', 'driver'],
    isco: '8322'
  };
  const mover: EscoOccupation = { uri: 'o2', label: 'mover', labels: ['mover'], isco: '9333' };
  const entries: IndexEntry[] = [
    { soc: '8214', isco: '8322', title: 'Driver' },
    { soc: '8214', isco: '8322', title: 'Driver' },
    { soc: '8213', isco: '8322', title: 'Hearse driver' },
    { soc: '9253', isco: '9333', title: '' }
  ];
  const filtered = withoutLabels([hearse], new Set(['driver']))[0]!;

  it('lists, per ignored label, the occupations it’s taken from and the titles it decided', () => {
    const before = (): { occupations: EscoOccupation[]; rejected: boolean } => ({
      occupations: [hearse],
      rejected: false
    });
    const after = (entry: IndexEntry): { occupations: EscoOccupation[]; rejected: boolean } => ({
      occupations: entry.title === 'Driver' ? [] : [filtered],
      rejected: false
    });
    expect(
      labelReport(entries, [hearse, mover], new Set(['mover', 'driver']), before, after)
    ).toEqual([
      {
        label: 'driver',
        occupations: ['hearse driver'],
        titles: [{ soc: '8214', title: 'Driver', before: ['hearse driver'], after: [] }]
      },
      { label: 'mover', occupations: ['mover'], titles: [] }
    ]);
  });
});

describe('writeDocs', () => {
  it('writes in batches of 500', async () => {
    const commits: number[] = [];
    let pending = 0;
    const db = {
      batch: () => ({
        set: vi.fn(() => {
          pending += 1;
        }),
        commit: vi.fn(async () => {
          commits.push(pending);
          pending = 0;
        })
      }),
      collection: (name: string): { doc: (id: string) => string } => ({
        doc: (id: string): string => `${name}/${id}`
      })
    } as unknown as Firestore;
    const docs = Array.from({ length: BATCH_LIMIT + 3 }, (_, i) => ({ id: String(i), data: {} }));
    const log = vi.fn();
    await expect(writeDocs(db, 'esco_skills', docs, log)).resolves.toBe(503);
    expect(commits).toEqual([500, 3]);
    expect(log).toHaveBeenLastCalledWith('esco_skills: 503 of 503');
  });
});

describe('batchDocs', () => {
  const sized = (id: string, bytes: number): { id: string; data: object } => ({
    id,
    // JSON.stringify adds 10 bytes: {"pad":""}
    data: { pad: 'x'.repeat(bytes - 10) }
  });

  it('starts a new batch before one would pass BATCH_BYTES', () => {
    // the first production import: 412 unit docs, about 11 MB, refused as "Transaction too big"
    const third = Math.floor(BATCH_BYTES / 3);
    const batches = batchDocs([
      sized('a', third),
      sized('b', third),
      sized('c', third),
      sized('d', third)
    ]);
    expect(batches.map((batch) => batch.map((doc) => doc.id))).toEqual([['a', 'b', 'c'], ['d']]);
    expect(batchDocs([sized('a', BATCH_BYTES), sized('b', 1 + 10)]).length).toBe(2);
  });

  it('keeps docs that exactly fill BATCH_BYTES in one batch', () => {
    const half = BATCH_BYTES / 2;
    expect(batchDocs([sized('a', half), sized('b', half)]).map((b) => b.length)).toEqual([2]);
  });

  it('still caps a batch at BATCH_LIMIT docs and returns none for no docs', () => {
    const docs = Array.from({ length: BATCH_LIMIT * 2 + 1 }, (_, i) => sized(String(i), 20));
    expect(batchDocs(docs).map((batch) => batch.length)).toEqual([BATCH_LIMIT, BATCH_LIMIT, 1]);
    expect(batchDocs([])).toEqual([]);
  });

  it('keeps a single doc over BATCH_BYTES in a batch of its own', () => {
    expect(
      batchDocs([sized('a', 10), sized('big', BATCH_BYTES + 1), sized('c', 10)]).map(
        (b) => b.length
      )
    ).toEqual([1, 1, 1]);
  });
});

describe('renderSummary', () => {
  // builds a whole import and its filter report: under 1s alone, but past the default 5s under
  // coverage beside lint and the build (pnpm test:verify)
  it(
    'reports counts with and without the ignore list, samples and the label report',
    { timeout: 30_000 },
    () => {
      const payload = buildImportPayload({ units: UNITS, skills: SKILLS }, profilesFor(), NOW);
      const text = renderSummary(
        payload,
        { titleJoined: 2, iscoFallback: 410, withSkills: 411, withFiveEssential: 1 },
        [
          {
            label: 'driver',
            occupations: ['hearse driver'],
            titles: [{ soc: '8214', title: 'Driver', before: ['hearse driver'], after: [] }]
          }
        ]
      );
      expect(text).toContain('ESCO v1.2.1: 5 skills, 412 SOC units');
      expect(text).toContain('titleJoined           1   (without the ignore list: 2)');
      expect(text).toContain('units with no skills: 5443');
      expect(text).toContain('2134 Programmers [title]');
      expect(text).toContain('2 essential, 3 desirable');
      expect(text).toContain('8214 "Driver": hearse driver → no match');
      expect(text).toMatch(
        /essential skills: \d+ entries, \d+ bytes of JSON in 1 parts, largest part \d+ bytes, 1 batches/
      );
    }
  );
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
    visit(resolve(__dirname, '../import-esco-skills.ts'));
    expect(seen.size).toBeGreaterThan(5);
    expect(seen).toContain(resolve(__dirname, '../career-map/onet.ts'));
    expect(seen).toContain(resolve(__dirname, '../career-map/hardRequirements.ts'));
    expect(aliased).toEqual([]);
  });
});

const usProfile = (
  soc: string,
  method: UsSkillsProfile['method'],
  skills: [string, number, number][]
): UsSkillsProfile => ({
  soc,
  method,
  ...(method === 'group-fallback' ? {} : { matchTiers: ['closeMatch'] }),
  occupations: method === 'group-fallback' ? ['15-1252'] : ['software developer'],
  skills: new Map(skills.map(([id, weight]) => [uri(id), weight])),
  essential: new Map(skills.map(([id, , share]) => [uri(id), share])),
  matchedShare: skills.length ? 1 : 0
});

describe('US job groups', () => {
  const groups = [
    { soc: '15-1252', title: 'Software Developers' },
    { soc: '15-1250', title: 'Software and Web Developers' },
    { soc: '00-0000', title: 'All Occupations' }
  ];
  const profiles = new Map([
    [
      '15-1252',
      usProfile('15-1252', 'crosswalk-close', [
        ['code', 1, 1],
        ['test', 0.5, 0]
      ])
    ],
    [
      '15-1250',
      usProfile('15-1250', 'group-fallback', [
        ['code', 1, 1],
        ['html', 0.5, 0]
      ])
    ],
    ['00-0000', usProfile('00-0000', 'group-fallback', [])]
  ]);

  it('reads the seed file’s one doc per line', () => {
    expect(
      parseUsJobGroupsNdjson(
        '{"id":"15-1252","data":{"group_name":" Software Developers "}}\n\n{"id":"00-0000","data":{}}\n'
      )
    ).toEqual([
      { soc: '15-1252', title: 'Software Developers' },
      { soc: '00-0000', title: '' }
    ]);
  });

  it('builds a doc for every group, with the US summary and no ESCO skill docs', () => {
    const view = buildUsImportPayload(groups, SKILLS, profiles, NOW);
    expect(view).not.toHaveProperty('escoSkills');
    expect(view.socSkills.map((doc) => doc.id)).toEqual([
      'usa-15-1252-esco-v1.2.1',
      'usa-15-1250-esco-v1.2.1',
      'usa-00-0000-esco-v1.2.1'
    ]);
    expect(view.socSkills[0]!.data).toMatchObject({
      country: 'usa',
      soc: '15-1252',
      title: 'Software Developers',
      major: 15,
      skillLevel: 0,
      method: 'crosswalk-close',
      matchTiers: ['closeMatch'],
      coreSkillCount: 2,
      // 15-1250 shares `code`: one of two skills each way, so 1 / 3 overlap, a close neighbour
      neighbourSkills: [{ skillId: 'html', label: 'html', weight: 0.5 }]
    });
    expect(view.socSkills[1]!.data).not.toHaveProperty('matchTiers');
    expect(view.socSkills[2]!.data).toMatchObject({
      method: 'group-fallback',
      skills: [],
      matchedShare: 0,
      neighbourSkills: []
    });
    expect(view.summary).toEqual({
      id: 'usa-summary-esco-v1.2.1',
      data: {
        country: 'usa',
        escoVersion: 'v1.2.1',
        medianCoreSkillCount: 10,
        unitCount: 3,
        essentialSkillsParts: 1,
        importedAt: NOW
      }
    });
    expect(view.essentialSkillParts[0]!.data).toMatchObject({ country: 'usa', part: 0 });
    expect(Object.keys(view.essentialSkillParts[0]!.data.jobs).sort()).toEqual([
      '00-0000',
      '15-1250',
      '15-1252'
    ]);
  });

  it('refuses a group with no profile, or the same group twice', () => {
    expect(() => buildUsImportPayload(groups, SKILLS, new Map(), NOW)).toThrow(
      'No skills profile for US job group 15-1252'
    );
    expect(() => buildUsImportPayload([...groups, groups[0]!], SKILLS, profiles, NOW)).toThrow(
      'Expected distinct US job groups'
    );
  });

  it('reports crosswalk counts, methods, size and samples', () => {
    const text = renderUsSummary(buildUsImportPayload(groups, SKILLS, profiles, NOW), {
      links: 4253,
      skippedExactIsco: 43,
      skippedMissingUris: 3,
      close: 711,
      broad: 99
    });
    expect(text).toContain('4253 links (43 exactISCO and 3 not in ESCO v1.2.1 skipped)');
    expect(text).toContain('810 (711 close, 99 broad only)');
    expect(text).toContain('crosswalk-close      1');
    expect(text).toContain('group-fallback       2');
    expect(text).toContain('with no skills: 00-0000');
    expect(text).toContain('median core skills: 10');
    expect(text).toContain('15-1252 Software Developers [crosswalk-close]');
    expect(text).toContain('neighbour skills: 1');
  });
});

describe('national pay for the job links', () => {
  const row = (country: string, code: string, year: number, salary: number): BenchmarkRow => ({
    country,

    id_code: code,
    year,
    salary
  });

  it('reads the seed file’s one record per line, for one country', () => {
    const text = [
      JSON.stringify({ id: 'a', data: row('UK', '2134', 2025, 50000) }),
      '',
      JSON.stringify({ id: 'b', data: row('USA', '15-1252', 2025, 130000) })
    ].join('\n');
    expect(parseSalaryBenchmarksNdjson(text, 'uk')).toEqual([row('UK', '2134', 2025, 50000)]);
    expect(parseSalaryBenchmarksNdjson(text, 'usa')).toEqual([row('USA', '15-1252', 2025, 130000)]);
  });

  it('takes each job’s newest year, as the site does, and skips other countries and codes', () => {
    const pay = nationalPayFromDocs(
      [
        row('UK', '2134', 2024, 48000),
        row('UK', '2134', 2025, 50000),
        row('UK', '', 2025, 31600),
        row('USA', '2134', 2025, 1),
        row('UK', '15-1252', 2025, 1),
        // the newest year has no salary: no figure, not last year's
        row('UK', '2253', 2025, 0),
        row('UK', '2253', 2024, 90000)
      ],
      'uk'
    );
    expect([...pay]).toEqual([['2134', { nationalPay: 50000, payYear: 2025 }]]);
    expect([...nationalPayFromDocs([row('USA', '15-1252', 2025, 130000)], 'usa')]).toEqual([
      ['15-1252', { nationalPay: 130000, payYear: 2025 }]
    ]);
  });
});

describe('job links on the UK docs', () => {
  const pay = new Map([
    ['2134', { nationalPay: 50000, payYear: 2025 }],
    ['6000', { nationalPay: 40000, payYear: 2025 }]
  ]);
  const payload = buildImportPayload({ units: UNITS, skills: SKILLS }, profilesFor(), NOW, pay);
  const doc = (soc: string): SocSkillsDoc =>
    payload.socSkills.find((entry) => entry.data.soc === soc)!.data;

  it('stores national pay and its year, or null, on every doc', () => {
    expect(doc('2134')).toMatchObject({ nationalPay: 50000, payYear: 2025 });
    expect(doc('6001')).toMatchObject({ nationalPay: null, payYear: null });
    expect(doc('2134')).not.toHaveProperty('isUmbrella');
  });

  it('links each job to its 10 closest, with the target’s pay and the pay change', () => {
    const links = doc('2134').links!;
    expect(links).toHaveLength(10);
    // every filler shares `code` alone: overlap 1 / 2.5 (less 2134's tiny skill), ties by code
    expect(links[0]).toEqual({
      soc: '6000',
      title: 'Unit 0',
      overlap: 0.399998,
      nationalPay: 40000,
      payChange: -10000,
      payChangePct: -0.2,
      skillLevel: doc('6000').skillLevel
    });
    expect(links[1]).toMatchObject({ soc: '6001', nationalPay: null, payChange: null });
    expect(doc('5443').links).toEqual([]);
  });

  it('builds without pay too, leaving every figure null', () => {
    const bare = buildImportPayload({ units: UNITS, skills: SKILLS }, profilesFor(), NOW);
    const programmers = bare.socSkills.find((entry) => entry.data.soc === '2134')!.data;
    expect(programmers).toMatchObject({ nationalPay: null, payYear: null });
    expect(programmers.links![0]).toMatchObject({ nationalPay: null, payChange: null });
  });

  it('reports pay, links and the largest doc in the summary', () => {
    const text = renderSummary(
      payload,
      { titleJoined: 1, iscoFallback: 411, withSkills: 411, withFiveEssential: 0 },
      []
    );
    expect(text).toContain('national pay: 2 with a figure (years 2025), 410 without');
    expect(text).toContain('job links: median 10, 1 with none: 5443');
    expect(text).toContain('largest doc');
    expect(text).toContain('links: 6000 Unit 0 (0.40, pay -20%)');
  });
});

describe('job links on the US docs', () => {
  const both: [string, number, number][] = [
    ['code', 1, 1],
    ['test', 0.5, 0]
  ];
  const groups = [
    { soc: '15-1200', title: 'Computer Occupations' },
    { soc: '15-1250', title: 'Software and Web Developers' },
    { soc: '15-1252', title: 'Software Developers' },
    { soc: '15-1211', title: 'Computer Systems Analysts' },
    { soc: '00-0000', title: 'All Occupations' }
  ];
  const profiles = new Map(
    groups.map((group) => [
      group.soc,
      usProfile(group.soc, 'crosswalk-close', group.soc === '00-0000' ? [] : both)
    ])
  );
  const view = buildUsImportPayload(
    groups,
    SKILLS,
    profiles,
    NOW,
    new Map([
      ['15-1252', { nationalPay: 130000, payYear: 2025 }],
      ['15-1211', { nationalPay: 104000, payYear: 2025 }]
    ])
  );
  const doc = (soc: string): SocSkillsDoc =>
    view.socSkills.find((entry) => entry.data.soc === soc)!.data;
  const targets = (soc: string): string[] => doc(soc).links!.map((link) => link.soc);

  it('marks the umbrella groups and never links to one', () => {
    expect(groups.filter((group) => doc(group.soc).isUmbrella).map((group) => group.soc)).toEqual([
      '15-1200',
      '15-1250',
      '00-0000'
    ]);
    expect(doc('15-1252')).not.toHaveProperty('isUmbrella');
    expect(targets('15-1252')).toEqual(['15-1211']);
  });

  it('keeps a broad occupation off its own sub-jobs, while a wider group keeps them', () => {
    expect(targets('15-1250')).toEqual(['15-1211']);
    expect(targets('15-1200')).toEqual(['15-1211', '15-1252']);
    expect(doc('00-0000').links).toEqual([]);
  });

  it('carries US pay on the links, with level 0', () => {
    expect(doc('15-1252').links![0]).toMatchObject({
      soc: '15-1211',
      nationalPay: 104000,
      payChange: -26000,
      payChangePct: -0.2,
      skillLevel: 0
    });
  });

  it('stores each job its free paths, never through an umbrella group (openspec define-your-path)', () => {
    expect(doc('15-1252').paths).toEqual({
      free: [
        {
          steps: [
            {
              soc: '15-1211',
              title: 'Computer Systems Analyst',
              groupTitle: 'Computer Systems Analysts',
              overlap: doc('15-1252').links![0]!.overlap
            }
          ],
          score: expect.any(Number),
          label: expect.any(String),
          weakestOverlap: doc('15-1252').links![0]!.overlap,
          nationalGainPct: -0.2
        }
      ],
      moreRoutes: 0,
      moreEndJobs: 0,
      tree: {
        j: {
          '15-1211': expect.objectContaining({ t: 'Computer Systems Analyst', m: false, h: false })
        },
        r: [expect.objectContaining({ s: ['15-1211'] })]
      }
    });
    // an umbrella group with links of its own gets paths through jobs that aren't umbrellas
    const umbrellaSteps = doc('15-1250').paths!.free.flatMap((path) => path.steps);
    expect(umbrellaSteps.length).toBeGreaterThan(0);
    expect(umbrellaSteps.every((step) => !doc(step.soc).isUmbrella)).toBe(true);
    expect(doc('00-0000').paths).toEqual({ free: [], moreRoutes: 0, moreEndJobs: 0 });
  });

  it('reports the umbrella count in the US summary', () => {
    const text = renderUsSummary(view, {
      links: 1,
      skippedExactIsco: 0,
      skippedMissingUris: 0,
      close: 4,
      broad: 0
    });
    expect(text).toContain('umbrella groups (never a link target): 3');
    expect(text).toContain('national pay: 2 with a figure (years 2025), 3 without');
  });
});

describe('linkSummaryLines', () => {
  it('lists at most 12 jobs with no links, and says none when no job has pay', () => {
    const docs = Array.from({ length: 13 }, (_, index) => ({
      soc: String(7000 + index),
      links: []
    })) as unknown as Parameters<typeof linkSummaryLines>[0];
    const [payLine, linksLine] = linkSummaryLines(docs);
    expect(payLine).toContain('0 with a figure (years none), 13 without');
    expect(linksLine).toContain('13 with none: 7000');
    expect(linksLine).toContain('7011, …');
  });
});

describe('pathSummaryLines', () => {
  const path = (
    socs: string[],
    label: string,
    nationalGainPct: number | null
  ): Record<string, unknown> => ({
    steps: socs.map((soc) => ({ soc, title: `Job ${soc}`, groupTitle: soc, overlap: 0.3 })),
    score: 0.5,
    label,
    weakestOverlap: 0.3,
    nationalGainPct
  });
  const docs = [
    {
      soc: '2134',
      title: 'Programmers',
      paths: {
        free: [path(['2133', '1137'], 'strong', 0.64), path(['2137'], 'good', -0.05)],
        moreRoutes: 30,
        moreEndJobs: 12
      }
    },
    { soc: '2463', title: 'Clergy', paths: { free: [], moreRoutes: 0, moreEndJobs: 0 } },
    { soc: '9999', title: 'Old import' },
    {
      soc: '3415',
      title: 'Musicians',
      paths: { free: [path(['3413'], 'possible', null)], moreRoutes: 0, moreEndJobs: 0 }
    }
  ] as unknown as SocSkillsDoc[];

  it('counts routes and ratings and prints each sample job its free paths', () => {
    expect(pathSummaryLines(docs, ['2134', '2463', '3415', '0000'])).toEqual([
      '  paths: 2 jobs with paths, 2 without; routes median 1, max 32; 1 jobs with under 10',
      '  free paths: 3 (strong 1, good 1, possible 1)',
      '  paths for 2134 Programmers: 30 more, to 12 jobs',
      '    0.50 strong   Job 2133 (2133) → Job 1137 (1137), pay +64%',
      '    0.50 good     Job 2137 (2137), pay -5%',
      '  paths for 2463 Clergy: none',
      '  paths for 3415 Musicians: 0 more, to 0 jobs',
      '    0.50 possible Job 3413 (3413)'
    ]);
  });

  it('says so when no job has paths', () => {
    expect(pathSummaryLines([], [])[0]).toBe(
      '  paths: 0 jobs with paths, 0 without; routes median 0, max 0; 0 jobs with under 10'
    );
  });
});

describe('title groups on the UK docs (openspec other-roles)', () => {
  const group = (titles: string[], skills: [string, number, number][]): TitleGroupProfile => ({
    titles,
    occupations: skills.length ? ['software developer'] : [],
    skills: new Map(skills.map(([id, weight]) => [uri(id), weight])),
    essential: new Map(skills.map(([id, , share]) => [uri(id), share]))
  });
  const skillsByUri = new Map(SKILLS.map((record) => [record.conceptUri, record]));

  it('stores skill ids, essential from half the occupations up, sorted, unknown skills left out', () => {
    expect(
      socTitleGroupsOf(
        [
          group(
            ['Software developer'],
            [
              ['test', 0.5, 0],
              ['code', 1, 1],
              ['html', 0.75, 0.5],
              ['unknown', 1, 1]
            ]
          ),
          group(['Coder'], [])
        ],
        skillsByUri
      )
    ).toEqual([
      {
        titles: ['Software developer'],
        essentialSkillIds: ['code', 'html'],
        desirableSkillIds: ['test']
      },
      { titles: ['Coder'] }
    ]);
  });

  it("puts each unit's groups on its doc, an empty list for a unit with none", () => {
    const payload = buildImportPayload(
      { units: UNITS, skills: SKILLS },
      profilesFor(),
      NOW,
      undefined,
      new Map([['2134', [group(['Software developer'], [['code', 1, 1]])]]])
    );
    const docOf = (soc: string): SocSkillsDoc =>
      payload.socSkills.find((doc) => doc.data.soc === soc)!.data;
    expect(docOf('2134').titleGroups).toEqual([
      { titles: ['Software developer'], essentialSkillIds: ['code'], desirableSkillIds: [] }
    ]);
    expect(docOf('5443').titleGroups).toEqual([]);
  });

  it('leaves the field off without title groups', () => {
    const payload = buildImportPayload({ units: UNITS, skills: SKILLS }, profilesFor(), NOW);
    expect(payload.socSkills[0]!.data).not.toHaveProperty('titleGroups');
  });

  it('groups titles with the same matcher as the join', () => {
    const vectors = new Map<string, Float32Array>([
      ['hearse driver', Float32Array.from([1, 0])],
      ['driver', Float32Array.from([1, 0])]
    ]);
    const occupations: EscoOccupation[] = [
      { uri: 'o1', label: 'hearse driver', labels: ['hearse driver'], isco: '8322' }
    ];
    const groups = titleGroupsOfUnits(
      {
        units: [{ soc: '8214', title: 'Delivery drivers', major: 8 }],
        index: {
          rows: 1,
          subUnits: 0,
          entries: [{ soc: '8214', isco: '8322', title: 'Driver' }],
          iscoCounts: new Map()
        },
        relations: [{ occupationUri: 'o1', skillUri: uri('hearse'), essential: true }]
      },
      occupations,
      vectors
    );
    expect(groups.get('8214')!.map((entry) => [entry.titles, entry.occupations])).toEqual([
      [['Driver'], ['hearse driver']]
    ]);
  });

  it("reports the groups and each sample job's five roles", () => {
    const doc = (soc: string, extra: Partial<SocSkillsDoc>): SocSkillsDoc =>
      ({
        soc,
        title: `Job ${soc}`,
        skills: [
          { skillId: 'a', label: 'a', weight: 1, essentialShare: 1, importance: 'essential' }
        ],
        ...extra
      }) as SocSkillsDoc;
    const lines = titleSummaryLines(
      [
        doc('1', {
          links: [
            {
              soc: '2',
              title: 'Job 2',
              overlap: 0.4,
              nationalPay: null,
              payChange: null,
              payChangePct: null,
              skillLevel: 0
            },
            {
              soc: '9',
              title: 'Gone',
              overlap: 0.3,
              nationalPay: null,
              payChange: null,
              payChangePct: null,
              skillLevel: 0
            }
          ],
          titleGroups: [{ titles: ['Own role'], essentialSkillIds: ['a'] }]
        }),
        doc('2', {
          titleGroups: [
            { titles: ['Analyst', 'Data analyst'] },
            { titles: ['Coder'], essentialSkillIds: ['a'] }
          ]
        }),
        doc('3', {})
      ],
      ['1', '3', 'missing']
    );
    expect(lines).toEqual([
      "  title groups: 3 (4 titles) on 2 jobs; 1 take their job's skills",
      '  jobs with no titles: 1 (3)',
      '  roles for 1 Job 1: Analyst (2), Coder (2)',
      '  roles for 3 Job 3: none'
    ]);
  });

  it('lists no codes when many jobs have no titles', () => {
    const docs = Array.from(
      { length: 13 },
      (_, index) => ({ soc: String(index), skills: [] }) as unknown as SocSkillsDoc
    );
    expect(titleSummaryLines(docs, [])[1]).toBe('  jobs with no titles: 13');
  });
});

describe('title groups on the US docs (openspec other-roles)', () => {
  const groups = [
    { soc: '15-1252', title: 'Software Developers' },
    { soc: '15-1253', title: 'Software Testers' },
    { soc: '15-1250', title: 'Software and Web Developers' },
    { soc: '00-0000', title: 'All Occupations' }
  ];
  const developerUri = 'http://data.europa.eu/esco/occupation/dev';
  const testerUri = 'http://data.europa.eu/esco/occupation/tester';
  const occupations: EscoOccupation[] = [
    {
      uri: developerUri,
      label: 'software developer',
      labels: ['software developer'],
      isco: '2512'
    },
    { uri: testerUri, label: 'software tester', labels: ['software tester'], isco: '2519' }
  ];
  const linked = new Map<string, UsSkillsProfile>([
    [
      '15-1252',
      {
        ...usProfile('15-1252', 'crosswalk-close', [['code', 1, 1]]),
        occupationUris: [developerUri]
      }
    ],
    [
      '15-1253',
      { ...usProfile('15-1253', 'crosswalk-close', [['test', 1, 1]]), occupationUris: [testerUri] }
    ]
  ]);
  const relations = [
    { occupationUri: developerUri, skillUri: uri('code'), essential: true },
    { occupationUri: testerUri, skillUri: uri('test'), essential: true }
  ];
  // "coder" means the developer; "qa engineer" means the tester, but is listed under developers
  const vectors = new Map<string, Float32Array>([
    ['software developer', Float32Array.from([1, 0])],
    ['software tester', Float32Array.from([0, 1])],
    ['coder', Float32Array.from([1, 0])],
    ['qa engineer', Float32Array.from([0, 1])],
    ['test analyst', Float32Array.from([0, 1])]
  ]);
  const titleGroups = usTitleGroupsOf(
    groups,
    [
      { soc: '15-1252', title: 'Coder' },
      { soc: '15-1252', title: 'QA Engineer' },
      { soc: '15-1253', title: 'Test Analyst' }
    ],
    linked,
    { occupations, relations },
    vectors
  );

  it("matches a title only with its own group's occupations", () => {
    expect(titleGroups.get('15-1252')!.map((group) => [group.titles, group.occupations])).toEqual([
      [['Coder'], ['software developer']]
    ]);
    expect(titleGroups.get('15-1253')!.map((group) => [group.titles, group.occupations])).toEqual([
      [['Test Analyst'], ['software tester']]
    ]);
  });

  it('gives umbrella groups no titles', () => {
    expect(titleGroups.has('15-1250')).toBe(false);
    expect(titleGroups.has('00-0000')).toBe(false);
  });

  it('puts the groups on the US docs, an empty list for an umbrella, and reports them', () => {
    const profiles = new Map([
      ...linked,
      ['15-1250', usProfile('15-1250', 'group-fallback', [['code', 1, 1]])],
      ['00-0000', usProfile('00-0000', 'group-fallback', [])]
    ]);
    const view = buildUsImportPayload(groups, SKILLS, profiles, NOW, undefined, titleGroups);
    const docOf = (soc: string): SocSkillsDoc =>
      view.socSkills.find((doc) => doc.data.soc === soc)!.data;
    expect(docOf('15-1252').titleGroups).toEqual([
      { titles: ['Coder'], essentialSkillIds: ['code'], desirableSkillIds: [] }
    ]);
    expect(docOf('15-1250').titleGroups).toEqual([]);
    const counts = { links: 0, skippedExactIsco: 0, skippedMissingUris: 0, close: 2, broad: 0 };
    expect(renderUsSummary(view, counts)).toContain('title groups: 2 (2 titles) on 2 jobs');
    // no title lines before the titles are imported
    expect(
      renderUsSummary(buildUsImportPayload(groups, SKILLS, profiles, NOW), counts)
    ).not.toContain('title groups');
  });
});

describe('whole trees and hard requirements (openspec paths-whole-tree-data)', () => {
  const both: [string, number, number][] = [
    ['code', 1, 1],
    ['test', 0.5, 0]
  ];
  const groups = [
    { soc: '15-1250', title: 'Software and Web Developers' },
    { soc: '15-1252', title: 'Software Developers' },
    { soc: '15-1211', title: 'Computer Systems Analysts' },
    { soc: '11-3021', title: 'Computer and Information Systems Managers' }
  ];
  const profiles = new Map(
    groups.map((group) => [group.soc, usProfile(group.soc, 'crosswalk-close', both)])
  );
  const pay = new Map([
    ['15-1252', { nationalPay: 130000, payYear: 2025 }],
    ['15-1211', { nationalPay: 104000, payYear: 2025 }],
    ['11-3021', { nationalPay: 170000, payYear: 2025 }]
  ]);
  const requirements = new Map([['11-3021', ['Federal: a made-up licence']]]);
  const reasons = new Map([
    ['11-3021', [{ k: 'federal' as const, n: 'A made-up licence', u: 'https://example.test' }]],
    // reasons without the flag are never stored
    ['15-1211', [{ k: 'state' as const, n: 'Analyst', c: 30 }]]
  ]);
  const view = buildUsImportPayload(
    groups,
    SKILLS,
    profiles,
    NOW,
    pay,
    undefined,
    requirements,
    reasons
  );
  const docs = view.socSkills.map((entry) => entry.data);
  const doc = (soc: string): SocSkillsDoc => docs.find((entry) => entry.soc === soc)!;

  it('marks every job, flagged or not, before its tree is built', () => {
    expect(doc('11-3021')).toMatchObject({
      hasHardRequirement: true,
      requirementSources: ['Federal: a made-up licence']
    });
    expect(doc('15-1252')).toMatchObject({ hasHardRequirement: false, requirementSources: [] });
    const tree = doc('15-1252').paths!.tree!;
    expect(tree.j['11-3021']).toMatchObject({ m: true, h: true, p: 170000 });
    expect(tree.j['15-1211']).toMatchObject({ m: false, h: false });
  });

  it('stores the reasons as data on flagged jobs and their trees (paths-unlock)', () => {
    expect(doc('11-3021').requirementDetails).toEqual(reasons.get('11-3021'));
    expect(doc('15-1211')).not.toHaveProperty('requirementDetails');
    const tree = doc('15-1252').paths!.tree!;
    expect(tree.j['11-3021']!.q).toEqual(reasons.get('11-3021'));
    expect(tree.j['15-1211']).not.toHaveProperty('q');
  });

  it('leaves the flag off when no requirements are given', () => {
    const bare = buildUsImportPayload(groups, SKILLS, profiles, NOW, pay);
    expect(bare.socSkills.every((entry) => !('hasHardRequirement' in entry.data))).toBe(true);
  });

  it('reports tree sizes and what each free filter leaves', () => {
    const lines = treeSummaryLines(docs);
    expect(lines[0]).toMatch(/^ {2}whole trees: \d+ jobs; tree median [\d.]+ KB/);
    expect(lines[1]).toBe('  hard requirements: 1 jobs flagged');
    expect(lines[2]).toMatch(/^ {2}reasons on the trees: median [\d.]+ KB added/);
    expect(lines.slice(3)).toHaveLength(TREE_FILTERS.length);
    const left = (name: string): string => lines.find((line) => line.includes(name))!;
    // the developers' only routes go through the flagged manager job or the analyst job
    expect(left('No hard requirements')).toMatch(/median +\d+ routes left/);
    expect(left('No managing people')).toMatch(/jobs with none/);
  });

  it('reads the filters off each route', () => {
    const filter = (
      name: string
    ): ((route: Parameters<(typeof TREE_FILTERS)[number][1]>[0]) => boolean) =>
      TREE_FILTERS.find(([label]) => label === name)![1];
    const route = { maxDip: 0.15, gain: 0, managing: true, bigChanges: 2, hard: true };
    expect(filter('Biggest pay cut on the way <= 10%')(route)).toBe(false);
    expect(filter('Biggest pay cut on the way <= 20%')(route)).toBe(true);
    expect(filter('Same pay or more at the end')(route)).toBe(true);
    expect(filter('Same pay or more at the end')({ ...route, gain: null })).toBe(false);
    expect(filter('No managing people')(route)).toBe(false);
    expect(filter('Fewer big changes (at most one)')(route)).toBe(false);
    expect(filter('No hard requirements')(route)).toBe(false);
  });

  it('lists every job whose free five change against what is stored', () => {
    const stored = storedFreePaths(docs);
    expect(changedFreePathsLines(docs, stored)).toEqual(['  changed free fives: 0 jobs']);
    const before = new Map(stored);
    before.set('15-1252', ['Old route']);
    const lines = changedFreePathsLines(docs, before);
    expect(lines[0]).toBe('  changed free fives: 1 jobs');
    expect(lines[1]).toBe('    15-1252 Software Developers');
    expect(lines[2]).toBe('      - Old route');
    expect(lines.slice(3).every((line) => line.startsWith('      + '))).toBe(true);
    expect(changedFreePathsLines(docs, null)).toEqual([
      '  changed free fives: no stored docs to compare against'
    ]);
  });

  it('reads a seed file’s docs', () => {
    expect(
      parseSeedDocs<{ soc: string }>(
        '{"id":"a","data":{"soc":"1"}}\n\n{"id":"b","data":{"soc":"2"}}\n'
      )
    ).toEqual([{ soc: '1' }, { soc: '2' }]);
  });

  it('reports the US requirements, federal licences and near misses', () => {
    const lines = usRequirementLines(docs, {
      sources: requirements,
      statesBySoc: new Map([
        ['15-1252', 22],
        ['15-1211', 3]
      ]),
      federal: [
        { id: '02', title: 'Pilot', socs: ['11-3021'], listed: true },
        { id: '05', title: 'Broker', socs: [], listed: false }
      ],
      unmappedCodes: ['99999900'],
      details: new Map(),
      changedExamples: [{ soc: '11-3021', before: 'Pilot', after: 'Manager Pilot' }]
    });
    expect(lines).toEqual([
      'US hard requirements: 1 groups (0 umbrella)',
      '    11-3021 Computer and Information Systems Managers: Federal: a made-up licence',
      '  federal licences:',
      '    counts  02 Pilot → 11-3021',
      '    ignored 05 Broker → no group',
      '  licensed in 20 or more states but not flagged: 15-1252 Software Developers (22)',
      '  licence codes with no job group: 1',
      '  example licences changed by the title match: 1',
      '    11-3021 Computer and Information Systems Managers: Pilot → Manager Pilot'
    ]);
  });

  it('reports the UK requirements, legal apart from professional bodies', () => {
    const entry = {
      slug: 'registered-gas-engineer',
      name: 'Registered Gas Engineer',
      nations: ['England'],
      regulators: [],
      sectors: [],
      regulationType: 'licensing' as const
    };
    const lines = ukRequirementLines([{ soc: '9231', title: 'Security guards' } as SocSkillsDoc], {
      sources: new Map([
        ['9231', ['Licence: Door Supervisor (Regulated Professions Register)']],
        ['2454', ['Professional body: chartered surveyor (RICS)']]
      ]),
      unmatched: [{ ...entry, slug: 'new-one', name: 'New One' }],
      partial: [{ entry, match: { socs: ['5315'], coverage: 'part', note: 'gas work only' } }],
      docs: [],
      details: new Map(),
      changedExamples: []
    });
    expect(lines).toEqual([
      'UK hard requirements: 2 groups (1 legal, 1 professional body only); register: 0 entries',
      '  legal requirements:',
      '    9231 Security guards: Licence: Door Supervisor (Regulated Professions Register)',
      '  professional bodies (expected, not required by law):',
      '    2454 : Professional body: chartered surveyor (RICS)',
      "  covering only some of a group's jobs (not flagged): 1",
      '    Registered Gas Engineer [licensing] → 5315  (gas work only)',
      '  register entries covering England with no match: New One (new-one)',
      '  example licences changed by the title match: 0'
    ]);
  });
});

describe('fetchRprSnapshots', () => {
  const card = (slug: string): string =>
    `<a class="govuk-link govuk-heading-l rpr-listing__profession-title" href="/professions/${slug}">${slug}<br>
       <span class="govuk-caption-l">United Kingdom</span></a>`;
  const ok = (html: string): Pick<Response, 'ok' | 'status' | 'text'> => ({
    ok: true,
    status: 200,
    text: () => Promise.resolve(html)
  });

  it('saves all three pages once each has answered and parsed', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'rpr-'));
    const log = vi.fn();
    const urls: string[] = [];
    await fetchRprSnapshots(
      log,
      (url) => {
        urls.push(url);
        return Promise.resolve(ok(card('door-supervisor')));
      },
      dir
    );
    expect(urls).toHaveLength(3);
    expect(readFileSync(join(dir, 'licensing.html'), 'utf8')).toContain('door-supervisor');
    expect(existsSync(join(dir, 'accreditation.html.tmp'))).toBe(false);
    expect(log).toHaveBeenCalledWith('register licensing: 1 entries');
  });

  it('keeps the old snapshot when a page fails or has changed', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'rpr-'));
    writeFileSync(join(dir, 'licensing.html'), 'old');
    await expect(
      fetchRprSnapshots(
        vi.fn(),
        (url) =>
          Promise.resolve(
            url.endsWith('accreditation')
              ? { ok: false, status: 503, text: (): Promise<string> => Promise.resolve('') }
              : ok(card('a'))
          ),
        dir
      )
    ).rejects.toThrow("The register's accreditation page answered 503; nothing saved.");
    await expect(
      fetchRprSnapshots(vi.fn(), () => Promise.resolve(ok('<p>maintenance</p>')), dir)
    ).rejects.toThrow('lists no professions');
    expect(readFileSync(join(dir, 'licensing.html'), 'utf8')).toBe('old');
  });
});

describe('buildFamiliesView (openspec paths-grouped-web)', () => {
  const AT = '2027-01-02T00:00:00.000Z';

  it('writes every UK family name once and finds every job in one', () => {
    const view = buildFamiliesView(
      'uk',
      new Map([
        ['242', 'Finance Professionals'],
        ['113', 'Functional Managers and Directors']
      ]),
      ['2421', '2422', '1131'],
      AT
    );
    expect(view.families).toEqual({
      id: 'uk-summary-esco-v1.2.1-families',
      data: {
        country: 'uk',
        escoVersion: 'v1.2.1',
        families: { '242': 'Finance Professionals', '113': 'Functional Managers and Directors' },
        importedAt: AT
      }
    });
    expect(view.familyLines).toEqual([
      '  job families: 2 names, 3 of 3 jobs in one',
      '    jobs with no family: none',
      '    families with no name: none',
      '    families with no colour (drawn in stone): none'
    ]);
  });

  it('reports US major groups apart, and a family with no name or colour', () => {
    const view = buildFamiliesView(
      'usa',
      new Map([['15-1200', 'Computer Occupations']]),
      ['15-1252', '11-0000', '99-9999', '15-1200'],
      AT
    );
    expect(view.families.id).toBe('usa-summary-esco-v1.2.1-families');
    expect(view.familyLines).toEqual([
      '  job families: 1 names, 2 of 4 jobs in one',
      '    no family (major or root groups, never on a route): 1',
      '    jobs with no family: 99-9999',
      '    families with no name: none',
      '    families with no colour (drawn in stone): none'
    ]);

    // a family in the source with no job yet is checked for a colour too
    const uk = buildFamiliesView('uk', new Map([['998', 'New family']]), ['9991'], AT);
    expect(uk.familyLines.slice(2)).toEqual([
      '    families with no name: 999',
      '    families with no colour (drawn in stone): 998, 999'
    ]);
  });
});
