// An in-memory Firestore for server unit tests (moved here from the credits tests for the paths
// unlock, openspec paths-unlock): transactions read first and commit all or nothing, a create over
// an existing doc or a change to anything the transaction read fails the commit, and a failed
// commit retries the callback (as Firestore does on contention), so concurrent writes can be
// tested for real. Collections answer `where(field, '==', value)` queries, and `orderBy` with
// `limit` (the AI usage admin page's price history).
import type { Firestore } from 'firebase-admin/firestore';

export type Data = Record<string, unknown>;
export type Docs = Map<string, Data>;
type Write = { op: 'create' | 'set' | 'update'; path: string; data: Data; merge?: boolean };

export const fakeDb = (
  docs: Docs = new Map(),
  // runs after a plain (non-transaction) document read, to land a write between two reads
  afterGet: (path: string) => void = () => undefined
): { db: Firestore; docs: Docs; commits: number } => {
  const state = { auto: 0, commits: 0 };
  const idOf = (path: string): string => path.split('/').at(-1)!;
  // a snapshot is the document as it was when read, as Firestore's is
  const snapshotOf = (path: string): object => {
    const value = docs.get(path);
    const copy = value === undefined ? undefined : structuredClone(value);
    return {
      id: idOf(path),
      ref: docRef(path),
      exists: value !== undefined,
      data: (): Data | undefined => copy
    };
  };
  type Filter = [field: string, value: unknown];
  const childrenOf = (path: string, filters: readonly Filter[] = []): string[] =>
    [...docs.keys()].filter(
      (key) =>
        key.startsWith(`${path}/`) &&
        !key.slice(path.length + 1).includes('/') &&
        filters.every(([field, value]) => docs.get(key)?.[field] === value)
    );
  const apply = (write: Write): void => {
    const base =
      write.op === 'create' || (write.op === 'set' && !write.merge) ? {} : docs.get(write.path);
    docs.set(write.path, { ...base, ...write.data });
  };
  // a snapshot carries its ref, as Firestore's does (defined below, called only after)
  const docRef = (path: string): object => ({
    id: idOf(path),
    path,
    get: async (): Promise<object> => {
      const snapshot = snapshotOf(path);
      afterGet(path);
      return snapshot;
    },
    // a plain update, outside a transaction: fails on a missing doc, as Firestore's does
    update: async (data: Data): Promise<void> => {
      if (!docs.has(path)) {
        throw new Error('no document to update');
      }
      apply({ op: 'update', path, data });
    },
    collection: (name: string) => collectionRef(`${path}/${name}`)
  });
  type Order = { field: string; desc: boolean; limit?: number };
  const ordered = (keys: string[], order?: Order): string[] => {
    if (!order) {
      return keys;
    }
    const value = (key: string): string => String(docs.get(key)?.[order.field] ?? '');
    const sorted = [...keys].sort((a, b) =>
      order.desc ? value(b).localeCompare(value(a)) : value(a).localeCompare(value(b))
    );
    return order.limit === undefined ? sorted : sorted.slice(0, order.limit);
  };
  const collectionRef = (path: string, filters: Filter[] = [], order?: Order): object => ({
    path,
    isCollection: true,
    filters,
    doc: (id?: string) => docRef(`${path}/${id ?? `auto${(state.auto += 1)}`}`),
    where: (field: string, _op: '==', value: unknown) =>
      collectionRef(path, [...filters, [field, value]], order),
    orderBy: (field: string, direction: 'asc' | 'desc' = 'asc') =>
      collectionRef(path, filters, { field, desc: direction === 'desc' }),
    limit: (count: number) =>
      collectionRef(path, filters, {
        field: order?.field ?? '',
        desc: !!order?.desc,
        limit: count
      }),
    get: async () => ({ docs: ordered(childrenOf(path, filters), order).map(snapshotOf) })
  });
  const db = {
    collection: (name: string) => collectionRef(name),
    getAll: async (...refs: { path: string }[]): Promise<object[]> =>
      refs.map((ref) => snapshotOf(ref.path)),
    // a batch commits all its writes at once, with nothing read first
    batch: () => {
      const writes: Write[] = [];
      return {
        set: (ref: { path: string }, data: Data, options?: { merge?: boolean }): void => {
          writes.push({ op: 'set', path: ref.path, data, merge: options?.merge });
        },
        commit: async (): Promise<void> => {
          writes.forEach(apply);
          state.commits += 1;
        }
      };
    },
    runTransaction: async <T>(fn: (transaction: object) => Promise<T>): Promise<T> => {
      for (let attempt = 0; ; attempt += 1) {
        const writes: Write[] = [];
        const target = (ref: { path: string }): string => ref.path;
        // what each read saw, so a commit after someone else changed it can be refused
        const seen = new Map<string, () => string>();
        const stateOf =
          (path: string, isCollection = false, filters: Filter[] = []) =>
          (): string =>
            JSON.stringify(
              isCollection
                ? childrenOf(path, filters).map((key) => [key, docs.get(key)])
                : docs.get(path)
            );
        const transaction = {
          getAll: async (...refs: { path: string }[]): Promise<object[]> =>
            Promise.all(refs.map((ref) => transaction.get(ref))),
          get: async (ref: {
            path: string;
            isCollection?: boolean;
            filters?: Filter[];
          }): Promise<object> => {
            // yields, so two transactions started together both read before either commits
            await Promise.resolve();
            const read = stateOf(target(ref), ref.isCollection, ref.filters);
            const before = read();
            seen.set(`${target(ref)}?${JSON.stringify(ref.filters ?? [])}`, () =>
              read() === before ? '' : 'changed'
            );
            return ref.isCollection
              ? { docs: childrenOf(target(ref), ref.filters).map(snapshotOf) }
              : snapshotOf(target(ref));
          },
          create: (ref: { path: string }, data: Data): number =>
            writes.push({ op: 'create', path: target(ref), data }),
          set: (ref: { path: string }, data: Data, options?: { merge?: boolean }): number =>
            writes.push({ op: 'set', path: target(ref), data, merge: options?.merge }),
          update: (ref: { path: string }, data: Data): number =>
            writes.push({ op: 'update', path: target(ref), data })
        };
        const result = await fn(transaction);
        const conflicted =
          (writes.length > 0 && [...seen.values()].some((changed) => changed() !== '')) ||
          writes.some(
            (write) =>
              (write.op === 'create' && docs.has(write.path)) ||
              (write.op === 'update' && !docs.has(write.path))
          );
        if (!conflicted) {
          writes.forEach(apply);
          // a read-only transaction writes nothing, so it isn't counted
          if (writes.length) {
            state.commits += 1;
          }
          return result;
        }
        if (attempt >= 4) {
          throw new Error('transaction failed');
        }
      }
    }
  } as unknown as Firestore;
  return {
    db,
    docs,
    get commits(): number {
      return state.commits;
    }
  };
};
