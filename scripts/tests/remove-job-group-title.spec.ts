import { describe, expect, it, type Mock, vi } from 'vitest';
import { parseArgs, refusal, run } from '../remove-job-group-title';
import type { Firestore } from 'firebase-admin/firestore';

vi.mock('firebase-admin/firestore', (): Record<string, unknown> => ({
  FieldValue: { arrayRemove: (value: string): { remove: string } => ({ remove: value }) },
  getFirestore: vi.fn()
}));

describe('parseArgs', () => {
  it('reads the country, code and lowercased title, dry run by default', () => {
    expect(
      parseArgs(['--country', 'uk', '--code', '1137', '--title', ' Software Engineer '])
    ).toEqual({
      collection: 'uk_job_groups',
      code: '1137',
      title: 'software engineer',
      execute: false
    });
  });

  it('switches to the USA collection and to execute', () => {
    expect(
      parseArgs(['--country', 'USA', '--code', '15-1250', '--title', 'x', '--execute'])
    ).toMatchObject({ collection: 'usa_job_groups', execute: true });
  });

  it.each([
    [['--code', '1137', '--title', 'x']],
    [['--country', 'FR', '--code', '1137', '--title', 'x']],
    [['--country', 'UK', '--title', 'x']],
    [['--country', 'UK', '--code', '1137']],
    [['--country', 'UK', '--code', '1137', '--title', 'x', '--exectue']],
    [['--country', 'UK', '--code', '--title', 'software engineer']],
    [['--country', 'UK', '--code', '1137', '--title']]
  ])('refuses incomplete arguments %j', (argv) => {
    expect(() => parseArgs(argv)).toThrow(/Usage/);
  });
});

describe('refusal', () => {
  it('allows removing a title another group still lists', () => {
    expect(refusal(['software engineer'], 'software engineer', ['2134'])).toBeNull();
  });

  it('refuses a missing group, an unlisted title, or the only owner', () => {
    expect(refusal(null, 'x', ['2134'])).toMatch(/does not exist/);
    expect(refusal(['cto'], 'software engineer', ['2134'])).toMatch(/does not list/);
    expect(refusal(['software engineer'], 'software engineer', [])).toMatch(/unresolvable/);
  });
});

type FakeGroup = { titles: string[] } | null;

type Snapshot = { exists: boolean; data: () => FakeGroup | undefined };
type Patch = { titles: { remove: string } };
type FakeCollection = {
  doc: (id: string) => { get: () => Promise<Snapshot>; update: (patch: Patch) => Promise<void> };
  where: (
    field: string,
    op: string,
    title: string
  ) => { get: () => Promise<{ docs: { id: string }[] }> };
};

// One collection keyed by code; `update` applies the arrayRemove to the last document read
const fakeDb = (
  groups: Record<string, FakeGroup>
): {
  db: Firestore;
  update: Mock<(patch: Patch) => Promise<void>>;
  groups: Record<string, FakeGroup>;
} => {
  let current = '';
  const update = vi.fn(async (patch: Patch): Promise<void> => {
    const group = groups[current];
    if (group) {
      groups[current] = { titles: group.titles.filter((title) => title !== patch.titles.remove) };
    }
  });
  const collection: FakeCollection = {
    doc: (id) => {
      current = id;
      return {
        get: async () => ({ exists: Boolean(groups[id]), data: () => groups[id] ?? undefined }),
        update
      };
    },
    where: (_field, _op, title) => ({
      get: async () => ({
        docs: Object.entries(groups)
          .filter(([, group]) => group?.titles?.includes(title))
          .map(([id]) => ({ id }))
      })
    })
  };
  return { db: { collection: () => collection } as unknown as Firestore, update, groups };
};

const ARGS = {
  collection: 'uk_job_groups' as const,
  code: '1137',
  title: 'software engineer',
  execute: false
};

describe('run', () => {
  it('writes nothing on a dry run', async () => {
    const { db, update } = fakeDb({
      '1137': { titles: ['cto', 'software engineer'] },
      '2134': { titles: ['software engineer'] }
    });
    const log = vi.fn();
    await expect(run(db, ARGS, log)).resolves.toBe(true);
    expect(update).not.toHaveBeenCalled();
    expect(log).toHaveBeenCalledWith(expect.stringMatching(/^Dry run/));
  });

  it('removes the title on --execute and confirms it', async () => {
    const { db, update, groups } = fakeDb({
      '1137': { titles: ['cto', 'software engineer'] },
      '2134': { titles: ['software engineer'] }
    });
    const log = vi.fn();
    await expect(run(db, { ...ARGS, execute: true }, log)).resolves.toBe(true);
    expect(update).toHaveBeenCalledWith({ titles: { remove: 'software engineer' } });
    expect(groups['1137']!.titles).toEqual(['cto']);
    expect(log).toHaveBeenCalledWith('Removed. uk_job_groups/1137 now has 1 titles.');
  });

  it('reports a removal that did not take', async () => {
    const { db, update } = fakeDb({
      '1137': { titles: ['software engineer'] },
      '2134': { titles: ['software engineer'] }
    });
    update.mockResolvedValueOnce(undefined);
    const log = vi.fn();
    await expect(run(db, { ...ARGS, execute: true }, log)).resolves.toBe(false);
    expect(log).toHaveBeenCalledWith('The title is still listed after the update.');
  });

  it('refuses when no other group lists the title, even with --execute', async () => {
    const { db, update } = fakeDb({ '1137': { titles: ['software engineer'] } });
    const log = vi.fn();
    await expect(run(db, { ...ARGS, execute: true }, log)).resolves.toBe(false);
    expect(update).not.toHaveBeenCalled();
    expect(log).toHaveBeenCalledWith(expect.stringMatching(/^Refusing/));
  });

  it('handles a missing group and a group without titles', async () => {
    const log = vi.fn();
    await expect(run(fakeDb({ '1137': null }).db, ARGS, log)).resolves.toBe(false);
    expect(log).toHaveBeenCalledWith('uk_job_groups/1137: missing');
    const empty = fakeDb({ '1137': {} as { titles: string[] } });
    await expect(run(empty.db, ARGS, vi.fn())).resolves.toBe(false);
  });
});
