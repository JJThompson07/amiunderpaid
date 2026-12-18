import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import type { Firestore } from 'firebase-admin/firestore';
import type { EscoOccupation, IndexEntry, SocProfile, Unit } from '../career-map/map';
import type { EscoSkillRecord } from '../career-map/sources';
import {
  BATCH_BYTES,
  BATCH_LIMIT,
  batchDocs,
  buildImportPayload,
  dryRunNote,
  emulatorProblem,
  joinCounts,
  joinUnits,
  labelReport,
  parseImportFlags,
  productionProblem,
  renderSummary,
  UNIT_COUNT,
  withoutLabels,
  writeDocs
} from '../import-esco-skills';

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
    expect(parseImportFlags([])).toEqual({ execute: false, target: null });
    expect(parseImportFlags(['--emulator'])).toEqual({ execute: false, target: 'emulator' });
    expect(parseImportFlags(['--production', '--execute'])).toEqual({
      execute: true,
      target: 'production'
    });
  });

  it('ignores the bare -- that pnpm passes through from `pnpm import:esco -- …`', () => {
    expect(parseImportFlags(['--', '--emulator', '--execute'])).toEqual({
      execute: true,
      target: 'emulator'
    });
    expect(() => parseImportFlags(['--', '--bogus'])).toThrow('Unknown argument: --bogus');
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
  it('reports counts with and without the ignore list, samples and the label report', () => {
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
    visit(resolve(__dirname, '../import-esco-skills.ts'));
    expect(seen.size).toBeGreaterThan(5);
    expect(aliased).toEqual([]);
  });
});
