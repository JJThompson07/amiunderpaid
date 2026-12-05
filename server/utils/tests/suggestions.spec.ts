import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Firestore } from 'firebase-admin/firestore';

vi.mock('firebase-admin/firestore', () => ({ getFirestore: vi.fn() }));

const { recordSuggestion } = await import('../suggestions');

const get = vi.fn();
const update = vi.fn();
const add = vi.fn();
const doc = vi.fn(() => ({ update }));
const where = vi.fn();
const collection = vi.fn(() => ({ where, doc, add }));
// The transaction reads the doc the query found and writes through `update`
type Snapshot = { docs: { data: () => unknown }[] };
const runTransaction = vi.fn(
  async (
    fn: (tx: { get: () => unknown; update: (ref: unknown, data: unknown) => void }) => unknown
  ) => {
    const snapshot = (await get.mock.results.at(-1)!.value) as Snapshot;
    return fn({
      get: () => snapshot.docs[0],
      update: (_ref, data) => update(data)
    });
  }
);
const db = { collection, runTransaction } as unknown as Firestore;

const input = {
  term: '  DevOps Wizard ',
  code: '2134',
  title: 'Programmers and software development professionals',
  country: 'UK' as const,
  source: 'api' as const
};

describe('recordSuggestion', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    where.mockImplementation(() => ({ where, get }));
    get.mockResolvedValue({ docs: [] });
  });

  it('adds a pending suggestion with the normalised term and its source', async () => {
    await expect(recordSuggestion(input, db)).resolves.toBe(true);
    expect(collection).toHaveBeenCalledWith('job_suggestions');
    expect(where.mock.calls).toEqual([
      ['search_term', '==', 'devops wizard'],
      ['target_id_code', '==', '2134'],
      ['country', '==', 'UK'],
      ['status', '==', 'pending']
    ]);
    expect(add).toHaveBeenCalledWith({
      search_term: 'devops wizard',
      target_id_code: '2134',
      target_group_name: 'Programmers and software development professionals',
      country: 'UK',
      count: 1,
      status: 'pending',
      source: 'api',
      created_at: expect.any(String)
    });
  });

  it('stores an omitted group title as an empty string, which Firestore accepts', async () => {
    const untitled = { ...input, title: undefined };
    await recordSuggestion(untitled, db);
    expect(add).toHaveBeenCalledWith(expect.objectContaining({ target_group_name: '' }));
  });

  it('bumps an existing pending suggestion in a transaction instead of duplicating it', async () => {
    get.mockResolvedValue({
      docs: [{ id: 's1', data: (): unknown => ({ count: 1, source: 'api' }) }]
    });
    await recordSuggestion(input, db);
    expect(doc).toHaveBeenCalledWith('s1');
    expect(runTransaction).toHaveBeenCalledTimes(1);
    expect(update).toHaveBeenCalledWith({ count: 2 });
    expect(add).not.toHaveBeenCalled();
  });

  it.each([
    ['api', 'site', true],
    ['site', 'user', true],
    ['api', 'user', true],
    ['user', 'site', false],
    ['site', 'api', false],
    ['user', 'api', false],
    ['user', 'user', false],
    // a doc from before `source` existed reads as 'site', as the admin page shows it
    [undefined, 'api', false],
    [undefined, 'site', false],
    [undefined, 'user', true],
    ['bogus', 'api', false]
  ] as const)(
    'a %s suggestion repeated by %s relabels it: %s',
    async (existing, incoming, relabels) => {
      get.mockResolvedValue({
        docs: [{ id: 's1', data: (): unknown => ({ count: 3, source: existing }) }]
      });
      await recordSuggestion({ ...input, source: incoming }, db);
      expect(update).toHaveBeenCalledWith({
        count: 4,
        ...(relabels ? { source: incoming } : {})
      });
    }
  );

  it('treats a missing count as 1', async () => {
    get.mockResolvedValue({ docs: [{ id: 's1', data: (): unknown => ({ source: 'api' }) }] });
    await recordSuggestion(input, db);
    expect(update).toHaveBeenCalledWith({ count: 2 });
  });

  it.each([
    ['an empty term', { ...input, term: '   ' }],
    ['no code', { ...input, code: '' }]
  ])('records nothing for %s', async (_case, bad) => {
    await expect(recordSuggestion(bad, db)).resolves.toBe(false);
    expect(collection).not.toHaveBeenCalled();
  });

  it('lets a Firestore error propagate', async () => {
    get.mockRejectedValue(new Error('down'));
    await expect(recordSuggestion(input, db)).rejects.toThrow('down');
  });
});
